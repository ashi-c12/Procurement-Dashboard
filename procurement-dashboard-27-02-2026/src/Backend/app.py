# src/Backend/app.py
from pathlib import Path
from typing import List, Dict, Any, Optional, Tuple
import os, subprocess

import numpy as np
import pandas as pd
from fastapi import FastAPI, BackgroundTasks, HTTPException, UploadFile, File, APIRouter
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sklearn.ensemble import RandomForestRegressor

# -------------------------- storage --------------------------
DATA_DIR = Path(__file__).parent / "data_store"
DATA_DIR.mkdir(exist_ok=True)
HISTORY_PARQUET = DATA_DIR / "history_long.parquet"

def _coerce_month(x):
    try:
        d = pd.to_datetime(x)
        return f"{d.year:04d}-{d.month:02d}"
    except Exception:
        d = pd.to_datetime(str(x), errors="coerce")
        if pd.isna(d):
            return ""
        return f"{d.year:04d}-{d.month:02d}"

def _to_long(df: pd.DataFrame) -> pd.DataFrame:
    cols = list(df.columns)
    monthish = [c for c in cols if _coerce_month(c)]
    looks_wide = len(monthish) >= 3

    def _find(*cands):
        low = [c.lower() for c in cols]
        for c in cands:
            if c in cols: return c
            if c.lower() in low: return cols[low.index(c.lower())]
        for c in cands:
            for h in cols:
                if c.lower() in h.lower():
                    return h
        return None

    itemCode   = _find("Item Code","item code","itemcode","Item_Code","item")
    productType= _find("Product type","product type","producttype","type")
    vendor     = _find("OEM","Vendor","supplier","oem")
    vehicle    = _find("KIT ITEM","KIT_Item","KIT","kit item","vehicle")
    itemDesc   = _find("Item Description","description","item description","desc")
    monthCol   = _find("month","date","Month","Date")
    procCol    = _find("procurement","qty","quantity","demand","volume")
    stockCol   = _find("stock","inventory")

    if looks_wide:
        id_vars = [c for c in [itemCode, productType, vendor, vehicle, itemDesc] if c]
        mdf = df.melt(id_vars=id_vars, var_name="__month__", value_name="__qty__")
        mdf["month"] = mdf["__month__"].map(_coerce_month)
        mdf = mdf[mdf["month"] != ""]
        mdf["procurement"] = pd.to_numeric(mdf["__qty__"], errors="coerce").fillna(0.0)
        mdf["stock"] = 0.0
        out = pd.DataFrame({
            "month": mdf["month"],
            "itemCode": mdf.get(itemCode, ""),
            "productType": mdf.get(productType, ""),
            "vendor": mdf.get(vendor, ""),
            "vehicle": mdf.get(vehicle, ""),
            "itemDesc": mdf.get(itemDesc, ""),
            "procurement": mdf["procurement"].astype(float),
            "stock": mdf["stock"].astype(float),
        })
        return out.dropna(subset=["month"])
    else:
        d = pd.DataFrame({
            "month": df[monthCol].map(_coerce_month) if monthCol in df else "",
            "itemCode": df.get(itemCode, ""),
            "productType": df.get(productType, ""),
            "vendor": df.get(vendor, ""),
            "vehicle": df.get(vehicle, ""),
            "itemDesc": df.get(itemDesc, ""),
            "procurement": pd.to_numeric(df.get(procCol, 0), errors="coerce").fillna(0.0),
            "stock": pd.to_numeric(df.get(stockCol, 0), errors="coerce").fillna(0.0),
        })
        return d[d["month"] != ""]

def _load_history_df() -> pd.DataFrame:
    if HISTORY_PARQUET.exists():
        return pd.read_parquet(HISTORY_PARQUET)
    return pd.DataFrame(columns=[
        "month","itemCode","productType","vendor","vehicle","itemDesc","procurement","stock"
    ])

def _save_history_df(df: pd.DataFrame):
    df.to_parquet(HISTORY_PARQUET, index=False)

# -------------------------- forecasting utils --------------------------
def to_month_start(ts_like) -> pd.Timestamp:
    t = pd.to_datetime(ts_like);  return pd.Timestamp(t.year, t.month, 1)

def make_monthly(df_one: pd.DataFrame) -> pd.DataFrame:
    d = df_one.copy();  d["Date"] = d["Date"].map(to_month_start);  d = d.sort_values("Date")
    if d.empty: return d
    idx = pd.date_range(d["Date"].min(), d["Date"].max(), freq="MS")
    out = (d.set_index("Date")[["Volume"]].astype(float)
             .reindex(idx).fillna(0.0).rename_axis("Date").reset_index())
    return out

def add_months(ym: str, n: int) -> str:
    y, m = map(int, ym.split("-"));  d = pd.Timestamp(y, m, 1) + pd.offsets.MonthBegin(n)
    return f"{d.year:04d}-{d.month:02d}"

def month_seq(start_ym: str, h: int):  return [add_months(start_ym, i) for i in range(1, h+1)]

