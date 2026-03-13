# api/server.py
from __future__ import annotations

import io
import os
import re
import smtplib
import traceback
import logging
import json
import calendar
from email.message import EmailMessage
from datetime import datetime
from typing import Optional, List

import httpx
import numpy as np
import pandas as pd
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, Query, Request, Body, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

# internal imports
from app.pipeline import Config, Trainer
from app.io_utils import read_history_xlsx, melt_wide_months

# From Team 2
import asyncio
from pathlib import Path
from typing import List, Dict, Any, Optional


# For internal import team 2
from app.RFQ_processing import main_call
from app.email_listener import (
    fetch_and_process_emails,
    connect_to_inbox,
    SAVE_DIR
)
from app.quotation_parser import quotation_parser
from app.vendor_selection import test_rfq_normalization, run_selection
from app.po_generation import create_and_dispatch_pos
from app.invoice_matching import invoice_matching
# ---------------------------------------------------------------------
# Env + App
# ---------------------------------------------------------------------
load_dotenv()
#CFG_PATH

app = FastAPI(title="Procurement API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],           # tighten for prod
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

API_PORT = int(os.getenv("API_PORT", "8000"))
#ALLOWED_ORIGIN = os.getenv("ALLOWED_ORIGIN", "http://localhost:3000")

BASE_DIR = Path(__file__).parent
#OUTPUTS_DIR = BASE_DIR / "outputs"

OUTPUTS_DIR = Path(rf"{BASE_DIR}\app\log_folder") #OUTPUTS_DIR location needs to be updated to log_folder in Capstone-Project-main
OUTPUTS_DIR = BASE_DIR.parent / "app"
SENDRFQ_PATH = OUTPUTS_DIR / "Send_rfq" 
COMPLETE_OEM_ITEM_DESCRIPTION = OUTPUTS_DIR / "upload_folder"
MASTERRFQ_PATH = OUTPUTS_DIR / "rfq_folder" 
print(f"OUTPUTS_DIR: {OUTPUTS_DIR}")
ATTACHMENTS_CSV = OUTPUTS_DIR / "log_folder" / "attachments_log.csv"
ATTACHMENTS_XLSX = OUTPUTS_DIR / "log_folder" / "attachments_log.xlsx"
QUOTATION_CANDIDATES = [
    OUTPUTS_DIR / "log_folder" / "quotation_summary.xlsx",
    OUTPUTS_DIR / "log_folder" / "quotation_summary.xls",
    OUTPUTS_DIR / "log_folder" / "quotation_summary.csv",
    OUTPUTS_DIR / "log_folder" / "quotation-summary.xlsx",
    OUTPUTS_DIR / "log_folder" / "quotation-summary.csv",
]
VENDOR_CANDIDATES = [
    OUTPUTS_DIR / "log_folder" / "vendor_winners.xlsx",
    OUTPUTS_DIR / "log_folder" / "vendor_winners.xls",
    OUTPUTS_DIR / "log_folder" / "vendor_winners.csv",
    OUTPUTS_DIR / "log_folder" / "vendor-winners.xlsx",
    OUTPUTS_DIR / "log_folder" / "vendor-winners.csv",
]

log = logging.getLogger("stocknorm")
if not log.handlers:
    log.setLevel(logging.INFO)
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
    log.addHandler(handler)


DEBUG_HISTORY_GAPS = os.getenv("DEBUG_HISTORY_GAPS", "1") == "1"

CFG_PATH = os.path.join(BASE_DIR.parent, "app", "config.yaml")
HERE = os.path.dirname(__file__)
# this is the path your upload endpoint writes to – keep it the single source of truth
STOCK_XLSX = os.path.normpath(os.path.join(HERE, "..", "app", "data", "Stock.xlsx"))

# ---------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------
def _parse_ym(s: str) -> tuple[int, int] | None:
    m = re.match(r"^\s*(20\d{2})-(0[1-9]|1[0-2])\s*$", str(s))
    if not m:
        return None
    return int(m.group(1)), int(m.group(2))

def _ym_le(a: str, b: str) -> bool:
    pa, pb = _parse_ym(a), _parse_ym(b)
    if not pa or not pb:
        return True
    return (pa[0], pa[1]) <= (pb[0], pb[1])

def _ym_ge(a: str, b: str) -> bool:
    pa, pb = _parse_ym(a), _parse_ym(b)
    if not pa or not pb:
        return True
    return (pa[0], pa[1]) >= (pb[0], pb[1])

def _history_bounds() -> tuple[str | None, str | None]:
    lo = os.getenv("HISTORY_MIN_MONTH", "").strip() or None
    hi = os.getenv("HISTORY_MAX_MONTH", "").strip() or None
    return lo, hi

# ---------------------------------------------------------------------
# Stock helpers
# ---------------------------------------------------------------------
def _coerce_month(val) -> str:
    if pd.isna(val):
        return ""
    if isinstance(val, (pd.Timestamp,)):
        return f"{val.year}-{val.month:02d}"
    s = str(val).strip()
    if not s:
        return ""
    m = re.search(r"(20\d{2})[\/\-\s]?([01]?\d)\b", s)
    if m:
        return f"{m.group(1)}-{int(m.group(2)):02d}"
    m = re.search(r"\b([A-Za-z]{3,9})[\/\-\s]?(20\d{2})\b", s)
    if m:
        try:
            mo = list(calendar.month_abbr).index(m.group(1)[:3].title())
            return f"{m.group(2)}-{mo:02d}"
        except ValueError:
            pass
    try:
        d = pd.to_datetime(s)
        return f"{d.year}-{d.month:02d}"
    except Exception:
        return ""





def _read_existing_stock() -> pd.DataFrame:
    """
    Dashboard shouldn't merge stock into /api/history/long anymore.
    Return an empty frame so history stays pure procurement.
    """
    cols = ["month","itemCode","vendor","vehicle","productType","itemDesc","stock"]
    return pd.DataFrame(columns=cols)


def _normalize_stock_df(df: pd.DataFrame) -> pd.DataFrame:
    """
    Normalize arbitrary stock excel → long:
      month, itemCode, productType, vehicle, itemDesc, vendor, stock
    """
    cols_out = ["month", "itemCode", "productType", "vehicle", "itemDesc", "vendor", "stock"]
    if df is None or df.empty:
        log.info("normalize_stock_df: empty input")
        return pd.DataFrame(columns=cols_out)

    df = df.copy()
    df.columns = [str(c).strip() for c in df.columns]
    headers = list(df.columns)

    def _pick(headers, cands):
        norm = lambda s: str(s).lower().replace(" ", "").replace("_", "")
        for c in cands:
            for h in headers:
                if norm(h) == norm(c):
                    return h
        for c in cands:
            for h in headers:
                if norm(c) in norm(h):
                    return h
        return None

    col_vehicle = _pick(headers, [
        "KIT ITEM","Kit Item","KIT","Vehicle","Kit","KIT_ITEM","Kit/Vehicle","Vehicle Model","Kit Name"
    ])
    col_oem = _pick(headers, [
        "OEM","O.E.M","Vendor","Supplier","Brand","Manufacturer","Maker","Oem","Vendor Name"
    ])
    col_item = _pick(headers, [
        "Item Code","Item_Code","itemcode","SKU","Sku","Code","Part No","Part Number",
        "Material Code","Material","Item No","Item ID","ItemNumber","Item #"
    ])
    col_ptype = _pick(headers, [
        "Product type","Product Type","producttype","Type","Product","Category"
    ])
    col_desc = _pick(headers, [
        "Item Description","Description","Item","Name","Item Name","Part Description"
    ])

    col_month = _pick(headers, ["Month","Date","month","date"])
    col_stock = _pick(headers, ["Stock","Qty","Quantity","Inventory","Volume","On Hand","On-hand"])

    def _S_col(col: str | None, default: str = "") -> pd.Series:
        if col and col in df.columns:
            return df[col].astype("string").fillna("").replace("nan","")
        return pd.Series([default] * len(df), index=df.index, dtype="string")

    def _N_col(col: str | None) -> pd.Series:
        if col and col in df.columns:
            return pd.to_numeric(df[col], errors="coerce").fillna(0.0)
        return pd.Series([0.0] * len(df), index=df.index, dtype="float64")

    def _M_series(series: pd.Series) -> pd.Series:
        return series.map(_coerce_month).fillna("")

    # case A: already long
    if col_month and col_stock:
        out = pd.DataFrame({
            "month":       _M_series(df[col_month]),
            "itemCode":    _S_col(col_item),
            "productType": _S_col(col_ptype),
            "vehicle":     _S_col(col_vehicle),
            "itemDesc":    _S_col(col_desc),
            "vendor":      _S_col(col_oem),
            "stock":       _N_col(col_stock),
        })
        out = out[out["month"] != ""].copy()
        key = ["month","itemCode","productType","vehicle","itemDesc","vendor"]
        out = out.groupby(key, as_index=False, dropna=False)["stock"].max()
        return out

    # case B: wide
    def _is_month_col(c):
        if isinstance(c, (pd.Timestamp, np.datetime64, datetime)):
            return True
        s = str(c).strip()
        if not s:
            return False
        if re.match(r"^(20\d{2})[-/ ]?(0?[1-9]|1[0-2])$", s):
            return True
        if re.match(r"^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[A-Za-z]*[-/ ]?(?:20\d{2}|\d{2})$", s, re.IGNORECASE):
            return True
        try:
            d = pd.to_datetime(s, errors="raise")
            return pd.notna(d)
        except Exception:
            return False

    id_cols    = [c for c in [col_vehicle, col_oem, col_item, col_ptype, col_desc] if c]
    month_cols = [c for c in df.columns if _is_month_col(c)]
    if not month_cols:
        return pd.DataFrame(columns=cols_out)

    wide = df.copy()
    long = wide.melt(
        id_vars=id_cols if id_cols else None,
        value_vars=month_cols,
        var_name="__Month__",
        value_name="__Stock__"
    )

    def _to_ym(v):
        if isinstance(v, (pd.Timestamp, np.datetime64, datetime)):
            d = pd.to_datetime(v, errors="coerce")
            return f"{d.year:04d}-{d.month:02d}" if pd.notna(d) else ""
        s = str(v).strip()
        if not s:
            return ""
        m = re.match(r"^(20\d{2})[-/ ]?(0?[1-9]|1[0-2])$", s)
        if m:
            return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}"
        m = re.match(r"^([A-Za-z]{3,9})[-/ ]?(20\d{2}|\d{2})$", s)
        if m:
            mon3 = m.group(1)[:3].title()
            try:
                month_num = list(calendar.month_abbr).index(mon3)
            except ValueError:
                month_num = 0
            if month_num:
                year = int(m.group(2))
                if year < 100:
                    year += 2000
                return f"{year:04d}-{month_num:02d}"
        d = pd.to_datetime(s, errors="coerce")
        return f"{d.year:04d}-{d.month:02d}" if pd.notna(d) else ""

    def _S_long(col: str | None) -> pd.Series:
        if col and col in long.columns:
            return long[col].astype("string").fillna("").replace("nan","")
        return pd.Series([""] * len(long), index=long.index, dtype="string")

    out = pd.DataFrame({
        "month":       long["__Month__"].map(_to_ym),
        "itemCode":    _S_long(col_item),
        "productType": _S_long(col_ptype),
        "vehicle":     _S_long(col_vehicle),
        "itemDesc":    _S_long(col_desc),
        "vendor":      _S_long(col_oem),
        "stock":       pd.to_numeric(long["__Stock__"], errors="coerce").fillna(0.0),
    })

    out = out[out["month"] != ""].copy()
    key = ["month","itemCode","productType","vehicle","itemDesc","vendor"]
    out = out.groupby(key, as_index=False, dropna=False)["stock"].max()
    return out

def _json_safe_records(df: pd.DataFrame) -> list[dict]:
    df = df.replace([np.inf, -np.inf], np.nan).fillna(
        {c: 0.0 for c in df.select_dtypes(include=[float, int]).columns}
    ).fillna("")
    for c in df.columns:
        if pd.api.types.is_numeric_dtype(df[c]):
            df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0).astype(float)
        else:
            df[c] = df[c].astype(str).replace("nan", "")
    return df.to_dict(orient="records")

# def _read_existing_stock() -> pd.DataFrame:
#     """
#     Single source of truth:
#       1) try app/data/Stock.xlsx (what /api/stock/upload writes)
#       2) else try to extract a stock-like sheet from history.xlsx
#     """
#     cols_out = ["month","itemCode","productType","vehicle","itemDesc","stock"]

#     # 1) uploaded / saved stock
#     if os.path.exists(STOCK_XLSX):
#         try:
#             df = pd.read_excel(STOCK_XLSX, sheet_name=0)
#             for c in cols_out:
#                 if c not in df.columns:
#                     df[c] = "" if c != "stock" else 0.0
#             df["month"] = df["month"].map(_coerce_month)
#             df["stock"] = pd.to_numeric(df["stock"], errors="coerce").fillna(0.0)
#             log.info(f"_read_existing_stock: loaded {len(df)} rows from {STOCK_XLSX}")
#             return df[cols_out]
#         except Exception as e:
#             log.info(f"_read_existing_stock: failed to read STOCK_XLSX ({e}); will try history_xlsx")

