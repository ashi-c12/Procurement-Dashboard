from unittest.mock import Base
import pandas as pd
import numpy as np
from datetime import datetime
from pathlib import Path
import re
import warnings
warnings.filterwarnings("ignore")
BASE_DIR = Path(__file__).resolve().parent
# ---------------------------------------------------------------------------
# Column map (canonical names used in your outputs)
# ---------------------------------------------------------------------------
COLUMN_MAP = {
    "rfq_id": "RFQ ID",
    "sku": "SKU",
    "vendor_name": "Vendor Name",
    "description": "Description",
    "unit_price": "Unit Cost",
    "shipping_cost": "Shipping Cost",
    "total_cost_with_tax": "Total Cost with Tax",
    "gst_amt": "GST",
    "lead_time_text": "Lead Time",
    "remarks": "Remarks",
    "qty": "Quantity",
    "qty_required": "Qty Required",
    "qty_capacity": "Qty Capacity",
    "vendor_id": "Vendor ID",
    "oem": "OEM",
    "oem_rating": "OEM Rating",
    "required_lead_time_days": "Required Lead Time Days",
    "allow_late_if_gap": "Allow Late If Gap",
    "vendor_rating": "Vendor Rating",
    "late_delivery_pct": "Late Delivery %",
    "quality_reject_pct": "Quality Reject %",
}

# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def _safe_path(path, overwrite=True):
    path = Path(path)
    if overwrite:
        return path
    if path.exists():
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        return path.parent / f"{path.stem}_{timestamp}{path.suffix}"
    return path

def _read_table(path):
    path = Path(path)
    if path.suffix.lower() in [".xlsx", ".xls"]:
        return pd.read_excel(path)
    return pd.read_csv(path)

def _normalize_cols(df):
    out = df.copy()
    out.columns = [str(c).strip().lower().replace(" ", "_").replace("-", "_") for c in out.columns]
    return out

def _resolve_col(df, candidates):
    nd = _normalize_cols(df)
    for cand in candidates:
        key = cand.strip().lower().replace(" ", "_").replace("-", "_")
        if key in nd.columns:
            idx = list(nd.columns).index(key)
            return df.columns[idx]
    return None

def _series_or_nan(df, col):
    return df[col] if col in df.columns else pd.Series(np.nan, index=df.index)

def _clean_key(s):
    out = (
        str(s).strip().lower()
        .replace("&", "and").replace(".", " ").replace(",", " ")
        .replace(" pvt ltd", "").replace(" private limited", "")
        .replace(" ltd", "").replace(" limited", "")
    )
    while "  " in out:
        out = out.replace("  ", " ")
    return out

def _norm_rfq_id(x):
    if pd.isna(x):
        return np.nan
    s = str(x).strip()
    s = re.sub(r'[^A-Za-z0-9]', '', s)
    s = s.upper()
    hex_pattern = re.findall(r'[A-F0-9]{8}', s)
    if hex_pattern:
        return hex_pattern[0]
    if len(s) >= 8:
        return s[:8]
    return s

def _norm_text(x):
    if pd.isna(x):
        return np.nan
    s = str(x).strip().lower()
    s = re.sub(r"\s+", " ", s)
    return s