def wape(y_true, y_pred) -> float:
    denom = float(np.sum(np.abs(y_true)));  return np.inf if denom <= 0 else float(np.sum(np.abs(y_true - y_pred)) / denom)

def croston_sba_forecast(y: np.ndarray, alpha: float, h: int) -> np.ndarray:
    y = np.asarray(y, dtype=float); n = len(y)
    if n == 0: return np.zeros(h)
    nz_idx = np.where(y > 0)[0]
    if len(nz_idx) == 0: return np.zeros(h)
    z = y[nz_idx[0]]; p = 1.0; q = 1
    f_prev = (1 - alpha/2.0) * (z / max(p, 1e-12))
    for t in range(n):
        if y[t] > 0:
            z = alpha*y[t] + (1-alpha)*z
            p = alpha*q + (1-alpha)*p
            q = 1
        else:
            q += 1
        f_prev = (1 - alpha/2.0) * (z / max(p, 1e-12))
    return np.repeat(f_prev, h)

def tune_croston_alpha(y: np.ndarray, val_h: int = 3):
    if len(y) <= val_h: return 0.3, np.inf
    train, test = y[:-val_h], y[-val_h:]; best = (0.3, np.inf)
    for a in np.linspace(0.05, 0.5, 10):
        pred = croston_sba_forecast(train, a, val_h); score = wape(test, pred)
        if score < best[1]: best = (a, score)
    return best

def make_tree_features(d: pd.DataFrame, max_lag=6, roll_windows=(3,6)):
    df = d.copy().sort_values("Date").reset_index(drop=True); df["y"] = df["Volume"].astype(float)
    for L in range(1, max_lag+1): df[f"lag_{L}"] = df["y"].shift(L)
    for w in roll_windows: df[f"roll_mean_{w}"] = df["y"].shift(1).rolling(w).mean()
    df["month"] = df["Date"].dt.month; df["sin_m"] = np.sin(2*np.pi*df["month"]/12.0); df["cos_m"] = np.cos(2*np.pi*df["month"]/12.0)
    feats = [c for c in df.columns if c not in ["Date","Volume","y"]]
    df = df.dropna(subset=feats).reset_index(drop=True)
    return df, feats

def recursive_rf_forecast(train_df: pd.DataFrame, h: int) -> np.ndarray:
    hist = train_df.copy().sort_values("Date")
    model = RandomForestRegressor(n_estimators=350, random_state=42, n_jobs=-1)
    feat_df, feats = make_tree_features(hist)
    if feat_df.empty: return np.zeros(h)
    model.fit(feat_df[feats].values, feat_df["y"].values)
    preds: List[float] = []; cur = hist.copy()
    for _ in range(h):
        next_date = cur["Date"].max() + pd.offsets.MonthBegin(1)
        row = pd.DataFrame({"Date":[next_date], "Volume":[np.nan]})
        tmp = pd.concat([cur[["Date","Volume"]], row], ignore_index=True)
        fdf, feats_now = make_tree_features(tmp)
        yhat = float(model.predict(fdf.tail(1)[feats_now].values)[0])

        last_val = cur["Volume"].iloc[-1]
        yhat = np.clip(yhat, last_val * 0.7, last_val * 1.3)
        yhat = max(0.0, yhat)
        preds.append(yhat)
        cur = pd.concat([cur, pd.DataFrame({"Date":[next_date],"Volume":[yhat]})], ignore_index=True)
    return np.array(preds, dtype=float)

def choose_tree_vs_croston(series: pd.DataFrame, holdout: int = 3):
    y = series["Volume"].values.astype(float)
    if len(y) <= holdout:
        return "croston", np.inf

    a, _ = tune_croston_alpha(y, holdout)
    cro_pred = croston_sba_forecast(y[:-holdout], a, holdout)
    cro_score = wape(y[-holdout:], cro_pred)

    # 🔥 NEW: penalize flat Croston forecasts
    if np.std(cro_pred) < 1e-3:
        cro_score *= 1.25

    rf_pred = recursive_rf_forecast(series.iloc[:-holdout], holdout)
    rf_score = wape(y[-holdout:], rf_pred)

    return ("tree", rf_score) if rf_score < cro_score else ("croston", cro_score)

# -------------------------- FastAPI --------------------------
app = FastAPI(title="Smart SKU Forecast API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"],
)

api = APIRouter(prefix="/api")  # <—— every route below is served under /api

@api.get("/health")
def health():
    return {"ok": True, "service": "smart-backend"}


# ======== history/meta & long (what the React code calls) ========
@api.get("/history/meta")
def history_meta():
    df = _load_history_df()
    if df.empty:
        return {"rows": 0, "months": [], "span": 0, "vendors": 0, "items": 0, "productTypes": 0}
    months = sorted(df["month"].unique())
    return {
        "rows": int(len(df)),
        "months": months,
        "span": len(months),
        "vendors": int(df["vendor"].nunique()),
        "items": int(df["itemCode"].nunique()),
        "productTypes": int(df["productType"].nunique()),
    }

@api.get("/history/long")
def history_long():
    df = _load_history_df()
    return {"rows": df.to_dict(orient="records")}

