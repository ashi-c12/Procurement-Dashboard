# app/pipeline.py
from __future__ import annotations

import os
import math
import yaml
import numpy as np
import pandas as pd
from dataclasses import dataclass
from typing import Dict, List, Tuple, Optional

# statsmodels (installed in your requirements)
from statsmodels.tsa.holtwinters import ExponentialSmoothing

# scikit-learn trees for "Tree_*" families
from sklearn.ensemble import RandomForestRegressor, ExtraTreesRegressor, GradientBoostingRegressor, AdaBoostRegressor
from sklearn.tree import DecisionTreeRegressor

# project local I/O helpers
from .io_utils import (
    read_history_xlsx,
    melt_wide_months,
    build_grouped,
    atomic_write_csv,
)
from sktime.forecasting.fbprophet import Prophet
from sktime.forecasting.base import ForecastingHorizon

# =============================================================================
# Config
# =============================================================================

@dataclass
class Config:
    # paths
    history_xlsx: str = "app/data/history.xlsx"
    output_csv: str = "outputs/forecasts_latest.csv"

    # core knobs
    horizon_months: int = 3           # number of months to forecast
    train_months: int = 26            # how many trailing months to use for training / scoring
    zero_ratio_intermit: float = 0.30 # ≥30% zeros → intermittent

    # model grids (Croston/TSB)
    alpha_grid_croston: List[float] = None
    tsb_alpha_d: List[float] = None
    tsb_alpha_p: List[float] = None

    def __post_init__(self):
        if self.alpha_grid_croston is None:
            self.alpha_grid_croston = [0.1, 0.2, 0.3, 0.5, 0.7]
        if self.tsb_alpha_d is None:
            self.tsb_alpha_d = [0.1, 0.2, 0.3, 0.5]
        if self.tsb_alpha_p is None:
            self.tsb_alpha_p = [0.05, 0.1, 0.2, 0.3]

    @staticmethod
    def load(path: str) -> "Config":
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                y = yaml.safe_load(f) or {}
        else:
            y = {}
        return Config(
            history_xlsx=y.get("history_xlsx", "app/data/history.xlsx"),
            output_csv=y.get("output_csv", "outputs/forecasts_latest.csv"),
            horizon_months=int(y.get("horizon_months", 3)),
            train_months=int(y.get("train_months", 26)),
            zero_ratio_intermit=float(y.get("zero_ratio_intermit", 0.30)),
            alpha_grid_croston=y.get("alpha_grid_croston", [0.1, 0.2, 0.3, 0.5, 0.7]),
            tsb_alpha_d=y.get("tsb_alpha_d", [0.1, 0.2, 0.3, 0.5]),
            tsb_alpha_p=y.get("tsb_alpha_p", [0.05, 0.1, 0.2, 0.3]),
        )


# =============================================================================
# Utilities
# =============================================================================

def _normalize_monthly(g: pd.DataFrame) -> pd.DataFrame:
    """
    Ensure Date is month-start and fill any missing monthly rows with Volume=0
    Input columns: ["Date","Volume"] minimally.
    """
    out = g.copy()
    out["Date"] = pd.to_datetime(out["Date"]).dt.to_period("M").dt.to_timestamp()  # month-start at 00:00:00
    out = out.sort_values("Date").reset_index(drop=True)
    if out.empty:
        return out

    idx = pd.period_range(out["Date"].min(), out["Date"].max(), freq="M").to_timestamp()
    out = out.set_index("Date").reindex(idx)
    out.index.name = "Date"
    out = out.rename_axis(None, axis=1)
    if "Volume" not in out.columns:
        out["Volume"] = 0.0
    out["Volume"] = pd.to_numeric(out["Volume"], errors="coerce").fillna(0.0).astype(float)
    return out.reset_index(names="Date")


def _is_intermittent(y: np.ndarray, zero_ratio_threshold: float = 0.30) -> bool:
    """Heuristic: consider series intermittent if ≥ threshold zeros."""
    y = np.asarray(y, float)
    if len(y) == 0:
        return True
    zr = float(np.mean(y <= 1e-12))
    return zr >= zero_ratio_threshold