# ---------------------------------------------------------------------------
# Requirements loader (auto-discover files)
# ---------------------------------------------------------------------------
def load_requirements(requirements_folder=None):
    if requirements_folder is None:
        return pd.DataFrame(columns=["RFQ_ID_norm","Part_norm",COLUMN_MAP["qty_required"]])

    folder_path = Path(requirements_folder)
    if not folder_path.exists():
        print(f"⚠ Requirements folder not found: {requirements_folder}")
        return pd.DataFrame(columns=["RFQ_ID_norm","Part_norm",COLUMN_MAP["qty_required"]])

    requirement_files = list(folder_path.glob("Buyer_Requirements_for_RFQ_*.xlsx")) + \
                        list(folder_path.glob("Buyer_Requirements_for_RFQ_*.xls"))

    frames = []
    for p in requirement_files:
        try:
            df = _read_table(p).copy()
        except Exception as e:
            print(f"⚠ Could not read requirement file {p}: {e}")
            continue

        rfq_col = _resolve_col(df, [COLUMN_MAP["rfq_id"], "RFQ", "RFQID", "RFQ_Id"]) or df.columns[0]
        part_col = _resolve_col(df, ["Part","Part Name","Item","Item Name","Description","Part No","Item Code"]) or df.columns[1]
        req_col = _resolve_col(df, [COLUMN_MAP["qty_required"], "Qty Needed", "Quantity Required", "Demand", "Required Qty"]) or None
        if not req_col or req_col not in df.columns:
            print(f"⚠ Skipping {p.name}: Required quantity column not found")
            continue

        slim = df[[rfq_col, part_col, req_col]].copy()
        slim.columns = [COLUMN_MAP["rfq_id"], "Part", COLUMN_MAP["qty_required"]]
        slim["RFQ_ID_norm"] = slim[COLUMN_MAP["rfq_id"]].map(_norm_rfq_id)
        slim["Part_norm"] = slim["Part"].map(_norm_text)
        slim[COLUMN_MAP["qty_required"]] = pd.to_numeric(slim[COLUMN_MAP["qty_required"]], errors="coerce")

        frames.append(slim[["RFQ_ID_norm","Part_norm",COLUMN_MAP["qty_required"]]])
        print(f"✓ Loaded requirements from {p.name}")

    if not frames:
        print("❌ No valid requirement files found")
        return pd.DataFrame(columns=["RFQ_ID_norm","Part_norm",COLUMN_MAP["qty_required"]])

    req = pd.concat(frames, ignore_index=True)
    req = req.groupby(["RFQ_ID_norm","Part_norm"], as_index=False)[COLUMN_MAP["qty_required"]].max()
    print(f"✓ Combined requirements: {len(req)} unique RFQ-Part combinations")
    return req

# ---------------------------------------------------------------------------
# OEM merge (as before) -----------------------------------------------------
# ---------------------------------------------------------------------------
def merge_oem_ratings(df, vendor_oem_map_path=None, oem_ratings_path=None):
    out = df.copy()
    vname_col = COLUMN_MAP["vendor_name"]
    if vname_col not in out.columns: out[vname_col] = np.nan
    out["_vendor_key"] = out[vname_col].map(_clean_key)

    if vendor_oem_map_path:
        try:
            vmap = _read_table(vendor_oem_map_path).copy()
            vend_cand = _resolve_col(vmap, ["Vendor Name","Vendor","Supplier","Supplier Name"]) or vmap.columns[0]
            vid_cand  = _resolve_col(vmap, ["Vendor ID","Vendor_Id","vendor_id","Vendor Code","VendorCode","Code","Supplier ID","Supplier_ID","SupplierID","ID"])
            oem_cand  = _resolve_col(vmap, ["OEM","OEM Name","oem"])
            vmap["_vendor_key_map"] = vmap[vend_cand].map(_clean_key)
            keep = ["_vendor_key_map"] + ([vid_cand] if vid_cand else []) + ([oem_cand] if oem_cand else [])
            vmap_small = vmap[keep].drop_duplicates("_vendor_key_map")
            out = out.merge(vmap_small, left_on="_vendor_key", right_on="_vendor_key_map", how="left", suffixes=("", "_map"))
            if vid_cand and vid_cand in out.columns: out.rename(columns={vid_cand: COLUMN_MAP["vendor_id"]}, inplace=True)
            if oem_cand and oem_cand in out.columns: out.rename(columns={oem_cand: COLUMN_MAP["oem"]}, inplace=True)
        except Exception as e:
            print(f"⚠ Could not merge vendor-oem map: {e}")

    if oem_ratings_path:
        try:
            rats = _read_table(oem_ratings_path)
            oem_key = _resolve_col(rats, ["OEM", "OEM Name", "oem"]) or rats.columns[0]
            oem_rating_col = _resolve_col(rats, ["OEM Rating","oem_rating","Rating"])
            if oem_rating_col:
                rats_small = rats[[oem_key, oem_rating_col]].copy()
                rats_small.columns = [COLUMN_MAP["oem"], COLUMN_MAP["oem_rating"]]
                out = out.merge(rats_small, on=COLUMN_MAP["oem"], how="left")
        except Exception as e:
            print(f"⚠ Could not merge OEM ratings: {e}")

    out.drop(columns=["_vendor_key_map"], errors="ignore", inplace=True)
    return out

