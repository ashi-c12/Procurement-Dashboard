# app/io_utils.py
from __future__ import annotations
import os
import re
import tempfile
import shutil
import pandas as pd


# ---------------------------------------------------------------------
# Read Excel history (wide Procurement sheet)
# ---------------------------------------------------------------------
def read_history_xlsx(path: str) -> pd.DataFrame:
    if not os.path.exists(path):
        raise FileNotFoundError(f"Input history file not found: {path}")

    # Prefer "Procurement" sheet; otherwise fall back to the first sheet
    xls = pd.ExcelFile(path)
    sheet_name = "Procurement" if "Procurement" in xls.sheet_names else xls.sheet_names[0]
    df = xls.parse(sheet_name)

    # Normalize column labels (trim spaces)
    df.columns = [str(c).strip() for c in df.columns]
    return df


# ---------------------------------------------------------------------
# Atomic CSV writer
# ---------------------------------------------------------------------
def atomic_write_csv(df: pd.DataFrame, out_path: str) -> None:
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with tempfile.NamedTemporaryFile(
        "w", delete=False, suffix=".tmp", dir=os.path.dirname(out_path)
    ) as tmp:
        df.to_csv(tmp.name, index=False)
        tmp.flush()
        os.fsync(tmp.fileno())
        tmp_path = tmp.name
    shutil.move(tmp_path, out_path)  # atomic on same filesystem


# ---------------------------------------------------------------------
# Melt wide month columns -> long tidy format
# Expects ID columns: "KIT ITEM", "OEM", "Customer Name"
# Month columns like "YYYY-MM" (e.g., "2024-06"); if not found, uses df.columns[6:].
# ---------------------------------------------------------------------
def melt_wide_months(df: pd.DataFrame) -> pd.DataFrame:
    # Required ID columns that actually exist in the file
    required_ids = ["KIT ITEM", "OEM", "Customer Name"]

    missing = [c for c in required_ids if c not in df.columns]
    if missing:
        raise KeyError(f"Missing required columns in history file: {missing}")

    id_vars = required_ids

    # Detect month columns like Feb-2024 / 2024-02
    month_cols = [
        c for c in df.columns
        if c not in id_vars and not pd.isna(pd.to_datetime(c, errors="coerce"))
    ]

    if not month_cols:
        raise KeyError("No month columns detected in history file")

    m = df.melt(
        id_vars=id_vars,
        value_vars=month_cols,
        var_name="Date",
        value_name="Volume",
    )

    m["Date"] = pd.to_datetime(m["Date"], errors="coerce")
    m = m.dropna(subset=["Date"]).reset_index(drop=True)

    m["Volume"] = pd.to_numeric(m["Volume"], errors="coerce").fillna(0.0)

    return m



# ---------------------------------------------------------------------
# Group & build SKU
# ---------------------------------------------------------------------
def build_grouped(melted: pd.DataFrame) -> pd.DataFrame:
    for col in ["KIT ITEM", "OEM", "Customer Name", "Date", "Volume"]:
        if col not in melted.columns:
            raise KeyError(f"Expected column '{col}' in melted dataframe")

    g = (
        melted.groupby(["KIT ITEM", "OEM", "Customer Name", "Date"], as_index=False)["Volume"]
        .sum()
    )
    g["SKU"] = g["KIT ITEM"].astype(str) + "_" + g["OEM"].astype(str) + "_" + g["Customer Name"].astype(str)
    g = g.sort_values(["SKU", "Date"]).reset_index(drop=True)
    return g