def _safe_mean_absolute_error(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    y_true = np.asarray(y_true, float)
    y_pred = np.asarray(y_pred, float)
    e = np.abs(y_true - y_pred)
    return float(np.nanmean(e))


def _wape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    denom = float(np.sum(np.abs(y_true)))
    if denom <= 1e-12:
        return 0.0
    return float(np.sum(np.abs(y_true - y_pred)) / denom)


def _last_h_months(y: np.ndarray, H: int) -> Tuple[np.ndarray, np.ndarray]:
    if len(y) <= H:
        return y, np.zeros(0)
    return y[:-H], y[-H:]


# =============================================================================
# Croston & TSB (self-contained; minimal and robust)
# =============================================================================

def _croston_core(y: np.ndarray, alpha: float = 0.3, bias_adj: str = "classic") -> Tuple[np.ndarray, float]:
    y = np.asarray(y, float)
    n = len(y)
    fitted = np.zeros(n)
    nz = np.where(y > 0)[0]
    if len(nz) == 0:
        return fitted, 0.0

    z = y[nz[0]]  # demand size
    p = 1.0       # interval
    q = 1         # time since last demand
    f_prev = z / max(p, 1e-12)
    if bias_adj == "sba":
        f_prev *= (1 - alpha / 2.0)

    for t in range(n):
        fitted[t] = f_prev
        if y[t] > 0:
            z = alpha * y[t] + (1 - alpha) * z
            p = alpha * q + (1 - alpha) * p
            q = 1
        else:
            q += 1
        f = z / max(p, 1e-12)
        if bias_adj == "sba":
            f *= (1 - alpha / 2.0)
        f_prev = f

    return fitted, f_prev


def _croston_best_alpha(y: np.ndarray, grid: List[float], variant: str = "classic") -> Tuple[np.ndarray, float, float]:
    best = (None, np.inf, None)  # (alpha, sse, last)
    for a in grid:
        fit, last = _croston_core(y, alpha=a, bias_adj=("sba" if variant == "sba" else "classic"))
        sse = float(np.nansum((y - fit) ** 2))
        if sse < best[1]:
            best = (a, sse, last)
    # return fit (of best alpha), last, alpha
    fit, last = _croston_core(y, alpha=best[0], bias_adj=("sba" if variant == "sba" else "classic"))
    return fit, last, best[0]


def _predict_croston(y_hist: np.ndarray, grid: List[float], variant: str = "classic") -> float:
    _, last, _ = _croston_best_alpha(y_hist, grid, variant=("sba" if variant.lower().endswith("sba") else "classic"))
    return float(max(last, 0.0))


def _tsb_fit(y: np.ndarray, alpha_d=0.3, alpha_p=0.1) -> Tuple[np.ndarray, float]:
    y = np.asarray(y, float)
    n = len(y)
    fitted = np.zeros(n)
    nz = np.where(y > 0)[0]
    if len(nz) == 0:
        return fitted, 0.0

    z = y[nz[0]]  # demand size
    p = 1.0       # probability of demand
    f_prev = p * z

    for t in range(n):
        fitted[t] = f_prev
        I = 1.0 if y[t] > 0 else 0.0
        p = alpha_p * I + (1 - alpha_p) * p
        if I > 0:
            z = alpha_d * y[t] + (1 - alpha_d) * z
        f_prev = p * z

    return fitted, f_prev


def _tsb_best(y: np.ndarray, grid_d: List[float], grid_p: List[float]) -> Tuple[np.ndarray, float, float, float]:
    best = (None, None, None, np.inf)  # (last, ad, ap, sse)
    for ad in grid_d:
        for ap in grid_p:
            fit, last = _tsb_fit(y, ad, ap)
            sse = float(np.nansum((y - fit) ** 2))
            if sse < best[3]:
                best = (last, ad, ap, sse)
    fit, last = _tsb_fit(y, best[1], best[2])
    return fit, last, best[1], best[2]


def _predict_tsb(y_hist: np.ndarray, grid_d: List[float], grid_p: List[float]) -> float:
    _, last, _, _ = _tsb_best(y_hist, grid_d, grid_p)
    return float(max(last, 0.0))


# =============================================================================
# Holt-Winters with short-history guards
# =============================================================================

def _parse_hw_name(name: str) -> Dict[str, Optional[str]]:
    """
    Example names you shared:
      HW_HW_trend-none_damped-False_season-none
      HW_HW_trend-add_damped-True_season-add
      HW_HW_trend-add_damped-False_season-mul
    """
    s = name
    trend = None
    damped = False
    seasonal = None

    if "trend-add" in s:
        trend = "add"
    elif "trend-mul" in s:
        trend = "mul"
    else:
        trend = None

    if "damped-True" in s:
        damped = True

    if "season-add" in s:
        seasonal = "add"
    elif "season-mul" in s:
        seasonal = "mul"
    else:
        seasonal = None

    return {"trend": trend, "damped": damped, "seasonal": seasonal}


def _hw_params_for_series(name: str, n_obs: int) -> Tuple[dict, Optional[int]]:
    params = _parse_hw_name(name)
    seasonal_periods = 12 if params["seasonal"] else None
    if seasonal_periods and n_obs < 2 * seasonal_periods:
        # not enough data for seasonal init; disable safely
        params["seasonal"] = None
        seasonal_periods = None
    return params, seasonal_periods


def _predict_hw(y_hist: np.ndarray, name: str) -> float:
    y_hist = np.asarray(y_hist, float)
    n = len(y_hist)
    params, seasonal_periods = _hw_params_for_series(name, n)
    try:
        model = ExponentialSmoothing(
            y_hist,
            trend=params["trend"],
            damped_trend=params["damped"],
            seasonal=params["seasonal"],
            seasonal_periods=seasonal_periods,
            initialization_method="estimated",
        ).fit(optimized=True, use_brute=False)
        f = model.forecast(1)[0]
    except Exception:
        # robust fallback: no trend/seasonality
        model = ExponentialSmoothing(y_hist, trend=None, seasonal=None, initialization_method="estimated").fit(optimized=True)
        f = model.forecast(1)[0]
    return float(max(f, 0.0))


def _forecast_hw_h(y_hist: np.ndarray, H: int, name: str) -> List[float]:
    y_hist = np.asarray(y_hist, float)
    n = len(y_hist)
    params, seasonal_periods = _hw_params_for_series(name, n)
    try:
        model = ExponentialSmoothing(
            y_hist,
            trend=params["trend"],
            damped_trend=params["damped"],
            seasonal=params["seasonal"],
            seasonal_periods=seasonal_periods,
            initialization_method="estimated",
        ).fit(optimized=True, use_brute=False)
        fc = model.forecast(H)
        out = [float(max(v, 0.0)) for v in fc]
    except Exception:
        model = ExponentialSmoothing(y_hist, trend=None, seasonal=None, initialization_method="estimated").fit(optimized=True)
        p1 = float(max(model.forecast(1)[0], 0.0))
        out = [p1] * H
    return out


# =============================================================================
# Simple MA(2) and Tree regressors
# =============================================================================

def _predict_ma2(y_hist: np.ndarray) -> float:
    y_hist = np.asarray(y_hist, float)
    if len(y_hist) == 0:
        return 0.0
    k = min(2, len(y_hist))
    return float(max(np.mean(y_hist[-k:]), 0.0))


def _tree_fit_predict_next(y_hist: np.ndarray, H: int = 1, family: str = "rf") -> List[float]:
    """
    Extremely lightweight featureization: y_{t-1}, y_{t-2}, y_{t-3}
    Fits once then rolls-forward predicting H steps (recursive).
    """
    y = np.asarray(y_hist, float).copy()
    n = len(y)
    if n < 4:
        # fall back to MA2
        return [ _predict_ma2(y) for _ in range(H) ]

    # Build supervised dataset
    X, Y = [], []
    for t in range(3, n):
        X.append([y[t-1], y[t-2], y[t-3]])
        Y.append(y[t])
    X = np.asarray(X, float); Y = np.asarray(Y, float)

    if family == "rf":
        model = RandomForestRegressor(n_estimators=150, random_state=42)
    elif family == "extra":
        model = ExtraTreesRegressor(n_estimators=200, random_state=42)
    elif family == "gbr":
        model = GradientBoostingRegressor(random_state=42)
    elif family == "ada":
        base = DecisionTreeRegressor(max_depth=3, random_state=42)
        model = AdaBoostRegressor(base_estimator=base, n_estimators=150, random_state=42)
    else:
        model = RandomForestRegressor(n_estimators=150, random_state=42)

    model.fit(X, Y)

    hist = y.tolist()
    preds: List[float] = []
    for _ in range(H):
        fX = np.array([[hist[-1], hist[-2], hist[-3]]], dtype=float)
        p = float(model.predict(fX)[0])
        p = max(p, 0.0)
        preds.append(p)
        hist.append(p)
    return preds


# =============================================================================
# Backtesting & model scoring
# =============================================================================

def _rolling_backtest_last_k(
    y: np.ndarray,
    k_val: int,
    min_hist: int,
    predict_fn,
) -> Tuple[float, List[float]]:
    """
    Walk-forward backtest on last k points.
    Returns (WAPE, predictions list).
    """
    y = np.asarray(y, float)
    n = len(y)
    if n < min_hist + k_val:
        # not enough points; degenerate
        hist = y[:-k_val] if k_val < n else y
        preds = []
        for _ in range(k_val):
            preds.append(predict_fn(hist))
            hist = np.append(hist, y[len(hist)] if len(hist) < n else preds[-1])
        y_te = y[-k_val:] if k_val <= n else np.array([])
        return _wape(y_te, np.array(preds[: len(y_te)])), preds[: len(y_te)]

    hist = y[: n - k_val]
    test = y[n - k_val :]
    preds = []
    for t in range(k_val):
        p = predict_fn(hist)
        preds.append(p)
        hist = np.append(hist, test[t])
    return _wape(test, np.array(preds)), preds


# =============================================================================
# Best model lookup
# =============================================================================

def _best_models_lookup_from_wide(raw_wide: pd.DataFrame) -> Dict[str, str]:
    """
    Pull Best_Model mapping from input if present:
      - ["KIT ITEM","OEM","Customer Name","Best_Model"]  OR
      - ["SKU","Best_Model"]
    Also supports external app/data/best_models.csv (SKU,Best_Model).
    """
    out: Dict[str, str] = {}

    cols = set(raw_wide.columns)
    if {"KIT ITEM", "OEM", "Customer Name", "Best_Model"}.issubset(cols):
        tmp = raw_wide[["KIT ITEM", "OEM", "Customer Name", "Best_Model"]].dropna(subset=["Best_Model"]).copy()
        tmp["SKU"] = tmp["KIT ITEM"].astype(str) + "_" + tmp["OEM"].astype(str) + "_" + tmp["Customer Name"].astype(str)
        for r in tmp.itertuples(index=False):
            out[str(r.SKU)] = str(r.Best_Model)

    elif {"SKU", "Best_Model"}.issubset(cols):
        tmp = raw_wide[["SKU", "Best_Model"]].dropna(subset=["Best_Model"]).copy()
        for r in tmp.itertuples(index=False):
            out[str(r.SKU)] = str(r.Best_Model)

    csv_path = os.path.join("app", "data", "best_models.csv")
    if os.path.exists(csv_path):
        try:
            bm = pd.read_csv(csv_path)
            if {"SKU", "Best_Model"}.issubset(set(bm.columns)):
                for r in bm[["SKU", "Best_Model"]].dropna(subset=["Best_Model"]).itertuples(index=False):
                    out[str(r.SKU)] = str(r.Best_Model)
        except Exception:
            pass

    return out


def _normalize_history_headers(df: pd.DataFrame) -> pd.DataFrame:
    """
    Auto-detect and standardize:
        KIT ITEM
        OEM
        Customer Name
    regardless of how they appear in Excel.
    """

    df = df.copy()
    df.columns = [str(c).strip() for c in df.columns]

    # Normalize function
    def norm(s):
        return str(s).lower().replace(" ", "").replace("_", "").replace("-", "")

    col_map = {}
    existing = {norm(c): c for c in df.columns}

    # ---- KIT ITEM detection ----
    kit_aliases = ["kititem", "kit", "vehicle", "kitname"]
    for alias in kit_aliases:
        if alias in existing:
            col_map[existing[alias]] = "KIT ITEM"
            break

    # ---- OEM detection ----
    oem_aliases = ["oem", "vendor", "supplier", "manufacturer", "brand"]
    for alias in oem_aliases:
        if alias in existing:
            col_map[existing[alias]] = "OEM"
            break

    # ---- Customer Name detection ----
    code_aliases = [
        "Customer Name",
        "CustomerName",
        "Customer_Name",
        "customer name",
        "customername",
        "customer_name",
    ]
    for alias in code_aliases:
        if alias in existing:
            col_map[existing[alias]] = "Customer Name"
            break

    df.rename(columns=col_map, inplace=True)

    # Final validation
    required = ["KIT ITEM", "OEM", "Customer Name"]
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise KeyError(
            f"After normalization still missing columns: {missing}. "
            f"Available columns: {df.columns.tolist()}"
        )

    return df
# =============================================================================
# Trainer
# =============================================================================


class Trainer:
    def __init__(self, cfg: Config):
        self.cfg = cfg

    def forecast_next(self, base_df: pd.DataFrame) -> pd.DataFrame:

        out_rows = []

        for sku, g in base_df.groupby("SKU"):

            g = g[["Date", "Volume"]].copy()
            g["Date"] = pd.to_datetime(g["Date"])
            g = g.sort_values("Date")

            # Ensure continuous monthly index
            g = g.set_index("Date").asfreq("MS").fillna(0)
            y = g["Volume"]

            # Prophet model (same config as app78_og)
            forecaster = Prophet(
                yearly_seasonality=True,
                weekly_seasonality=False,
                daily_seasonality=False,
            )

            forecaster.fit(y)

            last_date = y.index.max()
            start_future = last_date + pd.DateOffset(months=1)

            fh = ForecastingHorizon(
                pd.date_range(
                    start=start_future,
                    periods=self.cfg.horizon_months,
                    freq="MS",
                ),
                is_relative=False,
            )

            y_pred = forecaster.predict(fh)

            # Round and clip negatives
            y_pred = np.round(y_pred).astype(float)
            y_pred[y_pred < 0] = 0.0

            for dt, val in zip(y_pred.index, y_pred.values):
                out_rows.append(
                    {
                        "SKU": sku,
                        "Date": dt,
                        "Forecast": float(val),
                        "Best_Model": "Prophet",
                    }
                )

        return pd.DataFrame(out_rows)

    def attach_keys_and_pivot_wide(self, forecasts: pd.DataFrame, raw_wide: pd.DataFrame) -> pd.DataFrame:

        keys = raw_wide[["KIT ITEM", "OEM", "Customer Name"]].drop_duplicates().copy()
        keys["SKU"] = (
            keys["KIT ITEM"].astype(str)
            + "_"
            + keys["OEM"].astype(str)
            + "_"
            + keys["Customer Name"].astype(str)
        )

        f = forecasts.merge(keys, on="SKU", how="left")

        f["Month"] = pd.to_datetime(f["Date"]).dt.strftime("%Y-%m")

        wide = (
            f.pivot_table(
                index=["KIT ITEM", "OEM", "Customer Name", "SKU"],
                columns="Month",
                values="Forecast",
                aggfunc="sum",
            )
            .fillna(0.0)
            .reset_index()
            .rename_axis(None, axis=1)
        )

        wide["Best_Model"] = "Prophet"

        return wide

    def run(self) -> pd.DataFrame:

        raw_wide = read_history_xlsx(self.cfg.history_xlsx)

        # 🔥 NEW: normalize headers for ANY file format
        raw_wide = _normalize_history_headers(raw_wide)

        melted = melt_wide_months(raw_wide)
        base = build_grouped(melted)

        forecasts = self.forecast_next(base)
        wide = self.attach_keys_and_pivot_wide(forecasts, raw_wide)

        os.makedirs(os.path.dirname(self.cfg.output_csv), exist_ok=True)
        atomic_write_csv(wide, self.cfg.output_csv)

        return wide