# ---------------------------------------------------------------------------
# Email mapping loader (NEW) -----------------------------------------------
# ---------------------------------------------------------------------------
def load_email_mapping(quotation_summary_path=None, attachments_log_path=None):
    """
    Returns a DataFrame with columns:
      - RFQ_ID_norm, SKU_norm (if present), Vendor_norm, email_id
    Tries quotation_summary_path first; falls back to attachments_log_path if provided.
    """
    frames = []

    if quotation_summary_path and Path(quotation_summary_path).exists():
        try:
            qdf = _read_table(quotation_summary_path).copy()
            if "RFQ ID" in qdf.columns:
                qdf["RFQ_ID_norm"] = qdf["RFQ ID"].map(_norm_rfq_id)
            sku_col = _resolve_col(qdf, ["SKU", "Part", "Item", "Part No", "Item Code"])
            if sku_col:
                qdf["SKU_norm"] = qdf[sku_col].astype(str).str.strip()
            else:
                qdf["SKU_norm"] = pd.NA
            vend_col = _resolve_col(qdf, ["Vendor Name", "Vendor", "Supplier", "Supplier Name"])
            if vend_col:
                qdf["Vendor_norm"] = qdf[vend_col].map(_norm_text)
            else:
                qdf["Vendor_norm"] = pd.NA

            # unify likely email column names
            if "email_id" not in qdf.columns and "Email" in qdf.columns:
                qdf = qdf.rename(columns={"Email": "email_id"})
            if "email_id" in qdf.columns:
                frames.append(qdf[["RFQ_ID_norm","SKU_norm","Vendor_norm","email_id"]].dropna(how="all"))
        except Exception as e:
            print(f"⚠ Could not load quotation summary for email mapping: {e}")

    # fallback to attachments log (if present)
    if not frames and attachments_log_path and Path(attachments_log_path).exists():
        try:
            a = _read_table(attachments_log_path).copy()
            sender_col = _resolve_col(a, ["email_id", "sender_email", "from", "sender", "sender_email_address"])
            filename_col = _resolve_col(a, ["filename", "file", "attachment"])
            if sender_col and filename_col:
                a_small = a[[filename_col, sender_col]].rename(columns={filename_col: "filename", sender_col: "email_id"})
                frames.append(a_small.dropna(how="all"))
        except Exception as e:
            print(f"⚠ Could not load attachments log for email mapping: {e}")

    if not frames:
        return pd.DataFrame(columns=["RFQ_ID_norm","SKU_norm","Vendor_norm","email_id"])
    return pd.concat(frames, ignore_index=True).drop_duplicates()

# ---------------------------------------------------------------------------
# Merge requirements into quotes (unchanged)
# ---------------------------------------------------------------------------
def merge_requirements_into_quotes(quotes_df, requirements_df):
    q = quotes_df.copy()
    q["RFQ_ID_original"] = q.get(COLUMN_MAP["rfq_id"], pd.Series(np.nan, index=q.index))
    q["RFQ_ID_norm"] = q["RFQ_ID_original"].map(_norm_rfq_id)
    q["Desc_norm"] = q.get(COLUMN_MAP["description"], pd.Series(np.nan, index=q.index)).map(_norm_text)

    if COLUMN_MAP["qty_required"] not in q.columns:
        q[COLUMN_MAP["qty_required"]] = np.nan

    if requirements_df is None or requirements_df.empty:
        return q, pd.DataFrame()

    req = requirements_df.copy()
    need = q[COLUMN_MAP["qty_required"]].isna()
    if need.any():
        left = q.loc[need, ["RFQ_ID_norm","Desc_norm"]].rename(columns={"Desc_norm":"Part_norm"})
        tmp = left.merge(req, on=["RFQ_ID_norm","Part_norm"], how="left", sort=False)
        q.loc[need, COLUMN_MAP["qty_required"]] = pd.to_numeric(tmp[COLUMN_MAP["qty_required"]], errors="coerce").to_numpy()

    return q, pd.DataFrame()

