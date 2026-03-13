# po_generator.py
from __future__ import annotations
import os
import uuid
import smtplib
from email import encoders
from email.mime.base import MIMEBase
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional
import re
import warnings
warnings.filterwarnings("ignore")

from matplotlib import table
from reportlab.platypus import Table, TableStyle
from reportlab.lib import colors


import pandas as pd
from dotenv import load_dotenv

# PDF generation
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

# Load env (EMAIL_USER, EMAIL_PASS, etc.)
BASE_DIR = Path(__file__).resolve().parent
LOCAL_QUOTATION_FOLDER = BASE_DIR  / "attachments" / "quotation" #os.path.join("attachments", "quotation")
ENV_PATH = BASE_DIR / "project.env"
load_dotenv(ENV_PATH)

EMAIL_USER = os.getenv("EMAIL_USER")
EMAIL_PASS = os.getenv("EMAIL_PASS")
SMTP_SERVER = os.getenv("SMTP_SERVER", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", 587))

HOLD_HOURS = 48  # set to 48 if you want a 48-hour buffer

# === File paths (your simplified paths) ===
VENDORS_FILE = BASE_DIR / "log_folder\\vendor_winners.xlsx"
PRIORITY_VENDORS_EXCEL = BASE_DIR / "upload_folder\\priority_vendor.xlsx"
PO_LOG_XLSX = BASE_DIR / "log_folder\\po_log.xlsx"
PO_PDF_DIR = BASE_DIR / "po_pdfs"
PO_PDF_DIR_PROCESSED = BASE_DIR / "po_pdfs" / "po_pdfs_processed"
COMPLETE_OEM_ITEM_DESCRIPTION = BASE_DIR / "upload_folder"

# === Columns to pick from vendor_winners (all optional; we only keep what exists) ===
BASE_PICK = [
    "RFQ ID", "SKU", "Vendor Name", "Vendor ID",
    "Quantity", "Unit Cost", "Total Value", "timestamp",
]
EXTRA_PICK = [
    # If you already added these to vendor_winners, they’ll be used directly
    "Description", "Lead Time", "vendor_email_id"
]
PICK_COLS = BASE_PICK + EXTRA_PICK

# Output columns for po_log.xlsx
PO_LOG_COLS = BASE_PICK + [
    "PO ID", "vendor_email_id", "Lead Time", "action", "po_pdf_path",
    "po_mailed", "po_mailed_timestamp", "mail_from", "Description"
]

os.makedirs(PO_PDF_DIR, exist_ok=True)
os.makedirs(PO_PDF_DIR_PROCESSED, exist_ok=True)
# ---------------------------
# Helpers
# ---------------------------

def format_oem_name(name: str) -> str:
    if not name:
        return ""

    # Convert to string and strip
    name = str(name).strip()

    # Replace underscores and hyphens with space
    name = re.sub(r"[_\-]+", " ", name)

    # Collapse multiple spaces into one
    name = re.sub(r"\s+", " ", name)

    # Convert to Title Case
    name = name.title()

    return name


def read_vendor_winners(path: str = VENDORS_FILE) -> pd.DataFrame:
    if not os.path.exists(path):
        return pd.DataFrame(columns=PICK_COLS)
    df = pd.read_excel(path)
    # normalize 'timestamp' if your file saved it as 'Timestamp'
    if "timestamp" not in df.columns and "Timestamp" in df.columns:
        df = df.rename(columns={"Timestamp": "timestamp"})
    # keep only known columns (don’t fail if file has extras)
    keep = [c for c in PICK_COLS if c in df.columns]
    return df[keep].copy()

def read_po_log(path_xlsx: str = PO_LOG_XLSX) -> pd.DataFrame:
    if os.path.exists(path_xlsx):
        return pd.read_excel(path_xlsx)
    return pd.DataFrame(columns=PO_LOG_COLS)

def save_po_log(df: pd.DataFrame, path_xlsx: str = PO_LOG_XLSX):
    for c in PO_LOG_COLS:
        if c not in df.columns:
            df[c] = pd.NA
    df[PO_LOG_COLS].to_excel(path_xlsx, index=False)

def generate_po_id(prefix: str = "PO") -> str:
    ts = datetime.utcnow().strftime("%Y%m%d")
    short = uuid.uuid4().hex[:8].upper()
    return f"{prefix}{ts}-{short}"

def load_priority_vendors(path: str = PRIORITY_VENDORS_EXCEL) -> set:
    if not os.path.exists(path):
        return set()
    try:
        df = pd.read_excel(path, header=None, names=["vendor"])
        vendors = (
            df["vendor"]
            .dropna()
            .astype(str)
            .str.strip()      # ✅ vectorized
            .str.lower()      # ✅ vectorized
            .tolist()
        )
        return set(vendors)
    except Exception as e:
        print(f"[WARN] priority_vendors load failed: {e}")
        return set()


def _fmt_scalar(v):
    """Clean any Series/NaN into a tidy string for PDF."""
    if isinstance(v, pd.Series):
        v = v.iloc[0] if not v.empty else ""
    if pd.isna(v):
        return ""
    return str(v)

def Send_po_pfd_to_vendors(path,record: pd.Series):
    try:
        print("Seding PO")
        vendor_name_for_email_raw = record.get("Vendor Name", "")
        vendor_name_for_email = _fmt_scalar(vendor_name_for_email_raw)
        RFQ_id = _fmt_scalar(record.get("RFQ ID", ""))
        print("Sending PO EMAIL's to Vendors")

        po_path = Path(path)
        if not po_path.exists():
            print(f"[WARN] PO file does not exist: {po_path}")
            return False

        # -------------------------------------------------
        # Load Vendor mapping
        # -------------------------------------------------
        COMPLETE_OEM_ITEM_DESCRIPTION.mkdir(parents=True, exist_ok=True)
        vendor_map_path = COMPLETE_OEM_ITEM_DESCRIPTION / "Complete_OEM_Item_Description.xlsx"

        if not vendor_map_path.exists():
            print(f"[WARN] Vendor mapping file missing: {vendor_map_path}")
            return False

        vendor_df = pd.read_excel(vendor_map_path)
        vendor_df.columns = [c.strip() for c in vendor_df.columns]

        if not {"OEM", "Email"}.issubset(vendor_df.columns):
            print("[WARN] Vendor mapping must contain 'OEM' and 'Email'")
            return False

        # -------------------------------------------------
        # Match vendor email(s)
        # -------------------------------------------------
        vendor_df["_norm_oem"] = vendor_df["OEM"].apply(format_oem_name)
        target_vendor = format_oem_name(vendor_name_for_email)
        emails = (
            vendor_df[
                vendor_df["OEM"].astype(str).str.strip().str.lower()
                == target_vendor
                ]["Email"].dropna().unique().tolist()
        )

        if not emails:
            print(f"[WARN] No email found for vendor: {target_vendor}")
            return False

        # -------------------------------------------------
        # Send PO Email
        # -------------------------------------------------
        subject = f"Purchase Order – {target_vendor}"

        body = (
            f"Dear {target_vendor},\n\n"
            f"Please find attached the Purchase Order for RFQ ID {RFQ_id}.\n\n"
            "Kindly acknowledge receipt and confirm the delivery timeline.\n\n"
            "Regards,\n"
            "Procurement Team"
        )

        sent_any = False
        for email in emails:
            sent = send_mail_with_attachment(
                mail_from=EMAIL_USER,
                mail_to=email,
                subject=subject,
                body=body,
                attachment_path=str(po_path)
            )
            if sent:
                sent_any = True
                print(f"PO email sent to {email}")

        if not sent_any:
            print("[ERROR] PO email not sent to any recipient")
            return False

        # -------------------------------------------------
        # Move PDF to processed folder (date-wise)
        # -------------------------------------------------
        today_str = datetime.utcnow().strftime("%Y-%m-%d")
        processed_dir = PO_PDF_DIR_PROCESSED / today_str
        processed_dir.mkdir(parents=True, exist_ok=True)

        target_path = processed_dir / po_path.name

        try:
            po_path.replace(target_path)  # atomic move if possible
            print(f"Moved PO PDF to: {target_path}")
        except Exception as move_err:
            print(f"[WARN] Failed to move PO PDF: {move_err}")
        print("po Send")
        return True

    except Exception as e:
        print(f"[ERROR] Send_po_pfd_to_vendors failed: {e}")
        return False


def create_po_pdf(po_df: pd.DataFrame, out_dir: str = PO_PDF_DIR):
    
    po_id = po_df["PO ID"].iloc[0]
    rfq_id = po_df["RFQ ID"].iloc[0]
    vendor = po_df["Vendor Name"].iloc[0]
    filename = f"{po_id}.pdf"
    path = os.path.join(out_dir,rfq_id)
    os.makedirs(path, exist_ok=True)
    path = os.path.join(path, filename)
    

    c = canvas.Canvas(path, pagesize=A4)
    width, height = A4
    margin = 50
    y = height - margin
    y -= 20

    line = f"Vendor: {vendor}"
    c.setFont("Helvetica-Bold", 10)
    c.drawString(margin, y, line)
    y -= 12

    line = f"PO ID: {po_id} for RFQ ID: {rfq_id}"
    c.setFont("Helvetica-Bold", 10)
    c.drawString(margin, y, line)
    y -= 12

    c.setFont("Helvetica", 9)
    c.drawString(margin, y, f"Generated on: {datetime.utcnow().strftime('%Y-%m-%d %H:%M:%S')} UTC")
    y -= 25

    c.setFont("Helvetica-Bold", 10)
    c.drawString(margin, y, "Placing order for the following items")
    y -= 15
    
    # Table header
    table_data = [
        ["SKU", "Description", "Quantity", "Unit Cost", "Total Value (INR)"]
    ]

    # Table rows
    for _, item in po_df.iterrows():
        total_value = round(float(item["Total Value"]), 3)
        table_data.append([
            str(item["SKU"]),
            str(item["Description"]),
            str(item["Quantity"]),
            f"{item['Unit Cost']}",
            f"{total_value}"

        ])

    # Grand total (ADD BEFORE creating table)
    grand_total = po_df["Total Value"].sum()
    grand_total_fmt = f"{grand_total:.3f}"
    table_data.append([
        "", "", "", "Grand Total (INR)", f"{grand_total_fmt}"
    ])

    # Create table
    table = Table(
        table_data,
        colWidths=[70, 180, 60, 80, 80]
    )

    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 9),

        ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),

        ("FONTNAME", (0, 1), (-1, -2), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), 8),

        # Grand total styling
        ("FONTNAME", (-2, -1), (-1, -1), "Helvetica-Bold"),
        ("BACKGROUND", (-2, -1), (-1, -1), colors.whitesmoke),

        ("ALIGN", (2, 1), (-1, -1), "RIGHT"),
    ]))

    table_width, table_height = table.wrap(0, 0)
    table.drawOn(c, margin, y - table_height)
    y -= table_height + 20

    y -= 10
    c.setFont("Helvetica-Oblique", 9)
    c.drawString(margin, y, "This is an auto-generated PO. Please contact procurement for queries.")
    c.showPage()
    c.save()
    print("created PO")
    return path

