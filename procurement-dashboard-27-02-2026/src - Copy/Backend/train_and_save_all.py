# /procurement-dashboard/src/Backend/train_and_save_all.py
import os, json, pickle, warnings, argparse
from dataclasses import asdict, dataclass
import numpy as np
import pandas as pd
from typing import List, Dict, Any, Tuple

warnings.filterwarnings("ignore")

# ======= PLACEHOLDER INPUTS YOU ALREADY HAVE IN MEMORY =======
# You must adapt these two lines to load your real dataframes:
# - non_zero_SKUs_grouped_df: tidy ['SKU','Date','Volume'] monthly
# - combined_best_df: ['SKU','Best_Model','Best_WAPE']

# Example: load from parquet/csv if that's how you persist
# non_zero_SKUs_grouped_df = pd.read_parquet("data/non_zero_SKUs_grouped_df.parquet")
# combined_best_df = pd.read_parquet("data/combined_best_df.parquet")

# ---------- Utils ----------
def make_monthly(df_one: pd.DataFrame) -> pd.DataFrame:
    d = df_one.copy()
    d["Date"] = pd.to_datetime(d["Date"]).apply(lambda t: pd.Timestamp(t.year, t.month, 1))
    d = d.sort_values("Date")
    idx = pd.date_range(d["Date"].min(), d["Date"].max(), freq="MS")
    out = (d.set_index("Date").reindex(idx).fillna(0.0)
             .rename_axis("Date").reset_index())
    out["Volume"] = pd.to_numeric(out["Volume"], errors="coerce").fillna(0.0)
    return out

def last_n_months(df: pd.DataFrame, n=24) -> pd.DataFrame:
    if len(df) <= n:
        return df.copy()
    return df.iloc[-n:].copy()

def family_of(model_name: str) -> str:
    if model_name.startswith("Tree_"): return "tree"
    if model_name.startswith("HW_") or model_name.startswith("HW"): return "hw"
    if model_name.startswith("MA_"): return "ma"
    if model_name.startswith("LSTM_"): return "lstm"
    if model_name in {"CrostonClassic","CrostonSBA","CrostonOptimized","TSB"}: return "intermittent"
    return "unknown"

# ---------- Intermittent (Croston/TSB) ----------
def croston_core(y, alpha=0.1, bias_adj='classic'):
    y = np.asarray(y, float)
    n = len(y); fitted = np.zeros(n)
    nz = np.where(y>0)[0]
    if len(nz)==0: return fitted, 0.0
    z = y[nz[0]]; p = 1.0; q = 1
    f_prev = z / max(p, 1e-12)
    if bias_adj=='sba': f_prev *= (1 - alpha/2.0)
    for t in range(n):
        fitted[t] = f_prev
        if y[t] > 0:
            z = alpha*y[t] + (1-alpha)*z
            p = alpha*q + (1-alpha)*p
            q = 1
        else:
            q += 1
        f = z / max(p, 1e-12)
        if bias_adj=='sba': f *= (1 - alpha/2.0)
        f_prev = f
    return fitted, f_prev

def best_alpha(y, grid, variant='classic'):
    best = (None, np.inf, None, None)
    for a in grid:
        fit, last = croston_core(y, alpha=a, bias_adj=('sba' if variant=='sba' else 'classic'))
        sse = np.nansum((y - fit)**2)
        if sse < best[1]: best = (a, sse, fit, last)
    return best

def tsb_fit(y, alpha_d=0.3, alpha_p=0.1):
    y = np.asarray(y, float); n = len(y)
    fitted = np.zeros(n); nz = np.where(y>0)[0]
    if len(nz)==0: return fitted, 0.0
    z = y[nz[0]]; p = 1.0; f_prev = p*z
    for t in range(n):
        fitted[t] = f_prev
        I = 1.0 if y[t]>0 else 0.0
        p = alpha_p*I + (1-alpha_p)*p
        if I>0: z = alpha_d*y[t] + (1-alpha_d)*z
        f_prev = p*z
    return fitted, f_prev

def tsb_grid(y, grid_d, grid_p):
    best = (None, None, np.inf)
    for ad in grid_d:
        for ap in grid_p:
            fit, _ = tsb_fit(y, ad, ap)
            sse = np.nansum((y - fit)**2)
            if sse < best[2]:
                best = (ad, ap, sse)
    return best[:2]