# ---------------------------------------------------------------------------
# Scoring (improved price handling) -----------------------------------------
# ---------------------------------------------------------------------------
def score_vendors(df):
    df = df.dropna(how="all").copy()

    def _parse_days(x):
        if pd.isna(x): return np.nan
        if isinstance(x, (int, float)): return x
        s = str(x).lower()
        match = re.search(r'(\d+)', s)
        return float(match.group(1)) if match else np.nan

    if COLUMN_MAP["lead_time_text"] in df.columns:
        df["lead_time_days"] = df[COLUMN_MAP["lead_time_text"]].apply(_parse_days)
    else:
        df["lead_time_days"] = np.nan

    qty_cap = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["qty_capacity"]), errors="coerce")
    qty_vend = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["qty"]), errors="coerce")
    qty = np.maximum(qty_cap.fillna(0), qty_vend.fillna(0))
    qty = qty.replace(0, 1)

    unit = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["unit_price"]), errors="coerce")
    gst_amt = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["gst_amt"]), errors="coerce").fillna(0)
    ship_amt = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["shipping_cost"]), errors="coerce").fillna(0)
    tct = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["total_cost_with_tax"]), errors="coerce")

    df["_has_valid_price"] = (
        (unit.notna() & (unit > 0)) |
        (tct.notna() & (tct > 0))
    )

    df["_is_zero_price"] = (
        ((unit.notna() & (unit == 0)) | (unit.isna())) &
        ((tct.notna() & (tct == 0)) | (tct.isna()))
    )

    df["_is_missing_price"] = (unit.isna() & tct.isna())

    line_total = np.where(
        tct.notna(), tct,
        np.where(
            unit.notna(), (unit * qty) + gst_amt + ship_amt,
            np.nan
        )
    )
    df["line_total"] = pd.to_numeric(line_total, errors="coerce")

    per_unit = np.where(qty > 0, df["line_total"] / qty, np.nan)
    df["_per_unit_line_total"] = pd.to_numeric(per_unit, errors="coerce")

    req_days = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["required_lead_time_days"]), errors="coerce")
    df["lead_ok"] = (df["lead_time_days"] <= req_days).where(req_days.notna(), True)

    base_price_score = 1 - ((df["_per_unit_line_total"] - df["_per_unit_line_total"].min()) /
                           (df["_per_unit_line_total"].max() - df["_per_unit_line_total"].min())).fillna(0.5)

    df["price_score"] = np.where(
        df["_has_valid_price"],
        base_price_score,
        0.0
    )

    df["lead_score"] = 1 - ((df["lead_time_days"] - df["lead_time_days"].min()) /
                           (df["lead_time_days"].max() - df["lead_time_days"].min())).fillna(0.5)

    vendor_rating = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["vendor_rating"]), errors="coerce").fillna(0.5)
    oem_rating = pd.to_numeric(_series_or_nan(df, COLUMN_MAP["oem_rating"]), errors="coerce").fillna(0.5)

    df["total_score"] = (
        0.60 * df["price_score"] +
        0.20 * df["lead_score"] +
        0.10 * vendor_rating +
        0.10 * oem_rating
    )

    return df