#     # 2) fallback: history.xlsx
#     cfg = Config.load(CFG_PATH)
#     if not os.path.exists(cfg.history_xlsx):
#         log.info("_read_existing_stock: no STOCK_XLSX and no history_xlsx; returning empty")
#         return pd.DataFrame(columns=cols_out)

#     try:
#         xls = pd.ExcelFile(cfg.history_xlsx)
#     except Exception as e:
#         log.info(f"_read_existing_stock: cannot open history_xlsx ({e}); returning empty")
#         return pd.DataFrame(columns=cols_out)

#     candidate_names = [
#         n for n in xls.sheet_names
#         if str(n).strip().lower() in ("stock","stocks","stock data","stockdata")
#     ]
#     try_order = candidate_names or xls.sheet_names

#     for name in try_order:
#         try:
#             raw = pd.read_excel(cfg.history_xlsx, sheet_name=name, dtype=object)
#             norm = _normalize_stock_df(raw)
#             if not norm.empty:
#                 log.info(f"_read_existing_stock: parsed {len(norm)} rows from sheet '{name}' in history_xlsx")
#                 return norm
#         except Exception as e:
#             log.info(f"_read_existing_stock: sheet '{name}' failed to normalize ({e}); trying next")

#     log.info("_read_existing_stock: nothing found; returning empty")
#     return pd.DataFrame(columns=cols_out)
def _read_existing_stock() -> pd.DataFrame:
    """
    Dashboard shouldn't merge stock into /api/history/long anymore.
    Return an empty frame so history stays pure procurement.
    """
    cols = ["month","itemCode","vendor","vehicle","productType","itemDesc","stock"]
    return pd.DataFrame(columns=cols)

# ---------------------------------------------------------------------
# Stock endpoints
# ---------------------------------------------------------------------
# @app.get("/api/stock")
# def api_get_stock():
#     # ✅ only affects Stock tab
#     df = _read_stock_tab_data()
#     return {"rows": df.to_dict(orient="records"), "meta": {"ok": True, "n": len(df)}}

def _coerce_ym(val: object) -> str:
    """Turn header like 'Feb-2024', '2024-05', Timestamp(...) into 'YYYY-MM'."""
    if pd.isna(val):
        return ""
    if isinstance(val, (pd.Timestamp, )):
        return f"{val.year:04d}-{val.month:02d}"
    s = str(val).strip()
    if not s:
        return ""
    # 2024-05 or 2024/05
    m = pd.to_datetime(s, errors="coerce")
    if pd.notna(m):
        return f"{m.year:04d}-{m.month:02d}"
    return ""

# def _read_stock_from_history() -> pd.DataFrame:
#     """
#     Read ONLY the 2nd sheet of history.xlsx (or a sheet named 'stock')
#     and return it in the format the StockDetailTab expects.
#     This does NOT merge into /api/history/long.
#     """
#     cfg = _load_cfg()
#     path = cfg.history_xlsx

#     cols_out = [
#         "month",
#         "itemCode",
#         "itemDesc",
#         "productType",
#         "vendor",
#         "vehicle",
#         "procurement",
#         "stock",
#     ]

#     if not os.path.exists(path):
#         return pd.DataFrame(columns=cols_out)

#     xls = pd.ExcelFile(path)

#     # pick sheet
#     sheet_name = None
#     for name in xls.sheet_names:
#         if "stock" in str(name).lower():
#             sheet_name = name
#             break
#     if sheet_name is None:
#         # fall back to "2nd tab"
#         sheet_name = xls.sheet_names[1] if len(xls.sheet_names) > 1 else xls.sheet_names[0]

#     raw = pd.read_excel(path, sheet_name=sheet_name, dtype=object)
#     if raw is None or raw.empty:
#         return pd.DataFrame(columns=cols_out)

#     # normalize header spaces
#     raw.columns = [str(c).strip() for c in raw.columns]

#     # try to detect id columns that might be there
#     kit_col = None
#     for cand in ["KIT ITEM", "Kit Item", "KIT", "Vehicle", "Vehicle 1"]:
#         if cand in raw.columns:
#             kit_col = cand
#             break

#     item_code_col = None
#     for cand in ["Item Code", "Item code", "ItemCode"]:
#         if cand in raw.columns:
#             item_code_col = cand
#             break

#     item_desc_col = None
#     for cand in ["Item Description", "Item", "Description"]:
#         if cand in raw.columns:
#             item_desc_col = cand
#             break

#     product_type_col = None
#     for cand in ["Product type", "Product Type"]:
#         if cand in raw.columns:
#             product_type_col = cand
#             break

#     vendor_col = None
#     for cand in ["OEM", "Vendor", "Supplier"]:
#         if cand in raw.columns:
#             vendor_col = cand
#             break

#     # month-like columns → melt to long
#     month_cols: list[tuple[str, str]] = []
#     for c in raw.columns:
#         ym = _coerce_ym(c)
#         if ym:
#             month_cols.append((c, ym))
#     if not month_cols:
#         return pd.DataFrame(columns=cols_out)

#     rows = []
#     for _, r in raw.iterrows():
#         vehicle = str(r.get(kit_col, "") or "").strip()
#         item_code = str(r.get(item_code_col, "") or "").strip()
#         item_desc = str(r.get(item_desc_col, "") or "").strip()
#         product_type = str(r.get(product_type_col, "") or "").strip()
#         vendor = str(r.get(vendor_col, "") or "").strip()

#         for orig, ym in month_cols:
#             qty = pd.to_numeric(r.get(orig, 0), errors="coerce")
#             if pd.isna(qty):
#                 qty = 0.0
#             rows.append(
#                 {
#                     "month": ym,
#                     "itemCode": item_code,
#                     "itemDesc": item_desc,
#                     "productType": product_type,
#                     "vendor": vendor,
#                     "vehicle": vehicle,
#                     "procurement": 0.0,           # stock tab just needs the field
#                     "stock": float(qty),
#                 }
#             )

#     df = pd.DataFrame(rows, columns=cols_out)
#     df = df[df["month"] != ""].copy()
#     return df


# def _read_stock_from_history() -> pd.DataFrame:
#     """
#     Read ONLY the 2nd sheet of history.xlsx (or a sheet named 'stock')
#     and return it in the format the StockDetailTab expects.
#     This does NOT merge into /api/history/long.
#     We ALSO clamp stock months to whatever months actually exist in the main history sheet
#     so the UI doesn't show "26 months missing".
#     """
#     cfg = _load_cfg()
#     path = cfg.history_xlsx

#     cols_out = [
#         "month",
#         "itemCode",
#         "itemDesc",
#         "productType",
#         "vendor",
#         "vehicle",
#         "procurement",
#         "stock",
#     ]

#     if not os.path.exists(path):
#         return pd.DataFrame(columns=cols_out)

#     # 1) figure out which months are REALLY in history
#     try:
#         hist_wide = read_history_xlsx(path)
#         hist_wide = _normalize_history_wide_headers(hist_wide)
#         hist_long = melt_wide_months(hist_wide)
#         # history uses "Date" → convert to YYYY-MM
#         hist_long["__month__"] = pd.to_datetime(hist_long["Date"], errors="coerce").dt.strftime("%Y-%m")
#         valid_months = set(m for m in hist_long["__month__"].dropna().unique().tolist() if m)
#     except Exception:
#         # if anything fails, fall back to "no months" so we don't send garbage
#         valid_months = set()

#     xls = pd.ExcelFile(path)

#     # pick sheet
#     sheet_name = None
#     for name in xls.sheet_names:
#         if "stock" in str(name).lower():
#             sheet_name = name
#             break
#     if sheet_name is None:
#         # fall back to "2nd tab"
#         sheet_name = xls.sheet_names[1] if len(xls.sheet_names) > 1 else xls.sheet_names[0]

#     raw = pd.read_excel(path, sheet_name=sheet_name, dtype=object)
#     if raw is None or raw.empty:
#         return pd.DataFrame(columns=cols_out)

#     # normalize header spaces
#     raw.columns = [str(c).strip() for c in raw.columns]

#     # detect id columns
#     kit_col = next((c for c in ["KIT ITEM", "Kit Item", "KIT", "Vehicle", "Vehicle 1"] if c in raw.columns), None)
#     item_code_col = next((c for c in ["Item Code", "Item code", "ItemCode"] if c in raw.columns), None)
#     item_desc_col = next((c for c in ["Item Description", "Item", "Description"] if c in raw.columns), None)
#     product_type_col = next((c for c in ["Product type", "Product Type"] if c in raw.columns), None)
#     vendor_col = next((c for c in ["OEM", "Vendor", "Supplier"] if c in raw.columns), None)

#     # month-like columns → melt to long
#     month_cols: list[tuple[str, str]] = []
#     for c in raw.columns:
#         ym = _coerce_ym(c)
#         if ym:
#             month_cols.append((c, ym))
#     if not month_cols:
#         return pd.DataFrame(columns=cols_out)

#     rows = []
#     for _, r in raw.iterrows():
#         vehicle = str(r.get(kit_col, "") or "").strip()
#         item_code = str(r.get(item_code_col, "") or "").strip()
#         item_desc = str(r.get(item_desc_col, "") or "").strip()
#         product_type = str(r.get(product_type_col, "") or "").strip()
#         vendor = str(r.get(vendor_col, "") or "").strip()

#         # if this row is totally unidentified, skip it
#         if not item_code and not vehicle and not vendor:
#             continue

#         for orig, ym in month_cols:
#             # ❗ hard clamp to what history actually has
#             if valid_months and ym not in valid_months:
#                 continue

#             qty = pd.to_numeric(r.get(orig, 0), errors="coerce")
#             if pd.isna(qty):
#                 qty = 0.0

#             rows.append(
#                 {
#                     "month": ym,
#                     "itemCode": item_code,
#                     "itemDesc": item_desc,
#                     "productType": product_type,
#                     "vendor": vendor,
#                     "vehicle": vehicle,
#                     "procurement": 0.0,
#                     "stock": float(qty),
#                 }
#             )

#     df = pd.DataFrame(rows, columns=cols_out)

#     if df.empty:
#         return df

#     # drop empty months
#     df = df[df["month"] != ""].copy()

#     # drop rows with no usable key – these are the ones that show up as "blank-key stock rows"
#     key_mask = (
#         (df["itemCode"].astype(str).str.strip() != "")
#         | (df["vendor"].astype(str).str.strip() != "")
#         | (df["vehicle"].astype(str).str.strip() != "")
#     )
#     df = df[key_mask].copy()

#     return df
@app.get("/api/discrepancies")
def api_discrepancies(start: str | None = None, end: str | None = None):
    """
    Compute "missing months" per SKU from the same history data the UI shows,
    but drop stock-only / blank-key rows so they don't show up as 26-month-missing.
    """
    # 1) build the same base as /api/history/long
    cfg = _load_cfg()
    if not os.path.exists(cfg.history_xlsx):
        return {"ok": False, "rows": [], "stats": {"months": []}, "dist": [], "totalSKUs": 0, "totalIssues": 0}

    wide = read_history_xlsx(cfg.history_xlsx)
    wide = _normalize_history_wide_headers(wide)
    long_df = melt_wide_months(wide)
    long_df["month"] = pd.to_datetime(long_df["Date"], errors="coerce").dt.strftime("%Y-%m")

    # window from query
    if start:
        long_df = long_df[long_df["month"] >= start]
    if end:
        long_df = long_df[long_df["month"] <= end]

    # pick extra cols
    prod_col = next((c for c in ["Product type", "Product Type"] if c in wide.columns), None)
    desc_col = "Item Description" if "Item Description" in wide.columns else None

    key_cols = ["KIT ITEM", "OEM", "Item Code"]
    opt_cols = [c for c in [prod_col, desc_col] if c]
    keys = wide[key_cols + opt_cols].drop_duplicates()
    long_df = long_df.merge(keys, on=key_cols, how="left")

    # normalize output columns
    base = pd.DataFrame({
        "month":       long_df["month"].astype(str),
        "itemCode":    long_df["Item Code"].astype(str),
        "vendor":      long_df["OEM"].astype(str),
        "vehicle":     long_df["KIT ITEM"].astype(str),
        "itemDesc":    long_df[desc_col].astype(str) if desc_col else "",
        "qty":         pd.to_numeric(long_df["Volume"], errors="coerce").fillna(0.0),
    })

    # 2) get complete month list in this window
    months = sorted(m for m in base["month"].unique().tolist() if m)

    # 3) group by SKU key
    groups = []
    for (veh, ven, code), g in base.groupby(["vehicle", "vendor", "itemCode"], dropna=False):
        veh = (veh or "").strip()
        ven = (ven or "").strip()
        code = (code or "").strip()

        # 🔴 THIS IS THE IMPORTANT PART
        # skip groups that have no vendor AND no itemCode
        if ven == "" or ven == "-":
            continue

        seen_months = set(g["month"].tolist())
        month_qty = {row["month"]: float(row["qty"]) for _, row in g.iterrows()}
        missing = [m for m in months if m not in seen_months]
        groups.append({
            "key": f"{veh}||{ven}||{code}",
            "vehicle": veh,
            "vendor": ven,
            "itemCode": code,
            "itemDesc": g["itemDesc"].iloc[0] if "itemDesc" in g.columns else "",
            "monthsSeen": list(seen_months),
            "monthQty": month_qty,
            "missing": len(missing),
        })

    # 4) build distribution for the bar chart
    dist_map: dict[int, int] = {}
    for g in groups:
        dist_map[g["missing"]] = dist_map.get(g["missing"], 0) + 1
    dist = [
        {"missing": k, "groups": v}
        for k, v in sorted(dist_map.items(), key=lambda x: x[0])
    ]

    return {
        "ok": True,
        "totalSKUs": len(groups),
        "totalIssues": sum(1 for g in groups if g["missing"] > 0),
        "stats": {
            "months": months,
        },
        "dist": dist,
        "rows": groups,
    }