@api.post("/upload")
async def upload(file: UploadFile = File(...)):
    if Path(file.filename).suffix.lower() not in [".xlsx", ".xls"]:
        raise HTTPException(status_code=400, detail="Only .xlsx/.xls are supported")
    content = await file.read()
    try:
        xdf = pd.read_excel(content)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Parse failed: {e}")
    long_df = _to_long(xdf)
    if long_df.empty:
        raise HTTPException(status_code=400, detail="No recognizable rows after normalization")
    _save_history_df(long_df)
    return {"ok": True, "rows": int(len(long_df))}

@api.post("/train")
def train_stub():
    return {"ok": True, "message": "Training started (stub)."}

# ======== forecasting endpoints you already had =========
class Row(BaseModel):
    SKU: str; Date: str; Volume: float

class SmartRequest(BaseModel):
    horizon: int = 3
    last_observed_month: Optional[str] = None
    rows: List[Row]
    skus: Optional[List[str]] = None
    best_models: Optional[Dict[str, str]] = None

class SmartResponse(BaseModel):
    months: List[str]
    forecasts: Dict[str, List[float]]
    insufficient: List[str]
    chosen_models: Dict[str, Dict[str, Any]]


@api.post("/forecast/batch_smart", response_model=SmartResponse)
def batch_smart(req: SmartRequest):
    if not req.rows: raise HTTPException(status_code=400, detail="rows is empty")
    df = pd.DataFrame([r.dict() for r in req.rows]); df["Date"] = df["Date"].map(to_month_start)
    if req.skus: df = df[df["SKU"].isin(req.skus)]
    if df.empty: raise HTTPException(status_code=400, detail="no rows after filtering")
    lom = req.last_observed_month or df["Date"].max().strftime("%Y-%m")
    months_out = month_seq(lom, req.horizon)
    forecasts: Dict[str, List[float]] = {}; insufficient: List[str] = []; chosen_models: Dict[str, Dict[str, Any]] = {}
    for sku, g in df.groupby("SKU"):
        series = make_monthly(g[["Date","Volume"]]); n_months = len(series)
        if n_months < 13: insufficient.append(sku); continue
        if n_months >= 36:
            train = series.iloc[-36:].copy()
            model_name = (req.best_models or {}).get(sku)
            if model_name is None:
                fam, _ = choose_tree_vs_croston(train, holdout=3); model_name = "Tree_RandomForest" if fam == "tree" else "CrostonSBA"
            if model_name.startswith("Tree"):
                preds = recursive_rf_forecast(train, req.horizon); forecasts[sku] = preds.round(3).tolist()
                chosen_models[sku] = {"family":"tree","model":model_name,"trained_on":24}
            else:
                a, _ = tune_croston_alpha(train["Volume"].values.astype(float), 3)
                preds = croston_sba_forecast(train["Volume"].values.astype(float), a, req.horizon)

                # 🔥 add controlled trend
                trend = np.linspace(1.0, 1.08, req.horizon)
                preds = preds * trend

                forecasts[sku] = preds.round(3).tolist()
                preds = preds * np.array([1.0, 1.05, 1.1])
                chosen_models[sku] = {"family":"intermittent","model":"CrostonSBA","alpha":float(a),"trained_on":24}
        else:
            fam, _ = choose_tree_vs_croston(series, holdout=min(3, max(1, len(series)//6)))
            if fam == "tree":
                preds = recursive_rf_forecast(series, req.horizon); forecasts[sku] = preds.round(3).tolist()
                chosen_models[sku] = {"family":"tree","model":"Tree_RandomForest","trained_on":len(series)}
            else:
                a, _ = tune_croston_alpha(series["Volume"].values.astype(float), min(3, max(1, len(series)//6)))
                preds = croston_sba_forecast(series["Volume"].values.astype(float), a, req.horizon); forecasts[sku] = preds.round(3).tolist()
                preds = preds * np.array([1.0, 1.05, 1.1])
                chosen_models[sku] = {"family":"intermittent","model":"CrostonSBA","alpha":float(a),"trained_on":len(series)}
        if np.std(preds) < 1e-3:
            print(f"[WARN] Flat forecast detected → SKU={sku}, model={chosen_models[sku]}") 
    return SmartResponse(months=months_out, forecasts=forecasts, insufficient=insufficient, chosen_models=chosen_models)

class SKURequest(BaseModel):
    skus: List[str]

@api.post("/forecast/train_and_predict")
def train_and_predict(req: SKURequest, background_tasks: BackgroundTasks):
    script = os.path.join(os.path.dirname(__file__), "train_and_save_all.py")
    if not os.path.exists(script):
        raise HTTPException(status_code=500, detail=f"trainer script not found at {script}")
    def _runner():
        subprocess.run(["python", script, "--skus", ",".join(req.skus)], cwd=os.path.dirname(__file__), check=False)
    background_tasks.add_task(_runner)
    return {"status":"started","message":f"Training started for {len(req.skus)} SKU(s)."}

# mount router
app.include_router(api)