# ---------------------------------------------------------------------------
# Allocation (modified to include vendor_email_id in winners) --------------
# ---------------------------------------------------------------------------
def allocate_vendors(scored):
    key = ["RFQ_ID_norm", COLUMN_MAP["sku"]]
    winners_rows = []
    line_summ_rows = []
    exception_rows = []

    price_exceptions = scored[
        scored["_is_zero_price"] |
        scored["_is_missing_price"] |
        (~scored["_has_valid_price"])
    ].copy()

    if not price_exceptions.empty:
        price_exceptions["Exception Reason"] = np.where(
            price_exceptions["_is_missing_price"],
            "Missing price data (both unit cost and total cost)",
            np.where(
                price_exceptions["_is_zero_price"],
                "Zero price input",
                "Invalid price data"
            )
        )
        exception_rows.append(price_exceptions)

    for (rfq_norm, sku), grp in scored.groupby(key, sort=False):
        grp_base = grp[
            ~grp.index.isin(price_exceptions.index) &
            grp["_has_valid_price"]
        ].copy()

        if grp_base.empty:
            if grp["_is_missing_price"].all():
                reason = "All vendors missing price data"
            elif grp["_is_zero_price"].all():
                reason = "All vendors have zero prices"
            else:
                reason = "No vendors with valid price data"

            exception_row = grp.copy()
            exception_row["Exception Reason"] = reason
            exception_rows.append(exception_row)
            continue

        def _capacity(row):
            cap = pd.to_numeric(row.get(COLUMN_MAP["qty_capacity"]), errors="coerce")
            vend = pd.to_numeric(row.get(COLUMN_MAP["qty"]), errors="coerce")
            return max(cap if pd.notna(cap) else 0, vend if pd.notna(vend) else 0)

        def _per_unit(row):
            pu = pd.to_numeric(row.get("_per_unit_line_total"), errors="coerce")
            if pd.notna(pu) and pu > 0: return pu
            return pd.to_numeric(row.get(COLUMN_MAP["unit_price"]), errors="coerce")

        qreq_series = pd.to_numeric(grp_base[COLUMN_MAP["qty_required"]], errors="coerce")
        if qreq_series.dropna().empty:
            qalt_series = pd.to_numeric(grp_base[COLUMN_MAP["qty"]], errors="coerce")
            qty_required = qalt_series.mean() if not qalt_series.dropna().empty else 100
        else:
            qty_required = qreq_series.mean()

        remaining = float(qty_required) if pd.notna(qty_required) else 100.0

        eligible = grp_base[
            (grp_base["_has_valid_price"]) &
            (grp_base["line_total"] > 0) &
            (grp_base["total_score"] > 0)
        ].copy()

        eligible = eligible.sort_values(["_per_unit_line_total", "total_score"], ascending=[True, False])

        allocated_vendors = []
        total_allocated = 0
        vendors_used = 0

        if not eligible.empty:
            for _, r in eligible.iterrows():
                if remaining <= 0:
                    break
                cap = _capacity(r)
                if cap <= 0: continue
                take = min(float(remaining), float(cap))
                if take > 0:
                    pu = _per_unit(r)
                    winners_rows.append({
                        COLUMN_MAP["rfq_id"]: rfq_norm,
                        COLUMN_MAP["sku"]: sku,
                        COLUMN_MAP["vendor_name"]: r.get(COLUMN_MAP["vendor_name"]),
                        COLUMN_MAP["vendor_id"]: r.get(COLUMN_MAP["vendor_id"]),
                        "vendor_email_id": r.get("vendor_email_id", r.get("email_id", pd.NA)),
                        "Qty Required": float(qty_required),
                        "Quantity": float(take),
                        "Unit Cost": pd.to_numeric(r.get(COLUMN_MAP["unit_price"]), errors="coerce"),
                        "Total Value": float(pu) * float(take) if pd.notna(pu) else np.nan,
                        "Description": r.get(COLUMN_MAP["description"]),
                        "Lead Time": r.get(COLUMN_MAP["lead_time_text"]),
                        "total_score": float(r.get("total_score", 0)),
                        "Price Status": "Valid",
                        "Allocation Order": vendors_used + 1,
                        "timestamp": datetime.utcnow().isoformat(timespec="seconds") + "Z",
                    })
                    allocated_vendors.append(f"{r.get(COLUMN_MAP['vendor_name'])} ({take} units)")
                    total_allocated += take
                    remaining -= float(take)
                    vendors_used += 1

            allocation_status = "Full" if remaining <= 0 else "Partial"
            completion_status = "Yes" if remaining <= 0 else "No"

            line_summ_rows.append({
                COLUMN_MAP["rfq_id"]: rfq_norm,
                COLUMN_MAP["sku"]: sku,
                "Qty Required": float(qty_required),
                "Quantity Allocated": float(total_allocated),
                "Winners": ", ".join(allocated_vendors),
                "Vendors Used": vendors_used,
                "Complete": completion_status,
                "Remaining Qty": float(remaining) if remaining > 0 else 0,
                "Allocation Status": allocation_status,
                "Fulfillment Rate": f"{(total_allocated / qty_required * 100):.1f}%" if qty_required > 0 else "0%"
            })

            if remaining > 0:
                shortfall_row = grp_base.copy()
                shortfall_row["Exception Reason"] = f"Capacity shortfall: {remaining:.0f} units unmet after allocating to {vendors_used} vendors"
                exception_rows.append(shortfall_row.iloc[[0]])
        else:
            exception_row = grp_base.copy()
            if grp_base["_has_valid_price"].sum() == 0:
                exception_row["Exception Reason"] = "No vendors with valid price data"
            elif (grp_base["line_total"] <= 0).all():
                exception_row["Exception Reason"] = "All vendors have zero or negative prices"
            else:
                exception_row["Exception Reason"] = "No eligible vendors (price/score issues)"
            exception_rows.append(exception_row.iloc[[0]])

    winners = pd.DataFrame(winners_rows)
    line_summary = pd.DataFrame(line_summ_rows)

    if not line_summary.empty:
        rfq_summary = line_summary.groupby(COLUMN_MAP["rfq_id"]).agg({
            COLUMN_MAP["sku"]: "count",
            "Qty Required": "sum",
            "Quantity Allocated": "sum",
            "Vendors Used": "sum"
        }).reset_index()
        rfq_summary.columns = [COLUMN_MAP["rfq_id"], "Line Items", "Total Qty Required", "Total Qty Allocated", "Total Vendors Used"]

        completion_status = line_summary.groupby(COLUMN_MAP["rfq_id"])["Complete"].apply(
            lambda x: "Yes" if (x == "Yes").all() else "No"
        ).reset_index()
        completion_status.columns = [COLUMN_MAP["rfq_id"], "Fully Allocated"]
        rfq_summary = rfq_summary.merge(completion_status, on=COLUMN_MAP["rfq_id"])
        rfq_summary["Fulfillment Rate"] = (rfq_summary["Total Qty Allocated"] / rfq_summary["Total Qty Required"] * 100).round(1)
    else:
        rfq_summary = pd.DataFrame(columns=[
            COLUMN_MAP["rfq_id"], "Line Items", "Total Qty Required",
            "Total Qty Allocated", "Total Vendors Used", "Fully Allocated", "Fulfillment Rate"
        ])

    exceptions = pd.concat(exception_rows, ignore_index=True) if exception_rows else pd.DataFrame()

    return winners, line_summary, rfq_summary, exceptions