def _read_stock_from_history() -> pd.DataFrame:
    """
    Super-simple stock reader for a fixed layout:
      KIT ITEM | Item Description | Product type | Vehicle 1 | Item Code | Feb-2024 | Mar-2024 | ...
    This ONLY feeds the Stock tab. Does NOT touch /api/history/long logic.
    """
    cfg = _load_cfg()
    path = cfg.history_xlsx

    cols_out = [
        "month",
        "itemCode",
        "itemDesc",
        "productType",
        "vendor",     # we don't have OEM in this sheet, so leave blank
        "vehicle",
        "procurement",
        "stock",
    ]

    if not os.path.exists(path):
        return pd.DataFrame(columns=cols_out)

    xls = pd.ExcelFile(path)

    # pick "stock" sheet or 2nd sheet
    sheet_name = None
    for name in xls.sheet_names:
        if "stock" in str(name).lower():
            sheet_name = name
            break
    if sheet_name is None:
        sheet_name = xls.sheet_names[1] if len(xls.sheet_names) > 1 else xls.sheet_names[0]

    raw = pd.read_excel(path, sheet_name=sheet_name, dtype=object)
    if raw is None or raw.empty:
        return pd.DataFrame(columns=cols_out)

    # normalize headers
    raw.columns = [str(c).strip() for c in raw.columns]

    # fixed columns
    col_kit    = "KIT ITEM"
    col_desc   = "Item Description"
    col_ptype  = "Product type"
    col_vehicle = "Vehicle 1"
    col_code   = "Item Code"

    # fixed month columns (adjust here when you add months)
    #month_cols = ["Feb-2024", "Mar-2024", "Apr-2024", "May-2024"]
    identity_cols = {col_kit, col_desc, col_ptype, col_vehicle, col_code}

    # NEW: Automatically detect month columns
    # This takes every column NOT in identity_cols that looks like a date
    month_cols = [
        c for c in raw.columns 
        if c not in identity_cols and not pd.isna(pd.to_datetime(c, errors="coerce"))
    ]
    month_cols.sort(key=lambda x: pd.to_datetime(x))
    rows = []
    for _, r in raw.iterrows():
        kit     = str(r.get(col_kit, "") or "").strip()
        desc    = str(r.get(col_desc, "") or "").strip()
        ptype   = str(r.get(col_ptype, "") or "").strip()
        vehicle = str(r.get(col_vehicle, "") or "").strip()
        code    = str(r.get(col_code, "") or "").strip()

        # if literally no identifier, skip
        if not kit and not code and not vehicle:
            continue

        for mc in month_cols:
            if mc not in raw.columns:
                continue
            qty = pd.to_numeric(r.get(mc, 0), errors="coerce")
            if pd.isna(qty) or float(qty) == 0.0:
                continue

            # coerce "Feb-2024" → "2024-02" using pandas
            m = pd.to_datetime(mc, errors="coerce")
            if pd.isna(m):
                continue
            ym = f"{m.year:04d}-{m.month:02d}"

            rows.append(
                {
                    "month": ym,
                    "itemCode": code,
                    "itemDesc": desc,
                    "productType": ptype,
                    "vendor": "",          # sheet doesn't have OEM, keep empty
                    "vehicle": kit or vehicle,
                    "procurement": 0.0,
                    "stock": float(qty),
                }
            )

    df = pd.DataFrame(rows, columns=cols_out)
    if df.empty:
        return df

    # just to keep it clean
    df = df.sort_values(["month", "itemCode", "vehicle"]).reset_index(drop=True)
    log.info("[stock.from_history] static reader rows=%d months=%s",
             len(df), sorted(df["month"].unique().tolist()))
    return df



# expose it
@app.get("/api/stock")
def api_stock():
    df = _read_stock_from_history()
    return {"rows": df.to_dict(orient="records"), "meta": {"ok": True, "n": len(df)}}

def _save_stock(df: pd.DataFrame):
    os.makedirs(os.path.dirname(STOCK_XLSX), exist_ok=True)
    df = df.sort_values(["month","itemCode","productType","vehicle","itemDesc"]).reset_index(drop=True)
    with pd.ExcelWriter(STOCK_XLSX, engine="openpyxl") as w:
        df.to_excel(w, index=False, sheet_name="Stock")

@app.post("/api/stock/upload")
async def api_upload_stock(file: UploadFile = File(...)):
    try:
        raw = await file.read()
        if not raw:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Empty file"})

        fname = getattr(file, "filename", "upload.xlsx")
        log.info(f"[stock.upload] received file={fname} bytes={len(raw):,}")

        try:
            up = pd.read_excel(io.BytesIO(raw), engine="openpyxl", dtype=object)
        except Exception:
            up = pd.read_excel(io.BytesIO(raw), dtype=object)

        up_norm = _normalize_stock_df(up)
        if up_norm.empty:
            return JSONResponse(status_code=400, content={"ok": False, "error": "No valid rows detected in uploaded file"})

        up_norm = _clean_stock_keys(up_norm)
        up_norm["stock"] = pd.to_numeric(up_norm["stock"], errors="coerce").fillna(0.0)

        base = _read_existing_stock()
        base = _clean_stock_keys(base)
        if "stock" in base.columns:
            base["stock"] = pd.to_numeric(base["stock"], errors="coerce").fillna(0.0)

        key = ["month","itemCode","productType","vehicle","itemDesc","vendor"]

        if base.empty:
            added_rows = len(up_norm)
            combined = up_norm.copy()
        else:
            key_cols = key.copy()
            merged = up_norm.merge(base[key_cols], on=key_cols, how="left", indicator=True)
            new_rows = merged[merged["_merge"] == "left_only"]
            added_rows = len(new_rows)

            combined = pd.concat([base, up_norm], ignore_index=True)
            combined = combined.groupby(key_cols, as_index=False, dropna=False)["stock"].max()

        combined = combined.sort_values(key).reset_index(drop=True)
        _save_stock(combined)

        span = {
            "first": (combined["month"].min() if not combined.empty else ""),
            "last":  (combined["month"].max() if not combined.empty else ""),
        }
        log.info(f"[stock.upload] saved rows={len(combined):,} span={span} (+{added_rows} new)")

        return {"ok": True, "file": fname, "added_unique_rows": added_rows, "total_rows": len(combined), "span": span}

    except Exception as e:
        traceback.print_exc()
        log.exception("[stock.upload] failed")
        return JSONResponse(status_code=500, content={"ok": False, "error": f"Upload failed: {e}"})

def _clean_stock_keys(df: pd.DataFrame) -> pd.DataFrame:
    if df is None or df.empty:
        cols = ["month","itemCode","productType","vehicle","itemDesc","vendor","stock"]
        return pd.DataFrame(columns=cols)
    out = df.copy()
    for c in ["itemCode","productType","vehicle","itemDesc","vendor"]:
        if c in out.columns:
            out[c] = out[c].astype("string").fillna("").str.replace("nan", "", regex=False).str.strip()
        else:
            out[c] = ""
    if "month" in out.columns:
        out["month"] = out["month"].map(_coerce_month).fillna("")
    else:
        out["month"] = ""
    if "stock" in out.columns:
        out["stock"] = pd.to_numeric(out["stock"], errors="coerce").fillna(0.0)
    else:
        out["stock"] = 0.0
    out = out[out["month"] != ""].copy()
    return out

# ---------------------------------------------------------------------
# Email + other features
# ---------------------------------------------------------------------
MAIL_FROM   = os.getenv("MAIL_FROM", "")
SMTP_HOST   = os.getenv("SMTP_HOST", "")
SMTP_PORT   = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER   = os.getenv("SMTP_USER", "")
SMTP_PASS   = os.getenv("SMTP_PASS", "")
SMTP_SECURE = os.getenv("SMTP_SECURE", "false").lower() == "true"
SMTP_DEBUG  = os.getenv("SMTP_DEBUG", "0") == "1"

def _split_emails(v: Optional[str]) -> List[str]:
    if not v:
        return []
    return [s.strip() for s in str(v).split(",") if s.strip()]

def send_email_smtp(
    to_list: List[str],
    subject: str,
    text: str,
    attachments: Optional[List[dict]] = None,
    html: Optional[str] = None,
):
    if not MAIL_FROM or not SMTP_HOST:
        print("[SMTP] MAIL_FROM or SMTP_HOST not set; skipping send.")
        return

    msg = EmailMessage()
    msg["From"] = MAIL_FROM
    msg["To"]   = ", ".join(to_list)
    msg["Subject"] = subject
    msg.set_content(text or "")
    if html:
        msg.add_alternative(html, subtype="html")

    for att in attachments or []:
        ct = att.get("content_type") or "application/octet-stream"
        maintype, subtype = ct.split("/", 1)
        msg.add_attachment(att["content"], maintype=maintype, subtype=subtype,
                           filename=att.get("filename") or "attachment")

    print(f"[SMTP] host={SMTP_HOST} port={SMTP_PORT} secure={SMTP_SECURE} to={to_list}")
    try:
        if SMTP_SECURE:
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT) as s:
                if SMTP_DEBUG: s.set_debuglevel(1)
                if SMTP_USER: s.login(SMTP_USER, SMTP_PASS)
                s.send_message(msg)
        else:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as s:
                if SMTP_DEBUG: s.set_debuglevel(1)
                s.ehlo()
                try:
                    s.starttls()
                except smtplib.SMTPException:
                    print("[SMTP] starttls not available; continuing without TLS")
                if SMTP_USER: s.login(SMTP_USER, SMTP_PASS)
                s.send_message(msg)
        print("[SMTP] Sent OK")
    except Exception as e:
        print("[SMTP] Send failed:", e)
        traceback.print_exc()
        raise

def _escape(s: str) -> str:
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def _wrap_html(inner: str, title: str) -> str:
    return f"""<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f7f9;
  font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0"
         style="max-width:640px;margin:0 auto;background:#fff;border-radius:12px;border:1px solid #e5e7eb">
    <tr><td style="padding:18px 24px;border-bottom:1px solid #eef0f3">
      <h1 style="margin:0;font-size:18px">{_escape(title)}</h1>
    </td></tr>
    <tr><td style="padding:20px 24px">{inner}</td></tr>
    <tr><td style="padding:12px 24px;border-top:1px solid #eef0f3;
                   font-size:12px;color:#6b7280">
      Sent automatically by the Procurement Dashboard.
    </td></tr>
  </table>
</body></html>"""

@app.post("/api/send-forecast-email")
@app.post("/api/stock/send-forecast-email")
def api_send_forecast_email(payload: dict = Body(...)):
    to_raw  = (payload or {}).get("to") or ""
    subject = (payload or {}).get("subject") or "Forecast Report"
    csv_str = (payload or {}).get("csv") or ""
    context = (payload or {}).get("context") or {}

    to_list = _split_emails(to_raw)
    if not to_list:
        raise HTTPException(status_code=400, detail="Recipient email(s) required")
    if not isinstance(csv_str, str) or not csv_str.strip():
        raise HTTPException(status_code=400, detail="CSV payload required")

    html = render_forecast_html(context, csv_str)
    attachments = [{
        "filename": "forecast.csv",
        "content": csv_str.encode("utf-8"),
        "content_type": "text/csv",
    }]

    try:
        send_email_smtp(
            to_list, subject,
            "Attached is the latest forecast report.",
            attachments=attachments, html=html
        )
        return {"ok": True, "sentTo": to_list}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"send failed: {e}")

@app.post("/api/stock/notify-upload-email")
async def api_notify_upload_email(req: Request):
    body = await req.json()
    to_list = _split_emails(os.getenv("FORECAST_UPLOAD_NOTIFY_TO", "")) \
              or _split_emails(body.get("to") or "")
    if not to_list:
        raise HTTPException(status_code=400, detail="No recipients configured or provided")
    filename = body.get("filename") or "upload.xlsx"
    note     = body.get("note") or "New data uploaded."
    when     = body.get("when") or datetime.utcnow().isoformat() + "Z"
    html     = render_upload_html(filename, when, note)
    try:
        send_email_smtp(to_list, "Dashboard: New data uploaded", note, html=html)
        return {"ok": True, "sent_to": to_list}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Send failed: {e}")

def render_upload_html(filename: str, when_iso: str, note: str) -> str:
    inner = f"""
      <p style="margin:0 0 12px">A new data file was uploaded and the dashboard has been refreshed.</p>
      <ul style="margin:8px 0 0;padding-left:18px;color:#374151">
        <li><b>File</b>: {_escape(filename)}</li>
        <li><b>Uploaded</b>: {_escape(when_iso)}</li>
      </ul>
      <p style="margin:12px 0 0;color:#374151">{_escape(note)}</p>
    """
    return _wrap_html(inner, "Dashboard: New data uploaded")