# ---------- Holt–Winters ----------
from statsmodels.tsa.holtwinters import ExponentialSmoothing
def fit_hw(y: np.ndarray, model_name: str, seasonal_periods=12):
    parts = model_name.split("_")
    kv = {}
    for p in parts:
        if "-" in p:
            k,v = p.split("-",1)
            kv[k] = v
    trend = kv.get("trend","none"); trend = (trend if trend!="none" else None)
    damped = kv.get("damped","False").lower()=="true"
    season = kv.get("season","none"); season = (season if season!="none" else None)
    sp = seasonal_periods if season is not None else None
    mod = ExponentialSmoothing(y, trend=trend, damped_trend=damped, seasonal=season, seasonal_periods=sp)
    fit = mod.fit()
    return fit

# ---------- Moving Average ----------
def moving_average_forecast(y: np.ndarray, window: int, h: int) -> np.ndarray:
    if len(y) == 0: return np.zeros(h)
    w = min(window, len(y))
    m = float(np.mean(y[-w:]))
    return np.array([m]*h, float)

# ---------- Tree-based ----------
from sklearn.ensemble import RandomForestRegressor, GradientBoostingRegressor, ExtraTreesRegressor, AdaBoostRegressor
try:
    from xgboost import XGBRegressor; HAS_XGB = True
except Exception:
    HAS_XGB = False
try:
    from lightgbm import LGBMRegressor; HAS_LGBM = True
except Exception:
    HAS_LGBM = False

def get_tree_model(name: str):
    if name=="RandomForest":  return RandomForestRegressor(n_estimators=300, random_state=42, n_jobs=-1)
    if name=="GradientBoost": return GradientBoostingRegressor(random_state=42)
    if name=="ExtraTrees":    return ExtraTreesRegressor(n_estimators=400, random_state=42, n_jobs=-1)
    if name=="AdaBoost":      return AdaBoostRegressor(random_state=42)
    if name=="XGBoost" and HAS_XGB:
        return XGBRegressor(n_estimators=500, max_depth=6, learning_rate=0.05,
                            subsample=0.8, colsample_bytree=0.8, random_state=42, n_jobs=-1)
    if name=="LightGBM" and HAS_LGBM:
        return LGBMRegressor(n_estimators=600, learning_rate=0.05,
                             subsample=0.8, colsample_bytree=0.8, random_state=42, n_jobs=-1)
    raise ValueError(f"Tree model not available: {name}")

def make_tree_features(df: pd.DataFrame, max_lag=6, roll_windows=(3,6), add_calendar=True):
    d = df.copy().sort_values("Date").reset_index(drop=True)
    d["y"] = d["Volume"].astype(float)
    for L in range(1, max_lag+1):
        d[f"lag_{L}"] = d["y"].shift(L)
    for w in roll_windows:
        d[f"roll_mean_{w}"] = d["y"].shift(1).rolling(w).mean()
    if add_calendar:
        d["month"] = d["Date"].dt.month
        d["year"]  = d["Date"].dt.year
        d["sin_m"] = np.sin(2*np.pi*d["month"]/12.0)
        d["cos_m"] = np.cos(2*np.pi*d["month"]/12.0)
    feats = [c for c in d.columns if c not in ["Date","Volume","y"]]
    d = d.dropna(subset=feats).reset_index(drop=True)
    return d, feats

# ---------- Artifact schema ----------
@dataclass
class Artifact:
    sku: str
    family: str
    model_name: str
    trained_upto: str
    extra: Dict[str, Any]
    pickled_model_path: str