def send_mail_with_attachment(
    mail_from: str,
    mail_to: str,
    subject: str,
    body: str,
    attachment_path: Optional[str] = None,
    smtp_server: str = SMTP_SERVER,
    smtp_port: int = SMTP_PORT,
    username: Optional[str] = EMAIL_USER,
    password: Optional[str] = EMAIL_PASS,
) -> bool:
    if not username or not password:
        print("❌ SMTP credentials not set; cannot send mail.")
        return False

    msg = MIMEMultipart()
    msg["From"] = mail_from or username
    msg["To"] = mail_to
    msg["Subject"] = subject
    msg.attach(MIMEText(body, "plain"))

    if attachment_path and os.path.exists(attachment_path):
        with open(attachment_path, "rb") as f:
            part = MIMEBase("application", "octet-stream")
            part.set_payload(f.read())
        encoders.encode_base64(part)
        part.add_header("Content-Disposition", f'attachment; filename="{os.path.basename(attachment_path)}"')
        msg.attach(part)

    try:
        
        server = smtplib.SMTP(smtp_server, smtp_port)
        server.ehlo()
        if smtp_port == 587:
            
            server.starttls()
            server.ehlo()
        server.login(username, password)
        server.sendmail(mail_from or username, [mail_to], msg.as_string())
        server.quit()
        return True
    except Exception as e:
        print(f"❌ Failed to send mail to {mail_to}: {e}")
        return False