def _csv_stats(csv_str: str) -> tuple[int, int]:
    lines = [ln for ln in (csv_str or "").splitlines() if ln.strip()]
    if not lines:
        return (0, 0)
    headers = [h.strip() for h in lines[0].split(",")]
    months  = [h for h in headers if len(h) == 7 and h[4] == "-" and h[:4].isdigit()]
    return (max(len(lines) - 1, 0), len(months))

def render_forecast_html(context: dict, csv_str: str) -> str:
    rows, nmonths = _csv_stats(csv_str)
    months_to_show = context.get("monthsToShow") or nmonths
    scope = ("By Item Code" if context.get("overallByItem")
             else "By Vendor" if context.get("overallByVendor")
             else "By Kit + OEM + Item")
    inner = f"""
      <p style="margin:0 0 12px">Attached is the latest forecast report.</p>
      <table role="presentation" cellspacing="0" cellpadding="0"
             style="border-collapse:collapse;font-size:14px;color:#111827">
        <tr><td style="padding:6px 10px;background:#f9fafb;border:1px solid #e5e7eb"><b>Scope</b></td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb">{_escape(scope)}</td></tr>
        <tr><td style="padding:6px 10px;background:#f9fafb;border:1px solid #e5e7eb"><b>Months</b></td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb">{_escape(str(months_to_show))}</td></tr>
        <tr><td style="padding:6px 10px;background:#f9fafb;border:1px solid #e5e7eb"><b>Rows</b></td>
            <td style="padding:6px 10px;border:1px solid #e5e7eb">{rows:,}</td></tr>
      </table>
      <p style="margin:12px 0 0;color:#6b7280">A CSV file <b>forecast.csv</b> is attached.</p>
    """
    return _wrap_html(inner, "Forecast Report")

# ---------------------------------------------------------------------
# Health & cfg
# ---------------------------------------------------------------------
@app.get("/api/health")
def api_health():
    return {"ok": True}

@app.get("/")
def health():
    return {"ok": True, "service": "procurement-api", "time": datetime.utcnow().isoformat() + "Z"}

def _load_cfg() -> Config:
    cfg = Config.load(CFG_PATH)
    if cfg.history_xlsx and not os.path.isabs(cfg.history_xlsx):
        cfg.history_xlsx = os.path.normpath(
            os.path.join(BASE_DIR.parent, cfg.history_xlsx)
        )

    if not os.path.exists(cfg.history_xlsx):
        raise RuntimeError(
            f"History file not found at configured path: {cfg.history_xlsx}"
        )

    return cfg
def _ensure_trained_up_to_date(cfg: Config):
    if not os.path.exists(cfg.output_csv):
        Trainer(cfg).run()
        return
    df_hist = read_history_xlsx(cfg.history_xlsx)
    df_hist = _normalize_history_wide_headers(df_hist)
    long_df = melt_wide_months(df_hist)
    long_df["month"] = pd.to_datetime(long_df["Date"]).dt.strftime("%Y-%m")
    last_hist = max(long_df["month"])
    df_fore = pd.read_csv(cfg.output_csv)
    forecast_cols = [c for c in df_fore.columns if "-" in c and c[:4].isdigit()]
    if not forecast_cols or last_hist > max(forecast_cols):
        Trainer(cfg).run()

# ---------------------------------------------------------------------
# Forecasts
# ---------------------------------------------------------------------
def _load_forecasts_df(cfg: Config) -> pd.DataFrame:
    if not os.path.exists(cfg.output_csv):
        return Trainer(cfg).run()
    return pd.read_csv(cfg.output_csv)

def _filter_month_cols(df: pd.DataFrame, months: int) -> list[str]:
    month_cols = [
        c for c in df.columns
        if isinstance(c, str) and len(c) == 7 and c[4] == "-" and c[:4].isdigit()
    ]
    month_cols.sort()
    if months and months > 0:
        return month_cols[-months:]
    return month_cols

@app.get("/api/forecasts")
@app.get("/forecasts")
def forecasts(
    oem: str | None = Query(default=None),
    kit: str | None = Query(default=None),
    item_code: str | None = Query(default=None),
    months: int = Query(default=3),
    overall_by_item_code: bool = Query(default=False),
):
    cfg = _load_cfg()
    df = _load_forecasts_df(cfg)
    base = df.copy()

    if overall_by_item_code and item_code and not (oem or kit):
        sub = base[base["Item Code"].astype(str) == str(item_code)]
        if sub.empty:
            return {"mode": "overall_item_code", "data": []}
        mcols = _filter_month_cols(sub, months)
        agg = sub[["Item Code"] + mcols].groupby("Item Code", as_index=False).sum(numeric_only=True)
        return {"mode": "overall_item_code", "data": agg.to_dict(orient="records")}

    if item_code:
        base = base[base["Item Code"].astype(str) == str(item_code)]
    if oem:
        base = base[base["OEM"].astype(str) == str(oem)]
    if kit:
        base = base[base["KIT ITEM"].astype(str) == str(kit)]

    if base.empty:
        return {"mode": "normal", "data": []}

    mcols = _filter_month_cols(base, months)
    cols = ["KIT ITEM", "OEM", "Item Code"] + mcols
    cols = [c for c in cols if c in base.columns]
    return {"mode": "normal", "data": base.loc[:, cols].to_dict(orient="records")}

# ---------------------------------------------------------------------
# history meta
# ---------------------------------------------------------------------
@app.get("/api/history/meta")
@app.get("/history/meta")
def history_meta():
    cfg = _load_cfg()
    if not os.path.exists(cfg.history_xlsx):
        return JSONResponse(
            status_code=404,
            content={"ok": False, "error": f"Missing file: {cfg.history_xlsx}"},
            headers={"Cache-Control": "no-store"},
        )

    df = read_history_xlsx(cfg.history_xlsx)
    # ===============================
    # ✅ CASE 1: ALREADY LONG HISTORY
    # ===============================
    cols = {c.lower() for c in df.columns}

    if "month" in cols and ("stock" in cols or "volume" in cols):
        df.columns = [c.strip().lower() for c in df.columns]

        months = (
            df["month"]
            .dropna()
            .astype(str)
            .unique()
            .tolist()
        )
        months = sorted(m for m in months if len(m) == 7)

        return JSONResponse(
            {
                "ok": True,
                "rows": int(len(df)),
                "span": {
                    "first": months[0] if months else "",
                    "last": months[-1] if months else "",
                    "n_months": len(months),
                },
                "file": cfg.history_xlsx,
                "months": months,
            },
            headers={"Cache-Control": "no-store"},
        )
    try:
        df = _normalize_history_wide_headers(df)
        long_df = melt_wide_months(df)
        long_df["Volume"] = pd.to_numeric(long_df["Volume"], errors="coerce").fillna(0.0)
        long_df = long_df[long_df["Volume"] > 0]
        
    except HTTPException as e:
        return JSONResponse(
            status_code=e.status_code,
            content={"ok": False, "error": str(e.detail), "headers": list(df.columns)},
            headers={"Cache-Control": "no-store"},
        )
    except KeyError as e:
        return JSONResponse(
            status_code=400,
            content={"ok": False, "error": f"History columns missing: {e}", "headers": list(df.columns)},
            headers={"Cache-Control": "no-store"},
        )
    if "month" not in long_df.columns:
        long_df["month"] = pd.to_datetime(long_df["Date"], errors="coerce").dt.strftime("%Y-%m")
    

    lo_env, hi_env = _history_bounds()
    if lo_env:
        long_df = long_df[long_df["month"].map(lambda m: _ym_ge(m, lo_env))]
    if hi_env:
        long_df = long_df[long_df["month"].map(lambda m: _ym_le(m, hi_env))]

    months = sorted(long_df["month"].dropna().astype(str).unique().tolist())

    span = {
        "first": months[0] if months else "",
        "last":  months[-1] if months else "",
        "n_months": len(months),
    }

    return JSONResponse(
        {
            "ok": True,
            "rows": int(len(long_df)),
            "span": span,
            "file": cfg.history_xlsx,
            "months": months,
        },
        headers={"Cache-Control": "no-store"},
    )

# ---------------------------------------------------------------------
# history long (merged with uploaded stock)
# ---------------------------------------------------------------------
@app.get("/api/history/long")
@app.get("/history/long")
def history_long():
    cfg = _load_cfg()
    if os.path.basename(cfg.history_xlsx).lower().startswith("stock"):
        raise HTTPException(
            status_code=400,
            detail="Invalid history source: Stock.xlsx detected instead of procurement history"
    )

    if not os.path.exists(cfg.history_xlsx):
        return JSONResponse(
            status_code=404,
            content={"ok": False, "error": f"Missing file: {cfg.history_xlsx}"},
            headers={"Cache-Control": "no-store"},
        )

    wide = read_history_xlsx(cfg.history_xlsx)

    try:
        wide = _normalize_history_wide_headers(wide)
        long_df = melt_wide_months(wide)
    except HTTPException as e:
        return JSONResponse(
            status_code=e.status_code,
            content={"ok": False, "error": str(e.detail), "headers": list(wide.columns)},
            headers={"Cache-Control": "no-store"},
        )
    except KeyError as e:
        return JSONResponse(
            status_code=400,
            content={"ok": False, "error": f"History columns missing: {e}", "headers": list(wide.columns)},
            headers={"Cache-Control": "no-store"},
        )
     
    long_df["month"] = pd.to_datetime(long_df["Date"]).dt.strftime("%Y-%m")
    latest_hist_month = ""
    if "month" in long_df.columns and not long_df.empty:
        latest_hist_month = (
            long_df["month"]
            .dropna()
            .astype(str)
            .sort_values()
            .iloc[-1]
        )



    prod_col = next((c for c in ["Product type", "Product Type"] if c in wide.columns), None)
    desc_col = "Item Description" if "Item Description" in wide.columns else None

    key_cols = ["KIT ITEM", "OEM", "Item Code"]
    opt_cols = [c for c in [prod_col, desc_col] if c]
    keys = wide[key_cols + opt_cols].drop_duplicates()

    long_df = long_df.merge(keys, on=key_cols, how="left")
    if prod_col and prod_col not in long_df.columns:
        long_df[prod_col] = ""
    if desc_col and desc_col not in long_df.columns:
        long_df[desc_col] = ""

    out = pd.DataFrame({
        "month":       long_df["month"].astype(str),
        "itemCode":    long_df["Item Code"].astype(str),
        "productType": long_df[prod_col].astype(str) if prod_col else "",
        "vendor":      long_df["OEM"].astype(str),
        "vehicle":     long_df["KIT ITEM"].astype(str),
        "itemDesc":    long_df[desc_col].astype(str) if desc_col else "",
        "procurement": pd.to_numeric(long_df["Volume"], errors="coerce"),
    })

    stock_df = _read_existing_stock()
    if not stock_df.empty:
        out = out.merge(
            stock_df[["month","itemCode","vendor","vehicle","productType","itemDesc","stock"]],
            how="outer",
            on=["month","itemCode","vendor","vehicle"],
            suffixes=("", "_stk"),
        )
        if "productType_stk" in out.columns:
            out["productType"] = np.where(
                out["productType_stk"].astype(str).str.strip().ne(""),
                out["productType_stk"].astype(str),
                out["productType"].astype(str),
            )
        if "itemDesc_stk" in out.columns:
            out["itemDesc"] = np.where(
                out["itemDesc_stk"].astype(str).str.strip().ne(""),
                out["itemDesc_stk"].astype(str),
                out["itemDesc"].astype(str),
            )
        out.drop(columns=[c for c in ["productType_stk","itemDesc_stk"] if c in out.columns], inplace=True)
        out["stock"] = pd.to_numeric(out["stock"], errors="coerce").replace([np.inf,-np.inf], np.nan).fillna(0.0)
    else:
        out["stock"] = 0.0
    
    
    lo_env, hi_env = _history_bounds()
    if lo_env:
        out = out[out["month"].map(lambda m: _ym_ge(m, lo_env))]
    if hi_env:
        out = out[out["month"].map(lambda m: _ym_le(m, hi_env))]

    log.info(f"[history.long] merged history {len(out)} rows")
    log.info(f"[debug] months seen in history_long = {sorted(out['month'].unique().tolist())}")

    if DEBUG_HISTORY_GAPS:
        # 1) how many rows came in with stock but NO itemCode/vendor?
        blank_key_stock = out[
            (out["stock"] > 0)
            & (
                (out["itemCode"].astype(str).str.strip() == "")
                | (out["vendor"].astype(str).str.strip() == "")
            )
        ]
        log.info(
            "[history.long][debug] stock rows with blank key cols (itemCode/vendor): %d",
            len(blank_key_stock),
        )

        # 2) months in these bad rows – are they only 2024-02..2024-05?
        bad_months = sorted(blank_key_stock["month"].unique().tolist())
        log.info(
            "[history.long][debug] months seen in blank-key stock rows: %s",
            bad_months,
        )

        # 3) how many distinct 'SKUs' (by KIT) is this adding?
        if not blank_key_stock.empty:
            by_kit = blank_key_stock["vehicle"].nunique()
            log.info(
                "[history.long][debug] distinct KITs in blank-key stock rows: %d",
                by_kit,
            )

        # 4) also useful: how many rows are 'pure procurement' (the normal ones)
        pure_proc = out[(out["procurement"] > 0)]
        log.info(
            "[history.long][debug] normal procurement rows: %d",
            len(pure_proc),
        )

    
    return JSONResponse(
        {"ok": True, "rows": _json_safe_records(out)},
        headers={"Cache-Control": "no-store"},
    )