# ---------------------------------------------------------------------------
# Excel writers (unchanged)
# ---------------------------------------------------------------------------
def write_winners_excel(winners, winners_out):
    if winners is None or winners.empty:
        print("No winners to write")
        return
    safe_path = _safe_path(winners_out, overwrite=True)
    winners.to_excel(safe_path, index=False)
    print(f"✓ Winners written: {len(winners)} vendors allocated to {safe_path}")

def write_decision_log_excel(decision_log, decision_log_out):
    if decision_log is None or decision_log.empty:
        print("No decision log to write")
        return
    safe_path = _safe_path(decision_log_out, overwrite=True)
    decision_log.to_excel(safe_path, index=False)
    print(f"✓ Decision log written: {len(decision_log)} vendors scored to {safe_path}")

def write_line_summary_excel(line_summary, line_summary_out):
    if line_summary is None or line_summary.empty:
        print("No line summary to write")
        return
    safe_path = _safe_path(line_summary_out, overwrite=True)
    line_summary.to_excel(safe_path, index=False)
    print(f"✓ Line summary written: {len(line_summary)} lines to {safe_path}")

def write_rfq_summary_excel(rfq_summary, rfq_summary_out):
    if rfq_summary is None or rfq_summary.empty:
        print("No RFQ summary to write")
        return
    safe_path = _safe_path(rfq_summary_out, overwrite=True)
    rfq_summary.to_excel(safe_path, index=False)
    print(f"✓ RFQ summary written: {len(rfq_summary)} RFQs to {safe_path}")