def train_and_save_all(
    base_df: pd.DataFrame,
    best_table: pd.DataFrame,
    out_dir: str = "model_store",
    seasonal_periods: int = 12,
    max_lag_tree: int = 6,
    roll_windows_tree: Tuple[int,int] = (3,6),
) -> pd.DataFrame:
    os.makedirs(out_dir, exist_ok=True)
    artifacts = []

    for _, row in best_table.iterrows():
        sku = str(row["SKU"])
        best = str(row["Best_Model"])
        fam = family_of(best)
        sku_dir = os.path.join(out_dir, sku); os.makedirs(sku_dir, exist_ok=True)

        raw = base_df[base_df["SKU"]==sku][["Date","Volume"]]
        if raw.empty: continue
        cont = make_monthly(raw)
        cont24 = last_n_months(cont, 24)
        trained_upto = str(cont24["Date"].max().date())

        if fam == "intermittent":
            y = cont24["Volume"].values.astype(float)
            if best in ("CrostonClassic","CrostonOptimized"):
                a = 0.1
                pkl_path = os.path.join(sku_dir, "intermittent.pkl")
                with open(pkl_path, "wb") as f: pickle.dump({"type":"croston","variant":"classic","alpha":float(a)}, f)
                artifacts.append(Artifact(sku, fam, best, trained_upto, {"alpha":float(a)}, pkl_path))
            elif best=="CrostonSBA":
                a = 0.1
                pkl_path = os.path.join(sku_dir, "intermittent.pkl")
                with open(pkl_path, "wb") as f: pickle.dump({"type":"croston","variant":"sba","alpha":float(a)}, f)
                artifacts.append(Artifact(sku, fam, best, trained_upto, {"alpha":float(a)}, pkl_path))
            elif best=="TSB":
                ad, ap = 0.3, 0.1
                pkl_path = os.path.join(sku_dir, "intermittent.pkl")
                with open(pkl_path, "wb") as f: pickle.dump({"type":"tsb","alpha_d":float(ad),"alpha_p":float(ap)}, f)
                artifacts.append(Artifact(sku, fam, best, trained_upto, {"alpha_d":float(ad),"alpha_p":float(ap)}, pkl_path))

        elif fam == "hw":
            y = cont24["Volume"].values.astype(float)
            hw_fit = fit_hw(y, best, seasonal_periods=seasonal_periods)
            pkl_path = os.path.join(sku_dir, "hw.pkl")
            with open(pkl_path, "wb") as f: pickle.dump(hw_fit, f)
            artifacts.append(Artifact(sku, fam, best, trained_upto, {"seasonal_periods":seasonal_periods}, pkl_path))

        elif fam == "ma":
            win = 1 if "1MA" in best.upper() else 2
            state = {"window": int(win), "last_series": cont24[["Date","Volume"]].to_dict("records")}
            pkl_path = os.path.join(sku_dir, "ma.pkl")
            with open(pkl_path, "wb") as f: pickle.dump(state, f)
            artifacts.append(Artifact(sku, fam, best, trained_upto, {"window":int(win)}, pkl_path))

        elif fam == "tree":
            base_name = best.replace("Tree_","")
            model = get_tree_model(base_name)
            feat_df, feats = make_tree_features(cont24, max_lag=max_lag_tree, roll_windows=roll_windows_tree, add_calendar=True)
            pkl_path = os.path.join(sku_dir, "tree.pkl")
            if feat_df.empty:
                with open(pkl_path, "wb") as f: pickle.dump({"note":"no features"}, f)
                artifacts.append(Artifact(sku, fam, best, trained_upto, {"feature_cols":[]}, pkl_path))
            else:
                model.fit(feat_df[feats].values, feat_df["y"].values)
                extra = {"feature_cols":feats, "max_lag":max_lag_tree, "roll_windows":roll_windows_tree,
                         "last_series": cont24[["Date","Volume"]].to_dict("records")}
                with open(pkl_path, "wb") as f: pickle.dump({"model":model, "feature_cols":feats, "extra":extra}, f)
                artifacts.append(Artifact(sku, fam, best, trained_upto, extra, pkl_path))

        elif fam == "lstm":
            state = {"note":"LSTM placeholder"}
            pkl_path = os.path.join(sku_dir, "lstm.pkl")
            with open(pkl_path, "wb") as f: pickle.dump(state, f)
            artifacts.append(Artifact(sku, fam, best, trained_upto, {}, pkl_path))
        else:
            continue

    manifest = [asdict(a) for a in artifacts]
    with open(os.path.join(out_dir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    return pd.DataFrame(manifest)

# ---- CLI (allow app.py to call it via subprocess) ----
if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--skus", type=str, default="")
    args = parser.parse_args()

    # TODO: replace these with your real loads if not in memory
    raise SystemExit("Wire up loading of non_zero_SKUs_grouped_df & combined_best_df, then call train_and_save_all(...)")