# ---------------------------------------------------------------------
# uploads (history)
# ---------------------------------------------------------------------
@app.post("/api/history/upload")
async def upload_history(file: UploadFile = File(...)):
    cfg = _load_cfg()
    target = cfg.history_xlsx

    import tempfile
    with tempfile.NamedTemporaryFile(delete=False, suffix=".xlsx") as tmp:
        tmp_path = tmp.name
        content = await file.read()
        tmp.write(content)

    try:
        df = read_history_xlsx(tmp_path)
        df = _normalize_history_wide_headers(df)
        long_df = melt_wide_months(df)

        long_df["month"] = pd.to_datetime(long_df["Date"]).dt.strftime("%Y-%m")
        lo_env, hi_env = _history_bounds()
        if lo_env:
            long_df = long_df[long_df["month"].map(lambda m: _ym_ge(m, lo_env))]
        if hi_env:
            long_df = long_df[long_df["month"].map(lambda m: _ym_le(m, hi_env))]
        span = {
            "first": str(min(long_df["month"])) if not long_df.empty else "",
            "last":  str(max(long_df["month"])) if not long_df.empty else "",
            "n_months": len(sorted(long_df["month"].unique())),
        }

        os.makedirs(os.path.dirname(target), exist_ok=True)
        os.replace(tmp_path, target)
        Trainer(cfg).run()
    except Exception as e:
        try:
            os.remove(tmp_path)
        except Exception:
            pass
        raise HTTPException(status_code=400, detail=f"Invalid history file: {e}")

    return JSONResponse(
        {
            "ok": True,
            "saved": os.path.abspath(target),
            "span": span,
        },
        headers={"Cache-Control": "no-store"},
    )

@app.post("/upload")
@app.post("/api/upload")
def upload(file: UploadFile = File(...)):
    cfg = _load_cfg()
    os.makedirs(os.path.dirname(cfg.history_xlsx), exist_ok=True)
    content = file.file.read()
    with open(cfg.history_xlsx, "wb") as f:
        f.write(content)
    _ensure_trained_up_to_date(cfg)
    return {"ok": True, "saved": cfg.history_xlsx, "size": len(content)}

# ---------------------------------------------------------------------
# header normalization for history
# ---------------------------------------------------------------------
_HIST_HEADER_ALIASES = {
    "KIT ITEM": [
        "KIT ITEM","Kit Item","KIT","Vehicle","KIT_ITEM","Kit","Kit/Vehicle",
        "Kit Name","KITITEM","Kit Item "
    ],
    "OEM": [
        "OEM","O.E.M","Vendor","vendor","Manufacturer","Maker","Brand","Oem","OEM "
    ],
    "Item Code": [
        "Item Code","Item_Code","itemcode","Code","Item code","Part Code","Part No",
        "ItemCode","SKU","Sku","Item No","ItemNumber","Item #","ItemCode "
    ],
}

def _pick_like(headers: list, candidates: list[str]) -> str | None:
    norm = lambda s: str(s).lower().replace(" ", "").replace("_", "")
    for cand in candidates:
        for h in headers:
            if norm(h) == norm(cand):
                return h
    for cand in candidates:
        for h in headers:
            if norm(cand) in norm(h):
                return h
    return None

def _normalize_history_wide_headers(df: pd.DataFrame) -> pd.DataFrame:
    if df is None or df.empty:
        raise HTTPException(status_code=400, detail="History file appears to be empty")

    headers = [str(h) for h in df.columns]
    norm = lambda s: s.lower().strip().replace(" ", "").replace("_", "")

    primary_picks: dict[str, str] = {}
    try_first = {
        "KIT ITEM": _HIST_HEADER_ALIASES.get("KIT ITEM", []),
        "OEM": _HIST_HEADER_ALIASES.get("OEM", []),
        "Item Code": _HIST_HEADER_ALIASES.get("Item Code", []),
    }
    for tgt, cands in try_first.items():
        if cands:
            hit = _pick_like(headers, cands)
            if hit:
                primary_picks[tgt] = hit

    alias_sets = {
        "KIT ITEM": [
            "kit item", "kit", "vehicle", "kit_item", "kititem", "kitname",
            "vehiclemodel", "vehicle_name", "kitvehicle", "kit/vehicle",
        ],
        "OEM": [
            "oem", "vendor", "supplier", "manufacturer", "maker", "brand",
            "oemname", "vendorname", "vendor(oem)", "oem/vendor",
        ],
        "Item Code": [
            "item code", "itemcode", "item_code", "code", "sku", "skucode",
            "materialcode", "material", "material_id", "partno",
            "part number", "partnumber", "itemid", "itemno", "item #", "part #",
        ],
    }

    header_norm_map = {h: norm(h) for h in headers}

    def pick_for(target: str) -> str | None:
        if target in primary_picks:
            return primary_picks[target]

        cands = alias_sets[target]

        for h, hn in header_norm_map.items():
            if any(hn == norm(c) for c in cands):
                return h

        for h, hn in header_norm_map.items():
            if any(norm(c) in hn for c in cands):
                return h

        regexes = {
            "KIT ITEM": r"(?:^|[^a-z])(kit|vehicle)(?:$|[^a-z])",
            "OEM": r"(?:^|[^a-z])(oem|vendor|supplier|manufactur|maker|brand)(?:$|[^a-z])",
            "Item Code": r"(item.?code|sku|material.?code|part.?no|part.?number|item.?id|item.?no|code)$",
        }
        rx = re.compile(regexes[target])
        for h, hn in header_norm_map.items():
            if rx.search(hn):
                return h
        return None

    picks: dict[str, str] = {}
    missing: list[str] = []
    for tgt in ["KIT ITEM", "OEM", "Item Code"]:
        col = pick_for(tgt)
        if col:
            picks[tgt] = col
        else:
            missing.append(tgt)

    if missing:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "Missing required columns",
                "missing": missing,
                "headers_seen": headers,
                "hint": {
                    "KIT ITEM": alias_sets["KIT ITEM"],
                    "OEM": alias_sets["OEM"],
                    "Item Code": alias_sets["Item Code"],
                },
            },
        )

    rename_map = {found: tgt for tgt, found in picks.items() if found != tgt}
    return df.rename(columns=rename_map)

# ---------------------------------------------------------------------
# training endpoint
# ---------------------------------------------------------------------
@app.post("/train")
@app.post("/api/train")
def train():
    cfg = _load_cfg()
    tr = Trainer(cfg)
    wide = tr.run()
    return {"ok": True, "rows": len(wide), "output_csv": cfg.output_csv}

# ---------------------------------------------------------------------
# AI (Gemini)
# ---------------------------------------------------------------------
RAW_KEYS = os.getenv("GEMINI_API_KEY", "")
GEMINI_KEYS = [k.strip() for k in RAW_KEYS.split(",") if k.strip()]
if not GEMINI_KEYS:
    raise RuntimeError("No GEMINI_API_KEY(s) configured")

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")

_key_index = 0
_key_lock = asyncio.Lock()   # important for async safety


async def get_next_gemini_key() -> str:
    global _key_index
    async with _key_lock:
        key = GEMINI_KEYS[_key_index]
        _key_index = (_key_index + 1) % len(GEMINI_KEYS)
        return key

async def call_gemini_with_retry(payload: dict) -> dict:
    last_error = None

    async with httpx.AsyncClient(timeout=40) as client:
        for _ in range(len(GEMINI_KEYS)):
            api_key = await get_next_gemini_key()
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{GEMINI_MODEL}:generateContent?key={api_key}"
            )

            r = await client.post(url, json=payload)

            try:
                data = r.json()
            except Exception:
                data = None

            if r.status_code == 200:
                return data

            last_error = {
                "status": r.status_code,
                "body": data or r.text,
            }

            # Retry ONLY on quota / auth
            if r.status_code not in (429, 403):
                break

            print(f"🔄 Gemini key exhausted, rotating (status {r.status_code})")

    raise HTTPException(
        status_code=502,
        detail={"error": "Gemini failed after all keys tried", "detail": last_error},
    )


@app.get("/api/ai/analyze")
async def ai_ping():
    return {"ok": True, "message": "POST { question, context } to this endpoint."}

@app.post("/api/ai/analyze")
async def ai_analyze(req: Request):
    try:
        body = await req.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON")

    question = (body or {}).get("question")
    context  = (body or {}).get("context")

    if not question:
        raise HTTPException(status_code=400, detail="Missing 'question' in body")

    payload = {
        "contents": [{
            "role": "user",
            "parts": [{
                "text": f"Question:\n{question}\n\nContext:\n{context}"
            }],
        }]
    }

    data = await call_gemini_with_retry(payload)

    text = ""
    try:
        parts = data["candidates"][0]["content"]["parts"]
        text = "\n".join(p.get("text", "") for p in parts).strip()
    except Exception:
        pass

    if not text:
        raise HTTPException(
            status_code=502,
            detail={"error": "Empty response from Gemini", "detail": data},
        )

    return {"text": text}



#-----------------------------
# Send RFQ's to vendors
#-----------------------------

from fastapi import HTTPException
from pathlib import Path
import pandas as pd
import uuid