def write_exceptions_excel(exceptions, exceptions_out):
    if exceptions is None or exceptions.empty:
        print("No exceptions to write")
        return
    safe_path = _safe_path(exceptions_out, overwrite=True)
    exceptions.to_excel(safe_path, index=False)
    print(f"✓ Exceptions written: {len(exceptions)} exceptions to {safe_path}")

# ---------------------------------------------------------------------------
# Main function (rewritten to merge email mapping early)
# ---------------------------------------------------------------------------
def run_selection(
    quotations_path,
    winners_out=BASE_DIR / "log_folder\\vendor_winners.xlsx",
    decision_log_out=BASE_DIR / "log_folder\\decision_log.xlsx",
    exceptions_out=BASE_DIR / "log_folder\\exceptions.xlsx",
    line_summary_out=BASE_DIR / "log_folder\\line_summary.xlsx",
    rfq_summary_out=BASE_DIR / "log_folder\\rfq_summary.xlsx",
    vendor_oem_map_path=None,
    oem_ratings_path=None,
    requirements_folder=None,
    quotation_summary_path=BASE_DIR / "log_folder\\quotation_summary.xlsx",
    attachments_log_path=BASE_DIR / "log_folder\\attachments_log.csv"
):
    print("Starting vendor selection process...")
    
    # Load quotations
    df_q = _read_table(quotations_path)
    print(f"✓ Loaded quotations: {len(df_q)} rows")

    # Load requirements
    req = load_requirements(requirements_folder)
    print(f"✓ Loaded requirements: {len(req)} items")

    # Merge requirements
    df, audit_df = merge_requirements_into_quotes(df_q, req)
    # Merge OEM/rating info if provided
    df = merge_oem_ratings(df, vendor_oem_map_path, oem_ratings_path)

    # --- NEW: Load email mapping and merge into df early -------------------
    email_map = load_email_mapping(quotation_summary_path=quotation_summary_path, attachments_log_path=attachments_log_path)
    if not email_map.empty:
        # Ensure normalized keys present on df
        df["RFQ_ID_norm"] = df.get("RFQ_ID_norm", df.get(COLUMN_MAP["rfq_id"], pd.Series(np.nan, index=df.index))).map(_norm_rfq_id)
        df["Vendor_norm"] = df.get("_vendor_key", df.get(COLUMN_MAP["vendor_name"], pd.Series(np.nan, index=df.index))).map(_norm_text)
        if COLUMN_MAP["sku"] in df.columns:
            df["SKU_norm"] = df[COLUMN_MAP["sku"]].astype(str).str.strip()
        else:
            df["SKU_norm"] = pd.NA

        merge_on = ["RFQ_ID_norm", "SKU_norm", "Vendor_norm"]
        merge_on = [c for c in merge_on if c in email_map.columns]

        if merge_on:
            df = df.merge(email_map, on=merge_on, how="left", suffixes=("", "_email"))
            if "email_id" in df.columns:
                df["vendor_email_id"] = df["email_id"]
            elif "email_id_email" in df.columns:
                df["vendor_email_id"] = df["email_id_email"]
            else:
                df["vendor_email_id"] = pd.NA
        else:
            # fallback: merge on Vendor_norm only if possible (looser)
            if "Vendor_norm" in email_map.columns:
                df = df.merge(email_map[["Vendor_norm","email_id"]].drop_duplicates(), on="Vendor_norm", how="left")
                df["vendor_email_id"] = df.get("email_id", df.get("email_id_email", pd.NA))
            else:
                df["vendor_email_id"] = pd.NA
    else:
        df["vendor_email_id"] = pd.NA

    # Score vendors
    scored = score_vendors(df)
    print(f"✓ Scored vendors: {len(scored)} vendors")

    # Allocate winners
    winners, line_summary, rfq_summary, exceptions = allocate_vendors(scored)

    # Write outputs
    write_winners_excel(winners, winners_out)
    write_decision_log_excel(scored, decision_log_out)
    write_line_summary_excel(line_summary, line_summary_out)
    write_rfq_summary_excel(rfq_summary, rfq_summary_out)
    write_exceptions_excel(exceptions, exceptions_out)

    print("\n" + "="*50)
    print("FINAL SUMMARY")
    print("="*50)
    print(f"Total Winners: {len(winners)}")
    print(f"Total RFQs Processed: {len(rfq_summary)}")
    print(f"Total Line Items: {len(line_summary)}")
    print(f"Total Exceptions: {len(exceptions)}")
    if not rfq_summary.empty:
        total_required = rfq_summary["Total Qty Required"].sum()
        total_allocated = rfq_summary["Total Qty Allocated"].sum()
        allocation_rate = (total_allocated / total_required * 100) if total_required > 0 else 0
        print(f"Allocation Rate: {allocation_rate:.1f}% ({total_allocated:.0f} of {total_required:.0f})")
    if not scored.empty:
        valid_prices = scored["_has_valid_price"].sum()
        missing_prices = scored["_is_missing_price"].sum()
        zero_prices = scored["_is_zero_price"].sum()
        print(f"Vendors with valid prices: {valid_prices}/{len(scored)}")
        print(f"Vendors with missing prices: {missing_prices}/{len(scored)}")
        print(f"Vendors with zero prices: {zero_prices}/{len(scored)}")
    print("="*50)
    return