# ---------------------------
# Main process
# ---------------------------
def create_and_dispatch_pos(
    vendors_path: str = VENDORS_FILE,
    priority_vendors_path: str = PRIORITY_VENDORS_EXCEL,
    po_log_xlsx: str = PO_LOG_XLSX,
):
    # Read winners and existing po_log
    df_winners = read_vendor_winners(vendors_path)
    if df_winners.empty:
        print("No vendor winners found; skipping PO generation.")
        return
    
    po_log = read_po_log(po_log_xlsx)

    def _item_key(r):
        sku = r.get("SKU")
        if pd.notna(sku) and str(sku).strip():
            return str(sku).strip()
        return str(r.get("Description", "")).strip().lower()

    # Helper to build key for uniqueness
    def _key_row(r):
        return f"{r.get('RFQ ID')}||{_item_key(r)}||{r.get('Vendor ID', r.get('Vendor Name'))}"
        #return f"{str(r.get('RFQ ID',''))}||{str(r.get('SKU',''))}||{str(r.get('Vendor ID', r.get('Vendor Name','')))}"

    # Existing keys present in po_log
    existing_keys = set()
    if not po_log.empty:
        existing_keys = set(po_log.apply(lambda r: _key_row(r), axis=1).tolist())

    # Mark keys on winners
    df_winners["_key"] = df_winners.apply(lambda r: _key_row(r), axis=1)

    # 1) New winners (not present in po_log) --> need new po_log rows
    new_winner_rows = df_winners[~df_winners["_key"].isin(existing_keys)].copy()

    # 2) Existing po_log rows that are Approved but missing PDF (we should create PDF for them)
    approved_pending_rows = pd.DataFrame()
    if not po_log.empty:
        def _norm_action(x):
            if pd.isna(x): return ""
            return str(x).strip().lower()
        mask_action_approved = po_log["action"].apply(_norm_action) == "approved"

        def _pdf_missing(x):
            if pd.isna(x): return True
            if isinstance(x, str) and x.strip() == "": return True
            try:
                return not os.path.exists(str(x))
            except Exception:
                return True
        mask_pdf_missing = po_log["po_pdf_path"].apply(_pdf_missing) if "po_pdf_path" in po_log.columns else pd.Series([True]*len(po_log))
        approved_pending_rows = po_log[mask_action_approved & mask_pdf_missing].copy()

    # Load priority vendors
    priority_vendors = load_priority_vendors(priority_vendors_path)

    # Build new po rows for the new winners, using fields only from vendor_winners
    out_rows = []
    
    group_cols = ["Vendor Name", "Vendor ID", "RFQ ID"]

    for (vendor_name, vendor_id, rfq_id), group in new_winner_rows.groupby(group_cols):
        po_id = generate_po_id()

        for _, r in group.iterrows():
            row = {}
            for c in PICK_COLS:
                row[c] = r.get(c, pd.NA)

            row["PO ID"] = po_id   # 🔑 SAME PO ID
            row["action"] = "Auto Approved" if vendor_name.lower() in priority_vendors else pd.NA
            row["po_pdf_path"] = pd.NA
            row["po_mailed"] = False
            row["mail_from"] = EMAIL_USER

            out_rows.append(row)


    new_po_df = pd.DataFrame(out_rows) if out_rows else pd.DataFrame(columns=PO_LOG_COLS)

    # For approved_pending_rows: refresh missing descriptive fields FROM vendor_winners (not quotation_summary)
    refreshed_approved_rows = []
    if not approved_pending_rows.empty and not df_winners.empty:
        
        for _, r in approved_pending_rows.iterrows():
            row = r.to_dict()
            # find a matching winner row to pull details from
            mask = (
                (df_winners.get("RFQ ID") == r.get("RFQ ID")) &
                (df_winners.get("SKU") == r.get("SKU")) &
                (df_winners.get("Vendor Name") == r.get("Vendor Name"))
            )
            matched = df_winners[mask]
            if not matched.empty:
                m = matched.iloc[0]
                for col in ["vendor_email_id", "Lead Time", "Description", "Dispatch Mode", "Warranty", "Shipping Cost", "Total Cost with Tax"]:
                    if col in df_winners.columns and (col not in row or pd.isna(row.get(col))):
                        row[col] = m.get(col, row.get(col, pd.NA))
            refreshed_approved_rows.append(row)

    approved_pending_df = pd.DataFrame(refreshed_approved_rows) if refreshed_approved_rows else pd.DataFrame(columns=PO_LOG_COLS)

    # Combine existing po_log, new_po_df and approved_pending_df
    po_log_updated = po_log.copy() if not po_log.empty else pd.DataFrame(columns=PO_LOG_COLS)

    if not new_po_df.empty:
        for c in PO_LOG_COLS:
            if c not in new_po_df.columns:
                new_po_df[c] = pd.NA
        po_log_updated = pd.concat([po_log_updated, new_po_df[PO_LOG_COLS]], ignore_index=True, sort=False).fillna(pd.NA)

    if not approved_pending_df.empty:
        for _, r in approved_pending_df.iterrows():
            po_id = r.get("PO ID")
            matched_idx = None
            if po_id and po_id in po_log_updated.get("PO ID", pd.Series([], dtype=object)).values:
                matched_idx = po_log_updated.index[po_log_updated["PO ID"] == po_id].tolist()
            else:
                cond = (
                    (po_log_updated.get("RFQ ID") == r.get("RFQ ID")) &
                    (po_log_updated.get("SKU") == r.get("SKU")) &
                    (po_log_updated.get("Vendor Name") == r.get("Vendor Name"))
                )
                matched_idx = po_log_updated.index[cond].tolist()

            if matched_idx:
                idx = matched_idx[0]
                for col in ["vendor_email_id", "Lead Time", "Description", "Dispatch Mode", "Warranty", "Shipping Cost", "Total Cost with Tax"]:
                    val = r.get(col)
                    if col in PO_LOG_COLS and pd.notna(val):
                        po_log_updated.at[idx, col] = val
                po_log_updated.at[idx, "action"] = "Approved"
            else:
                temp = {c: r.get(c, pd.NA) for c in PO_LOG_COLS}
                po_log_updated = pd.concat([po_log_updated, pd.DataFrame([temp])], ignore_index=True, sort=False)

    # --- Create PDFs for rows that are Auto Approved or Approved and missing PDF ---
    for po_id, po_items in po_log_updated.groupby("PO ID"):
        try:
            
            action_norm = str(po_items["action"].iloc[0]).lower()
            pdf_path_existing = po_items["po_pdf_path"].iloc[0]

            if action_norm in {"auto approved", "approved"} and (
                pd.isna(pdf_path_existing) or not os.path.exists(str(pdf_path_existing))
            ):
                pdf_path = create_po_pdf(po_items)
                po_log_updated.loc[
                    po_log_updated["PO ID"] == po_id, "po_pdf_path"
                ] = pdf_path

                print(f"Created PO PDF for {po_id} -> {pdf_path}")
        except Exception as e:
            print(f"Error while creating PDF for PO ID={po_id}: {e}")


    # --- Email dispatch (no delay; send when action ready & we have email & pdf) ---
    now = datetime.utcnow()
    for po_id, po_items in po_log_updated.groupby("PO ID"):
        try:
            r = po_items.iloc[0]  # representative row
            
            mailed = bool(r.get("po_mailed", False))
            po_pdf = r.get("po_pdf_path", pd.NA)
            action = str(r.get("action", "")).strip()
            email_to = r.get("vendor_email_id")
            ts_raw = r.get("timestamp")

            if mailed:
                continue
            if action not in {"Auto Approved", "Approved"}:
                continue
            if not email_to or pd.isna(email_to):
                print(f"Skipping send for {r.get('PO ID')}: no recipient email_id.")
                continue
            if pd.isna(po_pdf) or not os.path.exists(po_pdf):
                print(f"Skipping send for {r.get('PO ID')}: missing PDF {po_pdf}.")
                continue
            
            """  # optional: require timestamp present and not in the future
            if pd.notna(ts_raw):
                ts = pd.to_datetime(ts_raw)
                if getattr(ts, "tzinfo", None) is not None:
                    ts = ts.tz_convert("UTC").tz_localize(None)
                if now < (ts + timedelta(hours=HOLD_HOURS)):
                    continue """


            subject = f"Purchase Order {r.get('PO ID')}"
            body = (
            f"Dear {r.get('Vendor Name')},\n\n"
            f"Please find attached the Purchase Order for RFQ ID {r.get('PO ID')}.\n\n"
            "Kindly acknowledge receipt and confirm the delivery timeline.\n\n"
            "Regards,\n"
            "Procurement Team"
                )
            
            """ body = (
                f"Dear Vendor,\n\nPlease find attached Purchase Order {r.get('PO ID')} "
                f"for RFQ {r.get('RFQ ID')}.\n\nRegards,\nProcurement"
            ) """
            sent = send_mail_with_attachment(
                mail_from=EMAIL_USER,
                mail_to=str(email_to),  # <-- use the vendor email now
                #mail_to="projectsinnodatatics@gmail.com",  # (keep for testing if you want)
                subject=subject,
                body=body,
                attachment_path=po_pdf
            )
            if sent:
                
                po_log_updated.loc[
                    po_log_updated["PO ID"] == po_id, "po_mailed"
                ] = True
                po_log_updated.loc[
                        po_log_updated["PO ID"] == po_id, "po_mailed_timestamp"
                    ] = datetime.utcnow().isoformat()

                print(f"Sent PO {r.get('PO ID')} to {email_to}")
            else:
                print(f"Failed to send PO {r.get('PO ID')} to {email_to}")
        except Exception as e:
            print(f"Error processing mailing for PO ID={po_id}: {e}")
   
        """ try:
            #print("T4")
            mailed = bool(r.get("po_mailed", False))
            po_pdf = r.get("po_pdf_path", pd.NA)
            action = str(r.get("action", "")).strip()
            email_to = r.get("vendor_email_id")
            ts_raw = r.get("timestamp")
            email_status =r.get("po_mailed")
            vendor_name_formail = r.get('Vendor Name')
            

            if mailed:
                continue
            if action not in {"Auto Approved", "Approved"}:
                continue
            if not email_to or pd.isna(email_to):
                print(f"Skipping send for {r.get('PO ID')}: no recipient email_id.")
                continue
            if pd.isna(po_pdf) or not os.path.exists(po_pdf):
                print(f"Skipping send for {r.get('PO ID')}: missing PDF {po_pdf}.")
                continue
            
            print("#"*5)
            print(f"action: {action} for {vendor_name_formail} with email ID: {email_to} has email status: {email_status}")
            print("#"*5)
            
            # optional: require timestamp present and not in the future
            if pd.notna(ts_raw):
                ts = pd.to_datetime(ts_raw)
                if getattr(ts, "tzinfo", None) is not None:
                    ts = ts.tz_convert("UTC").tz_localize(None)
                if now < (ts + timedelta(hours=HOLD_HOURS)):
                    continue


            subject = f"Purchase Order {r.get('PO ID')}"
            body = (
            f"Dear {vendor_name_formail},\n\n"
            f"Please find attached the Purchase Order for RFQ ID {r.get('PO ID')}.\n\n"
            "Kindly acknowledge receipt and confirm the delivery timeline.\n\n"
            "Regards,\n"
            "Procurement Team"
                )
            
            body = (
                f"Dear Vendor,\n\nPlease find attached Purchase Order {r.get('PO ID')} "
                f"for RFQ {r.get('RFQ ID')}.\n\nRegards,\nProcurement"
            )
            sent = send_mail_with_attachment(
                mail_from=EMAIL_USER,
                #mail_to=str(email_to),  # <-- use the vendor email now
                mail_to="projectsinnodatatics@gmail.com",  # (keep for testing if you want)
                subject=subject,
                body=body,
                attachment_path=po_pdf
            )
            if sent:
                print("T5")
                po_log_updated.at[idx, "po_mailed"] = True
                po_log_updated.loc[
                    po_log_updated["PO ID"] == po_id, "po_mailed_timestamp"
                ] = datetime.utcnow().isoformat()

                print(f"Sent PO {r.get('PO ID')} to {email_to}")
            else:
                print(f"Failed to send PO {r.get('PO ID')} to {email_to}")
        except Exception as e:
            print(f"Error processing mailing for PO ID={po_id}: {e}") """

    # Final save
    
    save_po_log(po_log_updated, po_log_xlsx)
    print(f"PO log updated and saved to {po_log_xlsx}")

if __name__ == "__main__":
    create_and_dispatch_pos()