@app.post("/api/sendrfq")
def sendrfq():
    try:
        print("Sending RFQ...")
        rfq_id = str(uuid.uuid4())[:8] 
        
        # -------------------------------------------------
        # 1. Load config and files
        # -------------------------------------------------
        cfg = _load_cfg()

        # Forecast history (CSV)
        forecast_df = _load_forecasts_df(cfg)

        if forecast_df.empty:
            raise ValueError("Forecast data is empty")

        # History Excel
        #history_df = pd.read_excel(cfg.history_xlsx)
        history_df = pd.read_excel(cfg.history_xlsx, sheet_name=1)  # 2nd sheet

        # Identify stock columns (MMM-YYYY)
        stock_cols = [
            c for c in history_df.columns
            if isinstance(c, str) and "-" in c
        ]

        if not stock_cols:
            raise ValueError("No stock month columns found in history sheet")

        current_stock_col = stock_cols[-1]  # latest = current stock

        # -------------------------------------------------
        # 2. Identify next month forecast column
        # -------------------------------------------------
        month_cols = sorted(
            c for c in forecast_df.columns
            if isinstance(c, str) and len(c) == 7 and c[:4].isdigit()
        )

        if not month_cols:
            raise ValueError("No forecast month columns found")

        next_month_col = month_cols[0]  # nearest / next month

        # -------------------------------------------------
        # 3. Reduce forecast to KIT ITEM + next month qty
        # -------------------------------------------------
        forecast_reduced = forecast_df[[
            "KIT ITEM",
            next_month_col
        ]].copy()

        forecast_reduced.rename(
            columns={next_month_col: "Quantity"},
            inplace=True
        )

        # Remove zero / NaN forecasts
        forecast_reduced["Quantity"] = pd.to_numeric(
            forecast_reduced["Quantity"], errors="coerce"
        ).fillna(0)

        forecast_reduced = forecast_reduced[
            forecast_reduced["Quantity"] > 0
        ]

        # -------------------------------------------------
        # 4. Map KIT ITEM → Item Description (from history)
        # -------------------------------------------------
        if "KIT ITEM" not in history_df.columns or "Item Description" not in history_df.columns:
            raise ValueError("History file must contain 'KIT ITEM' and 'Item Description'")

        """ history_map = history_df[[
            "KIT ITEM",
            "Item Description"
        ]].dropna() """
        history_map = history_df[[
                "KIT ITEM",
                "Item Description",
                current_stock_col
            ]].copy()
        history_map.rename(
                columns={current_stock_col: "Current_Stock"},
                inplace=True
            )
        
        history_map["Current_Stock"] = pd.to_numeric(
                history_map["Current_Stock"], errors="coerce"
            ).fillna(0)

        """ merged = forecast_reduced.merge(
            history_map,
            on="KIT ITEM",
            how="left"
        ) """
        merged = forecast_reduced.merge(
            history_map,
            on="KIT ITEM",
            how="left"
        )

        merged["Current_Stock"] = merged["Current_Stock"].fillna(0)

        # 🔑 NET REQUIREMENT
        merged["Net_Quantity"] = (
            merged["Quantity"] - merged["Current_Stock"]
        ).clip(lower=0)

        merged = merged[
            merged["Net_Quantity"] > 0
        ]


        # -------------------------------------------------
        # 5. Handle repeating Item Descriptions
        #    (sum quantities per description)
        # -------------------------------------------------
        """ raw_sendrfq_df = (
            merged
            .groupby("Item Description", as_index=False)["Quantity"]
            .sum()
        )
        raw_sendrfq_df["Quantity"] = np.ceil(raw_sendrfq_df["Quantity"]).astype(int) """
        raw_sendrfq_df = (
            merged
            .groupby("Item Description", as_index=False)["Net_Quantity"]
            .sum()
        )

        raw_sendrfq_df["Quantity"] = np.ceil(
            raw_sendrfq_df["Net_Quantity"]
        ).astype(int)

        raw_sendrfq_df.drop(columns=["Net_Quantity"], inplace=True)

        # 🔑 CRITICAL: remove zero-quantity items
        raw_sendrfq_df = raw_sendrfq_df[
            raw_sendrfq_df["Quantity"] > 0
        ]

        BUYER_REQ_DIR = MASTERRFQ_PATH 
        BUYER_REQ_DIR.mkdir(parents=True, exist_ok=True)
        buyer_req_file = BUYER_REQ_DIR / f"Buyer_Requirements_for_RFQ_{rfq_id}.xlsx"

        buyer_df = raw_sendrfq_df.copy()
        buyer_df.insert(0, "RFQ ID", rfq_id)   # 🔑 critical
        buyer_df.rename(columns={
            "Item Description": "Part Name",
            "Quantity": "Required Qty"
        }, inplace=True)

        buyer_df.to_excel(buyer_req_file, index=False)

        print(f"📄 Buyer Requirements created -> {buyer_req_file}")
        # -------------------------------------------------
        # 6. Save sendrfq_complete.xlsx
        # -------------------------------------------------
        SENDRFQ_PATH.mkdir(parents=True, exist_ok=True)
        SENDRFQ_PATH_final = SENDRFQ_PATH / "sendrfq_complete.xlsx"
        
        COMPLETE_OEM_ITEM_DESCRIPTION.mkdir(parents=True, exist_ok=True)
        vendor_map_path = COMPLETE_OEM_ITEM_DESCRIPTION / "Complete_OEM_Item_Description.xlsx"

        vendor_df = pd.read_excel(vendor_map_path)

        # Normalize column names (defensive)
        vendor_df.columns = [c.strip() for c in vendor_df.columns]

        required_cols = {"OEM", "Item Description", "Email"}
        if not required_cols.issubset(set(vendor_df.columns)):
            raise ValueError(
                f"Complete_OEM_Item_Description.xlsx must contain {required_cols}"
            )
        print("#"*10)
        print("Reached here")
        print("#"*10)
        # Join demand with vendor selling capability
        vendor_rfq = raw_sendrfq_df.merge(
            vendor_df,
            on="Item Description",
            how="inner"   # 🔑 VERY IMPORTANT
        )

        from collections import defaultdict

        vendor_groups = vendor_rfq.groupby("OEM")
        from dateutil.relativedelta import relativedelta

        next_month = datetime.now() + relativedelta(months=1)
        next_month = next_month.strftime("%B %Y")
        i = 0
        for vendor, vdf in vendor_groups:
            vendor_email = vdf["Email"].iloc[0]

            vendor_rfq_df = vdf[[
                "Item Description",
                "Quantity"
            ]].copy()
            vendor_rfq_df.insert(0, "RFQ ID", rfq_id)

            if vendor_rfq_df.empty:
                print(f"Skipping RFQ email for {vendor} (0 net quantity)")
                continue
            # Save vendor-specific RFQ
            now_rfq = datetime.now()
            vendor_file = SENDRFQ_PATH / f"RFQ_{vendor.replace(' ', '_')}_{now_rfq.strftime('%Y-%m-%d_%H-%M-%S')}.xlsx"
            vendor_rfq_df.to_excel(vendor_file, index=False)

            print(f"Prepared RFQ for {vendor}: {vendor_file}")

            # -----------------------------
            # Send Email
            # -----------------------------
            subject = f"RFQ {rfq_id} – Requirement for {next_month}"


            body = f"""
                    Dear {vendor},

                    Please find attached the Request for Quotation (RFQ).

                    RFQ ID: {rfq_id}
                    Requirement Month: {next_month}

                    Kindly share your quote at the earliest.

                    Regards,
                    Procurement Team
                    """


            send_email_smtp(
                    to_list=[vendor_email],
                    subject=subject,
                    text=body,
                    attachments=[{
                        "filename": vendor_file.name,
                        "content": vendor_file.read_bytes(),
                        "content_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    }]
                )
            print(f"RFQ sent to {vendor_email} with {len(vendor_rfq_df)} items")
            if i > 5:
                break
            i = i + 1

        """ raw_sendrfq_df.to_excel(SENDRFQ_PATH_final, index=False)
        
        print(f"RFQ file created: {SENDRFQ_PATH_final}") """

        return {
            "ok": True,
            "file": str(SENDRFQ_PATH_final),
            "month": next_month_col,
            "rows": len(raw_sendrfq_df)
        }

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Pipeline failed at RFQ creation: {e}"
        )

        

""" @app.get("/api/forecast/next-month-by-item")
def forecast_next_month_by_item():
    cfg = _load_cfg()
    df = _load_forecasts_df(cfg)

    # detect forecast month columns
    month_cols = sorted(
        c for c in df.columns
        if isinstance(c, str) and len(c) == 7 and c[:4].isdigit()
    )

    if not month_cols:
        return {"rows": []}

    next_month = month_cols[0]  # first / nearest forecast month

    result = (
        df.groupby("Item Description", as_index=False)[next_month]
          .sum()
          .rename(columns={next_month: "forecast_qty"})
    )

    print("#"*20)
    print(result)
    print("#"*20)

    return {
        "month": next_month,
        "rows": result.to_dict(orient="records")
    } """

#-----------------------------
# Variables & Constants
#-----------------------------

mail =""
attachments_found =""


#-----------------------------
# Call The Mailbox Processing Pipeline
#-----------------------------

@app.post("/api/connectmailbox")
def connectmailbox():
    try:
        global mail, attachments_found
        # === Step 1: Connect to mailbox and fetch attachments ===
        mail = connect_to_inbox()
        if not mail:
            print("Exiting due to failed email connection.")
            return ("Exiting due to failed email connection.")
        attachments_found = fetch_and_process_emails(mail)
        print(f"✅ Step 1/5 --> Downloaded {len(attachments_found)} new attachments to '{SAVE_DIR}'.")
        if not attachments_found:
            print("No new attachments found to process. Exiting.")
        return {"message": "Attachments downloaded and processed"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Pipeline failed at email connection: {e}")    

    
#-----------------------------
# Parse Quotations Endpoint
#-----------------------------
@app.post("/api/parse_quotations")
def parse_quotations():
    try:
        print("Parsing quotation attachments...")
        quotation_parser()  # Parse all downloaded quotation attachments and update 'quotation_summary.csv' with structured vendor data.
        print("✅ Step 2/5 --> Quotation parsing completed.")
        return {"message": "Quotations parsed successfully"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to parse quotations: {e}")
    
#-----------------------------
# Vendor Selection Endpoint
#-----------------------------
@app.post("/api/vendor_selection")
def vendor_selection():
    try:
        print("Running vendor comparision & selection...")
            
        test_rfq_normalization()  # Test RFQ normalization logic
        BASE_DIR = Path(__file__).resolve().parent
         
        print(f"TARGET_DIR: {OUTPUTS_DIR}")
        #print()
        run_selection(
            quotations_path=OUTPUTS_DIR / "log_folder\\quotation_summary.xlsx",
            winners_out=OUTPUTS_DIR / "log_folder\\vendor_winners.xlsx",
            decision_log_out=OUTPUTS_DIR / "log_folder\\decision_log.xlsx",
            exceptions_out=OUTPUTS_DIR / "log_folder\\exceptions.xlsx",
            line_summary_out=OUTPUTS_DIR / "log_folder\\line_summary.xlsx",
            rfq_summary_out=OUTPUTS_DIR / "log_folder\\rfq_summary.xlsx",
            vendor_oem_map_path=OUTPUTS_DIR / "upload_folder\\Vendorid-OEM.csv",
            oem_ratings_path=OUTPUTS_DIR / "upload_folder\\OEM_Ratings.xlsx",
            requirements_folder=OUTPUTS_DIR / "rfq_folder",
            quotation_summary_path=OUTPUTS_DIR / "log_folder\\quotation_summary.xlsx",
            attachments_log_path=OUTPUTS_DIR / "log_folder\\attachments_log.csv"
        )
        print("✅ Step 3/5 --> Vendor selection completed.")
        return {"message": "Vendor selection completed successfully"}
    except Exception as e: 
        raise HTTPException(status_code=500, detail=f"Failed in vendor selection: {e}")

#-----------------------------
# PO Generation Endpoint
#-----------------------------
@app.post("/api/generate_pos")
def generate_pos():
    try:
        print("Generating and dispatching POs...")
        create_and_dispatch_pos()
        print("✅ Step 4/5 --> PO generation and dispatch completed.")
        return {"message": "PO generation and dispatch completed successfully"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed in PO generation: {e}")
    
#-----------------------------
# Invoice Matching Endpoint
#-----------------------------
@app.get("/api/po_approvals")
def get_po_approvals(status: str = "pending"):
    """Get POs based on status: 'pending', 'approved', or 'all'"""
    try:
        PO_LOG_XLSX = OUTPUTS_DIR / "log_folder" / "po_log.xlsx"
        
        if not os.path.exists(PO_LOG_XLSX):
            return JSONResponse({
                "rows": [],
                "columns": [],
                "total": 0,
                "unapproved": 0,
                "approved": 0
            })
        
        df = pd.read_excel(PO_LOG_XLSX)
        
        # Ensure vendor and RFQ data are populated
        valid_df = df[
            df["Vendor Name"].notna() & 
            (df["RFQ ID"].notna() | df["SKU"].notna())
        ]
        
        # Filter based on status
        if status == "pending":
            # Filter for unapproved POs (action is blank/NaN)
            filtered = valid_df[valid_df["action"].isna() | (valid_df["action"] == "") | (valid_df["action"].astype(str).str.strip() == "")]
        elif status == "approved":
            # Filter for approved POs (action is 'Approved')
            filtered = valid_df[valid_df["action"].notna() & (valid_df["action"].astype(str).str.strip().str.lower() == "approved")]
        else:  # status == "all"
            # Return all valid POs
            filtered = valid_df
        
        # Count unapproved and approved
        unapproved_count = len(valid_df[valid_df["action"].isna() | (valid_df["action"] == "") | (valid_df["action"].astype(str).str.strip() == "")])
        approved_count = len(valid_df[valid_df["action"].notna() & (valid_df["action"].astype(str).str.strip().str.lower() == "approved")])
        
        # Convert to dict for JSON response; include original df index as unique row_id for per-row selection
        rows = []
        for idx, row in filtered.iterrows():
            r = row.fillna("").to_dict()
            r["_row_id"] = int(idx)  # original dataframe index for per-row approve
            rows.append(r)
        columns = list(filtered.columns) + ["_row_id"]
        
        return JSONResponse({
            "rows": rows,
            "columns": columns,
            "total": len(df),
            "unapproved": unapproved_count,
            "approved": approved_count
        })
    except Exception as e:
        log.error(f"Error fetching PO approvals: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/po_approvals/approve")
async def approve_pos(request: Request):
    """Approve selected POs by updating action column to 'Approved'"""
    try:
        body = await request.json()
        row_ids = body.get("row_ids", [])  # List of row indices (from _row_id) to approve
        approve_all = body.get("approve_all", False)
        
        PO_LOG_XLSX = OUTPUTS_DIR / "log_folder" / "po_log.xlsx"
        
        if not os.path.exists(PO_LOG_XLSX):
            raise HTTPException(status_code=404, detail="PO log file not found")
        
        df = pd.read_excel(PO_LOG_XLSX)
        
        if approve_all:
            # Approve all unapproved POs
            mask = df["action"].isna() | (df["action"] == "") | (df["action"].astype(str).str.strip() == "")
            df.loc[mask, "action"] = "Approved"
            approved_count = mask.sum()
        else:
            # Approve only the specific rows by their original dataframe index (_row_id)
            row_indices = [int(rid) for rid in row_ids if str(rid).lstrip("-").isdigit()]
            mask = df.index.isin(row_indices)
            df.loc[mask, "action"] = "Approved"
            approved_count = mask.sum()
        
        # Save back to file
        df.to_excel(PO_LOG_XLSX, index=False)
        
        return JSONResponse({
            "success": True,
            "approved_count": int(approved_count),
            "message": f"Successfully approved {approved_count} PO(s)"
        })
    except Exception as e:
        log.error(f"Error approving POs: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/invoice_matching")
def run_invoice_matching():
    global mail
    try:
        print("Running invoice matching and logging...")
        invoice_matching()
        print("✅ Step 5/5 --> Invoice matching and logging completed.")
        return {"message": "Invoice matching and logging completed successfully"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed in invoice matching: {e}")
    finally:
        if 'mail' in locals():
            mail.logout()
            print("✅ Logged out from mailbox.")
        pass


@app.get("/api/invoice_matching/po_table")
def get_invoice_matching_po_table():
    """Return PO table with columns: RFQ ID, PO ID, Description, Quantity (PO), Unit Cost (PO), Total Value (PO)."""
    try:
        log_dir = OUTPUTS_DIR / "log_folder"
        for name in ["Updated_po_log.xlsx", "po_log.xlsx"]:
            path = log_dir / name
            if path.exists():
                df = pd.read_excel(path)
                rfq_col = "RFQ ID" if "RFQ ID" in df.columns else ("RFQ_ID" if "RFQ_ID" in df.columns else None)
                display = pd.DataFrame()
                display["RFQ ID"] = df[rfq_col] if rfq_col else ""
                display["PO ID"] = df["PO ID"] if "PO ID" in df.columns else ""
                display["Description"] = df["Description"] if "Description" in df.columns else ""
                display["Quantity (PO)"] = df["Quantity"] if "Quantity" in df.columns else (df["Quantity (PO)"] if "Quantity (PO)" in df.columns else "")
                display["Unit Cost (PO)"] = df["Unit Cost"] if "Unit Cost" in df.columns else (df["Unit Cost (PO)"] if "Unit Cost (PO)" in df.columns else "")
                display["Total Value (PO)"] = df["Total Value"] if "Total Value" in df.columns else (df["Total Value (PO)"] if "Total Value (PO)" in df.columns else "")
                rows = display.fillna("").to_dict("records")
                columns = list(display.columns)
                return JSONResponse({"rows": rows, "columns": columns})
        return JSONResponse({"rows": [], "columns": []})
    except Exception as e:
        log.error(f"Error fetching PO table: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/invoice_matching/invoice_table")
def get_invoice_matching_invoice_table():
    """Return invoice table: Vendor Name, Quantity (invoice), Unit Cost (invoice), Total Value (invoice), Exception Reason (from exceptions.xlsx or PO discrepancies)."""
    try:
        log_dir = OUTPUTS_DIR / "log_folder"
        inv_path = None
        for name in ["Updated_Invoice_log.xlsx", "Invoice_log.xlsx"]:
            p = log_dir / name
            if p.exists():
                inv_path = p
                break
        if not inv_path:
            return JSONResponse({"rows": [], "columns": []})

        df = pd.read_excel(inv_path)
        po_number = df["PO Number"] if "PO Number" in df.columns else pd.Series([""] * len(df))
        inv_desc = df["Description"] if "Description" in df.columns else pd.Series([""] * len(df))
        display = pd.DataFrame()
        display["PO ID"] = po_number  # for filtering by RFQ/Description (match to PO table)
        display["Vendor Name"] = df["Vendor Name"] if "Vendor Name" in df.columns else ""
        display["Quantity (invoice)"] = df["Quantity"] if "Quantity" in df.columns else ""
        display["Unit Cost (invoice)"] = df["Unit Cost"] if "Unit Cost" in df.columns else ""
        display["Total Value (invoice)"] = df["Total Cost"] if "Total Cost" in df.columns else (df["Total Value"] if "Total Value" in df.columns else "")

        # Exception Reason: prefer exceptions.xlsx (by RFQ ID), else PO Discrepancies
        po_df = None
        for po_name in ["Updated_po_log.xlsx", "po_log.xlsx"]:
            po_path = log_dir / po_name
            if po_path.exists():
                po_df = pd.read_excel(po_path)
                break
        exc_df = None
        exc_path = log_dir / "exceptions.xlsx"
        if exc_path.exists():
            try:
                exc_df = pd.read_excel(exc_path)
            except Exception:
                exc_df = None
        rfq_col = "RFQ ID" if po_df is not None and "RFQ ID" in po_df.columns else ("RFQ_ID" if po_df is not None and "RFQ_ID" in po_df.columns else None)
        po_id_col = "PO ID" in po_df.columns if po_df is not None else False
        desc_col = "Description" in po_df.columns if po_df is not None else False
        exc_reason_col = "Exception Reason" in exc_df.columns if exc_df is not None else False
        exc_rfq_col = "RFQ ID" if exc_df is not None and "RFQ ID" in exc_df.columns else ("RFQ_ID" if exc_df is not None and "RFQ_ID" in exc_df.columns else None)

        reason_list = []
        po_discrep = {}
        if po_df is not None and po_id_col and desc_col and "Discrepancies" in po_df.columns:
            for _, r in po_df.iterrows():
                key = (str(r.get("PO ID", "")), str(r.get("Description", "")))
                v = r.get("Discrepancies", "")
                if pd.notna(v) and str(v).strip():
                    po_discrep[key] = str(v).strip()
        exc_by_rfq = {}
        if exc_df is not None and exc_reason_col and exc_rfq_col:
            for _, r in exc_df.iterrows():
                rfq = str(r.get(exc_rfq_col, ""))
                if rfq not in exc_by_rfq:
                    exc_by_rfq[rfq] = []
                exc_by_rfq[rfq].append(str(r.get("Exception Reason", "")))
            for rfq in exc_by_rfq:
                exc_by_rfq[rfq] = "; ".join(exc_by_rfq[rfq])
        po_po_to_rfq = {}
        if po_df is not None and rfq_col and po_id_col and desc_col:
            for _, r in po_df.iterrows():
                key = (str(r.get("PO ID", "")), str(r.get("Description", "")))
                po_po_to_rfq[key] = str(r.get(rfq_col, ""))

        for i in range(len(df)):
            po_id = str(po_number.iloc[i]) if i < len(po_number) else ""
            desc = str(inv_desc.iloc[i]) if i < len(inv_desc) else ""
            key = (po_id, desc)
            rfq = po_po_to_rfq.get(key, "") if po_po_to_rfq else ""
            reason = ""
            if exc_by_rfq and rfq and rfq in exc_by_rfq:
                reason = exc_by_rfq[rfq]
            if not reason and key in po_discrep:
                reason = po_discrep[key]
            if not reason and (df["Invoice Status"].iloc[i] if "Invoice Status" in df.columns else ""):
                status = str(df["Invoice Status"].iloc[i]).strip().lower()
                if status == "invoice error":
                    reason = "No matching PO line"
            reason_list.append(reason)
        display["Exception Reason"] = reason_list

        rows = display.fillna("").to_dict("records")
        columns = list(display.columns)
        return JSONResponse({"rows": rows, "columns": columns})
    except Exception as e:
        log.error(f"Error fetching invoice table: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


def _to_json_safe(val):
    """Convert a value to a JSON-serializable native Python type."""
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return ""
    if hasattr(val, "item"):  # numpy scalar
        try:
            return val.item()
        except Exception:
            return str(val)
    if isinstance(val, (np.integer, np.int64, np.int32)):
        return int(val)
    if isinstance(val, (np.floating, np.float64, np.float32)):
        return float(val) if pd.notna(val) else ""
    return val


@app.get("/api/invoice_matching/combined_table")
def get_invoice_matching_combined_table():
    """Return a single table merging PO and Invoice data on (PO ID, Description)."""
    # Same column names beside each other: Quantity, Unit Cost, Total Value (PO then invoice)
    columns = [
        "RFQ ID", "PO ID", "Description",
        "Quantity (PO)", "Quantity (invoice)",
        "Unit Cost (PO)", "Unit Cost (invoice)",
        "Total Value (PO)", "Total Value (invoice)",
        "Vendor Name", "Exception Reason",
    ]
    try:
        log_dir = OUTPUTS_DIR / "log_folder"
        if not log_dir.exists():
            return JSONResponse({"rows": [], "columns": columns})

        # --- Load PO table ---
        po_rows = []
        for name in ["Updated_po_log.xlsx", "po_log.xlsx"]:
            path = log_dir / name
            if path.exists():
                try:
                    df = pd.read_excel(path)
                except Exception as ex:
                    log.warning(f"Could not read {path}: {ex}")
                    continue
                rfq_col = "RFQ ID" if "RFQ ID" in df.columns else ("RFQ_ID" if "RFQ_ID" in df.columns else None)
                for _, r in df.iterrows():
                    po_rows.append({
                        "RFQ ID": r.get(rfq_col, "") if rfq_col else "",
                        "PO ID": r.get("PO ID", ""),
                        "Description": r.get("Description", ""),
                        "Quantity (PO)": r.get("Quantity", r.get("Quantity (PO)", "")),
                        "Unit Cost (PO)": r.get("Unit Cost", r.get("Unit Cost (PO)", "")),
                        "Total Value (PO)": r.get("Total Value", r.get("Total Value (PO)", "")),
                    })
                break
        po_by_key = {}
        for row in po_rows:
            key = (str(row.get("PO ID", "")).strip(), str(row.get("Description", "")).strip())
            if key not in po_by_key:
                po_by_key[key] = row

        # --- Load Invoice with Exception Reason (same logic as invoice_table) ---
        inv_path = None
        for name in ["Updated_Invoice_log.xlsx", "Invoice_log.xlsx"]:
            p = log_dir / name
            if p.exists():
                inv_path = p
                break
        invoice_rows = []
        if inv_path:
            try:
                df = pd.read_excel(inv_path)
            except Exception as ex:
                log.warning(f"Could not read invoice file {inv_path}: {ex}")
                df = pd.DataFrame()
            n_inv = len(df)
            po_number = df["PO Number"] if "PO Number" in df.columns else pd.Series([""] * n_inv)
            inv_desc = df["Description"] if "Description" in df.columns else pd.Series([""] * n_inv)
            # Exception Reason
            po_df = None
            for po_name in ["Updated_po_log.xlsx", "po_log.xlsx"]:
                po_path = log_dir / po_name
                if po_path.exists():
                    try:
                        po_df = pd.read_excel(po_path)
                    except Exception:
                        pass
                    break
            exc_df = None
            if (log_dir / "exceptions.xlsx").exists():
                try:
                    exc_df = pd.read_excel(log_dir / "exceptions.xlsx")
                except Exception:
                    exc_df = None
            rfq_col = "RFQ ID" if po_df is not None and "RFQ ID" in po_df.columns else ("RFQ_ID" if po_df is not None and "RFQ_ID" in po_df.columns else None)
            po_id_col = "PO ID" in po_df.columns if po_df is not None else False
            desc_col = "Description" in po_df.columns if po_df is not None else False
            exc_reason_col = "Exception Reason" in exc_df.columns if exc_df is not None else False
            exc_rfq_col = "RFQ ID" if exc_df is not None and "RFQ ID" in exc_df.columns else ("RFQ_ID" if exc_df is not None and "RFQ_ID" in exc_df.columns else None)
            po_discrep = {}
            if po_df is not None and po_id_col and desc_col and "Discrepancies" in po_df.columns:
                for _, r in po_df.iterrows():
                    key = (str(r.get("PO ID", "")), str(r.get("Description", "")))
                    v = r.get("Discrepancies", "")
                    if pd.notna(v) and str(v).strip():
                        po_discrep[key] = str(v).strip()
            exc_by_rfq = {}
            if exc_df is not None and exc_reason_col and exc_rfq_col:
                for _, r in exc_df.iterrows():
                    rfq = str(r.get(exc_rfq_col, ""))
                    if rfq not in exc_by_rfq:
                        exc_by_rfq[rfq] = []
                    exc_by_rfq[rfq].append(str(r.get("Exception Reason", "")))
                for rfq in exc_by_rfq:
                    exc_by_rfq[rfq] = "; ".join(exc_by_rfq[rfq])
            po_po_to_rfq = {}
            if po_df is not None and rfq_col and po_id_col and desc_col:
                for _, r in po_df.iterrows():
                    key = (str(r.get("PO ID", "")), str(r.get("Description", "")))
                    po_po_to_rfq[key] = str(r.get(rfq_col, ""))

            for i in range(n_inv):
                po_id = str(po_number.iloc[i]) if i < len(po_number) else ""
                desc = str(inv_desc.iloc[i]) if i < len(inv_desc) else ""
                key = (po_id, desc)
                rfq = po_po_to_rfq.get(key, "") if po_po_to_rfq else ""
                reason = ""
                if exc_by_rfq and rfq and rfq in exc_by_rfq:
                    reason = exc_by_rfq[rfq]
                if not reason and key in po_discrep:
                    reason = po_discrep[key]
                if not reason and ("Invoice Status" in df.columns and i < len(df) and str(df["Invoice Status"].iloc[i]).strip().lower() == "invoice error"):
                    reason = "No matching PO line"
                total_inv = ""
                if "Total Cost" in df.columns and i < len(df):
                    total_inv = df["Total Cost"].iloc[i]
                elif "Total Value" in df.columns and i < len(df):
                    total_inv = df["Total Value"].iloc[i]
                invoice_rows.append({
                    "PO ID": po_id,
                    "Description": desc,
                    "Vendor Name": df["Vendor Name"].iloc[i] if "Vendor Name" in df.columns and i < len(df) else "",
                    "Quantity (invoice)": df["Quantity"].iloc[i] if "Quantity" in df.columns and i < len(df) else "",
                    "Unit Cost (invoice)": df["Unit Cost"].iloc[i] if "Unit Cost" in df.columns and i < len(df) else "",
                    "Total Value (invoice)": total_inv,
                    "Exception Reason": reason,
                })

        # --- Merge: one row per invoice line with PO data; then PO-only rows ---
        combined = []
        matched_po_keys = set()
        for inv in invoice_rows:
            key = (str(inv.get("PO ID", "")).strip(), str(inv.get("Description", "")).strip())
            po_row = po_by_key.get(key, {})
            combined.append({
                "RFQ ID": po_row.get("RFQ ID", ""),
                "PO ID": inv.get("PO ID", ""),
                "Description": inv.get("Description", ""),
                "Quantity (PO)": po_row.get("Quantity (PO)", ""),
                "Unit Cost (PO)": po_row.get("Unit Cost (PO)", ""),
                "Total Value (PO)": po_row.get("Total Value (PO)", ""),
                "Vendor Name": inv.get("Vendor Name", ""),
                "Quantity (invoice)": inv.get("Quantity (invoice)", ""),
                "Unit Cost (invoice)": inv.get("Unit Cost (invoice)", ""),
                "Total Value (invoice)": inv.get("Total Value (invoice)", ""),
                "Exception Reason": inv.get("Exception Reason", ""),
            })
            if key in po_by_key:
                matched_po_keys.add(key)
        for key, po_row in po_by_key.items():
            if key in matched_po_keys:
                continue
            combined.append({
                "RFQ ID": po_row.get("RFQ ID", ""),
                "PO ID": po_row.get("PO ID", ""),
                "Description": po_row.get("Description", ""),
                "Quantity (PO)": po_row.get("Quantity (PO)", ""),
                "Unit Cost (PO)": po_row.get("Unit Cost (PO)", ""),
                "Total Value (PO)": po_row.get("Total Value (PO)", ""),
                "Vendor Name": "",
                "Quantity (invoice)": "",
                "Unit Cost (invoice)": "",
                "Total Value (invoice)": "",
                "Exception Reason": "",
            })

        rows = []
        for r in combined:
            rows.append({k: _to_json_safe("" if (pd.isna(v) or v is None) else v) for k, v in r.items()})
        return JSONResponse({"rows": rows, "columns": columns})
    except Exception as e:
        log.error(f"Error fetching combined invoice table: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


def _resolve_col_rfq(df, candidates):
    """Return first column in df that matches any candidate (case/space normalized)."""
    norm = {str(c).strip().lower().replace(" ", "_").replace("-", "_"): c for c in df.columns}
    for cand in candidates:
        key = cand.strip().lower().replace(" ", "_").replace("-", "_")
        if key in norm:
            return norm[key]
    return None


@app.get("/api/invoice_matching/rfq_requirements_table")
def get_invoice_matching_rfq_requirements_table():
    """Return Part Name and Required Quantity from rfq_folder only. Quantity (PO) and Quantity (invoice) are filled from combined_table on the frontend."""
    columns = ["RFQ ID", "Description", "Qty Required"]
    try:
        rfq_folder = OUTPUTS_DIR / "rfq_folder"
        if not rfq_folder.exists():
            return JSONResponse({"rows": [], "columns": columns})
        all_rows = []
        for path in sorted(rfq_folder.iterdir()):
            if path.suffix.lower() not in (".xlsx", ".xls", ".csv"):
                continue
            try:
                df = pd.read_csv(path) if path.suffix.lower() == ".csv" else pd.read_excel(path)
            except Exception as ex:
                log.warning(f"Could not read {path}: {ex}")
                continue
            if df.empty:
                continue
            rfq_col = _resolve_col_rfq(df, ["RFQ ID", "RFQ", "RFQID", "RFQ_Id"]) or (df.columns[0] if len(df.columns) else None)
            part_col = _resolve_col_rfq(df, ["Part", "Part Name", "Item", "Item Name", "Description", "Part No", "Item Code"]) or (df.columns[1] if len(df.columns) > 1 else None)
            req_col = _resolve_col_rfq(df, ["Qty Required", "Qty Needed", "Quantity Required", "Demand", "Required Qty"]) or None
            if not rfq_col or not part_col or not req_col:
                continue
            for _, r in df.iterrows():
                rfq_val = r.get(rfq_col, "")
                part_val = r.get(part_col, "")
                qty_val = r.get(req_col, "")
                if pd.isna(rfq_val) and pd.isna(part_val) and pd.isna(qty_val):
                    continue
                all_rows.append({
                    "RFQ ID": rfq_val,
                    "Description": part_val,
                    "Qty Required": qty_val,
                })
        rows = []
        for r in all_rows:
            rows.append({
                "RFQ ID": _to_json_safe("" if (pd.isna(r["RFQ ID"]) or r["RFQ ID"] is None) else r["RFQ ID"]),
                "Description": _to_json_safe("" if (pd.isna(r["Description"]) or r["Description"] is None) else r["Description"]),
                "Qty Required": _to_json_safe("" if (pd.isna(r["Qty Required"]) or r["Qty Required"] is None) else r["Qty Required"]),
            })
        return JSONResponse({"rows": rows, "columns": columns})
    except Exception as e:
        log.error(f"Error fetching RFQ requirements table: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


# -----------------------------
# File reading helpers (async)
# -----------------------------
def _read_table_sync(path: Path) -> pd.DataFrame:
    if not path.exists():
        raise FileNotFoundError(str(path))
    suf = path.suffix.lower()
    if suf == ".csv":
        df = pd.read_csv(path)
    elif suf in (".xlsx", ".xls"):
        df = pd.read_excel(path)  # first sheet by default
    else:
        raise ValueError(f"Unsupported file type: {suf}")
    return df

async def read_table(path: Path) -> pd.DataFrame:
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, _read_table_sync, path)

def _read_all_sheets_concat(path: Path) -> pd.DataFrame:
    """Synchronous reading of all non-empty sheets and concatenating them."""
    xl = pd.read_excel(path, sheet_name=None)
    dfs = [v for v in xl.values() if not v.empty]
    if not dfs:
        return pd.DataFrame()
    return pd.concat(dfs, ignore_index=True, sort=False)

# -----------------------------
# Serialization helper
# -----------------------------
def df_to_json(df: pd.DataFrame, limit: Optional[int] = None) -> List[Dict[str, Any]]:
    """
    Convert DataFrame -> list[dict] with JSON-safe Python types:
      - datetimes -> ISO strings
      - numpy ints/floats/bools -> native Python
      - NaN / inf / -inf -> None
      - bytes -> decoded string if possible
    """
    if limit:
        df = df.head(limit)
    # convert datetimes to ISO strings (remove tz)
    for c in df.columns:
        try:
            if pd.api.types.is_datetime64_any_dtype(df[c]):
                df[c] = df[c].dt.tz_localize(None).astype(str)
        except Exception:
            pass

    # replace NaN/NaT/inf with None
    df = df.replace({np.nan: None, np.inf: None, -np.inf: None})

    records = df.to_dict(orient="records")

    def normalize(v):
        if v is None:
            return None
        if isinstance(v, (np.integer,)):
            return int(v)
        if isinstance(v, (np.floating,)):
            if np.isnan(v) or np.isinf(v):
                return None
            return float(v)
        if isinstance(v, (np.bool_, bool)):
            return bool(v)
        if isinstance(v, (pd.Timestamp, datetime)):
            try:
                return v.isoformat()
            except Exception:
                return str(v)
        if isinstance(v, (bytes, bytearray)):
            try:
                return v.decode("utf-8", errors="ignore")
            except Exception:
                return str(v)
        return v

    out = []
    for r in records:
        new = {k: normalize(v) for k, v in r.items()}
        out.append(new)
    return out

# -----------------------------
# Utility helpers
# -----------------------------
def _choose_existing_path(candidates: List[Path]) -> Optional[Path]:
    for p in candidates:
        if p.exists():
            return p
    return None

def find_timestamp_column(df: pd.DataFrame) -> Optional[str]:
    lower_map = {c.lower(): c for c in df.columns}
    for name in ("timestamp", "created_at", "time", "date", "datetime", "ts"):
        if name in lower_map:
            return lower_map[name]
    for c in df.columns:
        if pd.api.types.is_datetime64_any_dtype(df[c]):
            return c
    return None

def parse_timestamp_from_filename_series(df: pd.DataFrame) -> Optional[pd.Series]:
    col = None
    if "filename" in df.columns:
        col = "filename"
    elif "file" in df.columns:
        col = "file"
    if not col:
        return None
    s = df[col].astype(str)
    m = s.str.extract(r'(\d{8}-\d{6})', expand=False)
    parsed = pd.to_datetime(m, format="%Y%m%d-%H%M%S", errors="coerce")
    if not parsed.isna().all():
        return parsed
    m2 = s.str.extract(r'(\d{4}-\d{2}-\d{2})', expand=False)
    parsed2 = pd.to_datetime(m2, errors="coerce")
    if not parsed2.isna().all():
        return parsed2
    m3 = s.str.extract(r'(\d{8})', expand=False)
    parsed3 = pd.to_datetime(m3, format="%Y%m%d", errors="coerce")
    if not parsed3.isna().all():
        return parsed3
    return None

# -----------------------------
# Endpoints
# -----------------------------
@app.get("/api/")
async def root():
    return {"ok": True, "note": "File-backed API — endpoints: /api/email_attachments, /api/metrics/attachments_over_time, /api/quotations, /api/metrics/top_winners"}

@app.get("/api/email_attachments")
async def get_email_attachments(limit: int = Query(500, ge=1)):
    path = None
    if ATTACHMENTS_CSV.exists():
        path = ATTACHMENTS_CSV
    elif ATTACHMENTS_XLSX.exists():
        path = ATTACHMENTS_XLSX
    else:
        raise HTTPException(status_code=500, detail="No attachments_log file found in backend/outputs")

    try:
        df = await read_table(path)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed reading attachments file: {e}")

    return df_to_json(df, limit=limit)

@app.get("/api/metrics/attachments_over_time")
async def attachments_over_time(period: str = Query("day", pattern="^(day|week|month)$")):
    path = None
    if ATTACHMENTS_CSV.exists():
        path = ATTACHMENTS_CSV
    elif ATTACHMENTS_XLSX.exists():
        path = ATTACHMENTS_XLSX
    else:
        raise HTTPException(status_code=500, detail="No attachments_log file found in backend/outputs")

    try:
        df = await read_table(path)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed reading attachments file: {e}")

    ts_col = find_timestamp_column(df)
    if ts_col:
        df[ts_col] = pd.to_datetime(df[ts_col], errors="coerce")
        ts = df[ts_col]
    else:
        parsed = parse_timestamp_from_filename_series(df)
        if parsed is not None:
            ts = parsed
        else:
            try:
                mtime = datetime.fromtimestamp(path.stat().st_mtime)
                ts = pd.Series([mtime] * len(df))
            except Exception:
                raise HTTPException(status_code=400, detail="No timestamp-like column and could not derive timestamps")

    if ts.isna().all():
        raise HTTPException(status_code=400, detail="Timestamps exist but could not be parsed")

    if period == "day":
        period_series = ts.dt.date.astype(str)
    elif period == "week":
        period_series = ts.dt.to_period("W").astype(str)
    else:
        period_series = ts.dt.to_period("M").astype(str)

    grouped = period_series.value_counts().sort_index()
    results = [{"date": str(idx), "count": int(cnt)} for idx, cnt in grouped.items()]
    results = sorted(results, key=lambda x: x["date"])
    return results

@app.get("/api/quotations")
async def get_quotations(limit: int = Query(1000, ge=1)):
    path = _choose_existing_path([p for p in map(Path, QUOTATION_CANDIDATES)])
    if not path:
        # fallback any file with 'quotation' in name
        for f in OUTPUTS_DIR.glob("*"):
            if "quotation" in f.name.lower() and f.suffix.lower() in (".xlsx", ".xls", ".csv"):
                path = f
                break
    if not path:
        raise HTTPException(status_code=500, detail="No quotation_summary file found in backend/outputs")

    try:
        # If xlsx: read ALL sheets and concat
        if path.suffix.lower() in (".xlsx", ".xls"):
            loop = asyncio.get_running_loop()
            df = await loop.run_in_executor(None, _read_all_sheets_concat, path)
        else:
            df = await read_table(path)

        if df is None or df.empty:
            return {"rows": [], "columns": [], "note": f"File read but no rows: {path.name}"}

        # try to coerce object columns that look like dates
        for c in df.columns:
            if df[c].dtype == "object":
                try:
                    tmp = pd.to_datetime(df[c], errors="coerce")
                    if tmp.notna().sum() > 0:
                        df[c] = tmp
                except Exception:
                    pass

        rows = df_to_json(df, limit=limit)
        columns = [str(c) for c in df.columns]
        return {"rows": rows, "columns": columns}

    except Exception as exc:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Failed reading quotation file '{path.name}': {type(exc).__name__}: {str(exc)}")

@app.get("/api/metrics/top_winners")
async def top_winners(limit: int = Query(50, ge=1)):
    path = _choose_existing_path(VENDOR_CANDIDATES)
    if not path:
        for f in OUTPUTS_DIR.glob("*"):
            if "vendor" in f.name.lower() and "winner" in f.name.lower() and f.suffix.lower() in (".xlsx", ".xls", ".csv"):
                path = f
                break
    if not path:
        raise HTTPException(status_code=500, detail="No vendor_winners file found in backend/outputs")

    try:
        if path.suffix.lower() in (".xlsx", ".xls"):
            xl = pd.read_excel(path, sheet_name=None)
            dfs = [v for v in xl.values() if not v.empty]
            if not dfs:
                raise ValueError("XLSX contains no usable sheets")
            df = pd.concat(dfs, ignore_index=True, sort=False)
        else:
            df = pd.read_csv(path)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed reading vendor winners file: {e}")

    # find vendor-like column
    vendor_col = None
    vendor_candidates = ["vendor name", "vendor", "vendor_name", "vendorname", "supplier", "supplier name"]
    lower_map = {c.lower().strip(): c for c in df.columns}
    for cand in vendor_candidates:
        if cand in lower_map:
            vendor_col = lower_map[cand]
            break

    rows = df_to_json(df, limit=limit)
    summary = []
    if vendor_col:
        try:
            vc = df[vendor_col].astype(str).fillna("Unknown").str.strip()
            top = vc.value_counts().head(10)
            summary = [{"vendor": str(idx), "wins": int(val)} for idx, val in top.items()]
        except Exception:
            summary = []

    return {"rows": rows, "top_summary": summary, "columns": [str(c) for c in df.columns]}


print("FASTAPI USING server.py FROM:", __file__)