# ---------------------------------------------------------------------------
# RFQ normalization test (optional)
# ---------------------------------------------------------------------------
def test_rfq_normalization():
    test_ids = [
        "19C88E47", "19c88e47", "19c88e477", "7ceba2cf", "9d6d9e17",
        "9d6d9e179e17", "c2dbca7", "c2dc bca7", "c2dcbca7", "c8011931", "c801193131"
    ]
    print("Testing RFQ ID Normalization:")
    for test_id in test_ids:
        print(f"'{test_id}' -> '{_norm_rfq_id(test_id)}'")

# ---------------------------------------------------------------------------
# CLI entry
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    test_rfq_normalization()
    BASE_DIR = Path(__file__).resolve().parent
    
    run_selection(
        quotations_path=BASE_DIR / "log_folder\\quotation_summary.xlsx",
        winners_out=BASE_DIR / "log_folder\\vendor_winners.xlsx",
        decision_log_out=BASE_DIR / "log_folder\\decision_log.xlsx",
        exceptions_out=BASE_DIR / "log_folder\\exceptions.xlsx",
        line_summary_out=BASE_DIR / "log_folder\\line_summary.xlsx",
        rfq_summary_out=BASE_DIR / "log_folder\\rfq_summary.xlsx",
        vendor_oem_map_path=BASE_DIR / "upload_folder\\Vendorid-OEM.csv",
        oem_ratings_path=BASE_DIR / "upload_folder\\OEM_Ratings.xlsx",
        requirements_folder=BASE_DIR / "rfq_folder",
        quotation_summary_path=BASE_DIR / "log_folder\\quotation_summary.xlsx",
        attachments_log_path=BASE_DIR / "log_folder\\attachments_log.csv"
    )
