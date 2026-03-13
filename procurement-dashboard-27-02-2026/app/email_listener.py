# email_listener.py
import imaplib
import email
from email import policy
import os
from email.utils import parsedate_to_datetime, parseaddr
from email.header import decode_header, make_header
import re
from datetime import datetime
import csv
from dotenv import load_dotenv
import io
import pandas as pd  # new
from pathlib import Path
from typing import List

load_dotenv("project.env")

IMAP_SERVER = "imap.gmail.com" #os.getenv("IMAP_SERVER")
EMAIL_USER = "procurement@innodatatics.com" #os.getenv("EMAIL_USER")
EMAIL_PASS = "hrnm jxhn wunh kybp" #os.getenv("EMAIL_PASS")
BASE_DIR = Path(__file__).resolve().parent
SAVE_DIR = BASE_DIR  / "attachments"
SAVE_DIR.mkdir(parents=True, exist_ok=True)
UNIFIED_CSV = BASE_DIR  / "unified_quotations.csv"  # metadata CSV (one row per saved attachment)
ATTACHMENTS_LOG = BASE_DIR  / "log_folder" / "attachments_log.csv"  # new log: filename, class, email_id (sender id before sanitization)



def connect_to_inbox():
    """Connect to the IMAP server and login."""
    try:
        print("#"*20)
        print(f"IMAP_SERVER: {IMAP_SERVER}")
        print("#"*20)
        mail = imaplib.IMAP4_SSL(IMAP_SERVER)
        mail.login(EMAIL_USER, EMAIL_PASS)
        print("✅ Connected to mailbox.")
        return mail
    except Exception as e:
        print(f"❌ Failed to connect to mailbox: {e}")
        return None


def rule_based_classify(subject, body):
    """Classify email as quotation, invoice, or general."""
    text = f"{subject} {body}".lower()
    if any(word in text for word in ["invoice", "bill", "payment", "remittance"]):
        return "invoice"
    if any(word in text for word in ["rfq", "quotation", "quote", "tender", "bid", "proposal"]):
        return "quotation"
    if any(word in text for word in ["unsubscribe", "promotion", "offer", "lottery", "win money"]):
        return "spam"
    return "general"


def decode_mime_header(value):
    """Decode MIME-encoded header strings."""
    if not value:
        return None
    return str(make_header(decode_header(value)))


def _ensure_unified_csv_headers():
    """Ensure the unified CSV exists with a header row."""
    headers = [
        "email_id",
        "message_id",
        "sender",
        "subject",
        "timestamp",
        "filename",
        "filepath",
        "attachment_type",
        "classification",
    ]
    if not os.path.exists(UNIFIED_CSV):
        with open(UNIFIED_CSV, mode="w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(headers)


def _append_metadata_row(row: dict):
    """Append one metadata row to UNIFIED_CSV."""
    _ensure_unified_csv_headers()
    with open(UNIFIED_CSV, mode="a", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow([
            row.get("email_id"),
            row.get("message_id"),
            row.get("sender"),
            row.get("subject"),
            row.get("timestamp"),
            row.get("filename"),
            row.get("filepath"),
            row.get("attachment_type"),
            row.get("classification"),
        ])


def _ensure_attachments_log_header():
    """Ensure attachments_log.csv exists with header row (filename, class, email_id)."""
    headers = ["filename", "email_timestamp", "class", "email_id"]
    if not os.path.exists(ATTACHMENTS_LOG):
        with open(ATTACHMENTS_LOG, mode="w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(headers)


def _append_attachments_log(new_filename: str, email_timestamp: str, classification: str, sender_id_for_name_raw: str):
    """
    Append a row to attachments_log.csv.
    Columns: filename, class, email_id
    Note: email_id stores the raw sender id used (before any sanitization done for filenames).
    """
    _ensure_attachments_log_header()
    with open(ATTACHMENTS_LOG, mode="a", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow([new_filename, email_timestamp, classification, sender_id_for_name_raw])


def fetch_and_process_emails(mail, folder="INBOX"):
    """
    Fetch and process emails. Only save attachments classified as 'quotation' or 'invoice'.
    Files will be saved into subfolders:
        attachments/quotation/
        attachments/invoice/

    If an attachment is an Excel file with multiple sheets, each sheet will be saved as a separate file:
        <originalbase>_p1_<sender>_<timestamp>.<ext>
        <originalbase>_p2_<sender>_<timestamp>.<ext>
    Each saved sheet will have a new column 'SheetName' set to that sheet's name.

    Returns a list of saved attachment file paths (in their classification subfolders).
    """
    os.makedirs(SAVE_DIR, exist_ok=True)
    mail.select(folder)
    status, messages = mail.search(None, "UNSEEN")
    if status != "OK":
        print("❌ Failed to search mailbox.")
        return []

    email_ids = messages[0].split()
    attachments_found: List[str] = []

    allowed_exts = {".pdf", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".png", ".jpg", ".jpeg", ".tiff"}

    for eid in email_ids:
        status, msg_data = mail.fetch(eid, "(RFC822)")
        if status != "OK":
            continue

        msg = email.message_from_bytes(msg_data[0][1], policy=policy.default)
        raw_from = msg.get("From", "")
        sender_name, sender_email = parseaddr(raw_from)
        sender_name = decode_mime_header(sender_name)
        sender_canonical = f"{sender_name} <{sender_email}>" if sender_name else sender_email
        subject = decode_mime_header(msg.get("Subject", ""))
        message_id = msg.get("Message-ID", eid.decode())
        email_date = msg.get("Date")

        try:
            received_dt = parsedate_to_datetime(email_date) if email_date else datetime.now()
            if received_dt.tzinfo is not None:
                received_dt = received_dt.astimezone().replace(tzinfo=None)
        except Exception:
            received_dt = datetime.now()

        # get plain-text body (best-effort)
        body = ""
        for part in msg.walk():
            if part.get_content_type() == "text/plain" and not part.get_content_disposition():
                try:
                    body = part.get_payload(decode=True).decode(errors="ignore")
                    break
                except:
                    body = ""

        classification = rule_based_classify(subject, body)

        # only download attachments for 'quotation' and 'invoice'
        if classification not in {"quotation", "invoice"}:
            continue

        for part in msg.iter_attachments():
            filename = part.get_filename()
            if not filename:
                continue

            decoded_name = decode_mime_header(filename)
            ext = os.path.splitext(decoded_name)[1].lower()
            if ext not in allowed_exts:
                # skip unsupported file types
                continue

            # sanitize filename (but first keep the raw sender id used for logging)
            stamp_for_name = datetime.now().strftime("%Y%m%d-%H%M%S")
            sender_id_for_name_raw = sender_email or "unknown"  # raw value before substitution/sanitization
            sender_id_for_name = re.sub(r'[^a-zA-Z0-9_.-]', '_', sender_id_for_name_raw)

            # sanitize original filename (base without extension)
            safe_filename_base = re.sub(r'[^a-zA-Z0-9_.-]', '_', os.path.splitext(decoded_name)[0])

            class_folder = os.path.join(SAVE_DIR, classification)
            os.makedirs(class_folder, exist_ok=True)

            # Special handling for spreadsheets (XLS / XLSX) that can contain multiple sheets
            try:
                raw_bytes = part.get_payload(decode=True)
            except Exception as e:
                print(f"⚠️ Failed to get payload for {decoded_name}: {e}")
                continue

            # If Excel file: read all sheets and write each sheet as a separate file (keep ext)
            if ext in {".xls", ".xlsx"}:
                try:
                    excel_io = io.BytesIO(raw_bytes)
                    # read all sheets as a dict of DataFrames
                    #sheets = pd.read_excel(excel_io, sheet_name=None, engine=None)  # pandas auto-select engine
                    sheets = pd.read_excel(
                                                excel_io,
                                                sheet_name=None,
                                                header=None,        # 🔑 THIS IS THE FIX
                                                engine=None
                                            )

                except Exception as e:
                    print(f"⚠️ Failed to read excel attachment '{decoded_name}': {e}. Saving raw file instead.")
                    # fallback: save raw bytes as single file
                    new_filename = f"{safe_filename_base}_{sender_id_for_name}_{stamp_for_name}{ext}"
                    class_filepath = os.path.join(class_folder, new_filename)
                    try:
                        with open(class_filepath, "wb") as f:
                            f.write(raw_bytes)
                        attachments_found.append(class_filepath)
                        # metadata & log for the raw fallback file
                        email_metadata = {
                            "email_id": eid.decode(),
                            "message_id": message_id,
                            "sender": sender_canonical,
                            "subject": subject,
                            "timestamp": received_dt.isoformat(),
                            "filename": new_filename,
                            "filepath": class_filepath,
                            "attachment_type": ext.lstrip("."),
                            "classification": classification
                        }
                        _append_metadata_row(email_metadata)
                        _append_attachments_log(new_filename, received_dt.isoformat(), classification, sender_id_for_name_raw)
                        print(f"✅ Saved fallback attachment: {class_filepath} (classification: {classification})")
                    except Exception as we:
                        print(f"❌ Failed to save fallback file {class_filepath}: {we}")
                    continue

                # iterate through sheets and save each as its own file
                part_index = 1

                for sheet_name, raw_df in sheets.items():

                    # --- Basic format validation ---
                    if raw_df.shape[0] < 3:
                        raise ValueError(
                            f"Invalid RFQ format in '{decoded_name}' – not enough rows"
                        )

                    # --- 1️⃣ Extract vendor name (row 0) ---
                    # Get first non-empty cell from row 0 (handles merged cells)
                    row0 = raw_df.iloc[0].astype(str).str.strip()
                    first_cell = next((c for c in row0 if c and c.lower() != "nan"), "").lower()


                    print(f"Debug: First cell of sheet '{sheet_name}' in '{decoded_name}' is: '{first_cell}' and row :{row0[0]}")
                    print(raw_df)
                    if first_cell.startswith("rfq from"):
                        vendor_name = raw_df.iloc[0, 0].replace("RFQ From", "").strip()

                    elif first_cell.startswith("from"):
                        vendor_name = raw_df.iloc[0, 0].replace("From", "").strip()

                    else:
                        raise ValueError(
                            f"Invalid RFQ format in '{decoded_name}' – missing 'From <Vendor>' row"
                        )


                    # --- 2️⃣ Extract header (row 2) ---
                    headers = raw_df.iloc[2].astype(str).str.strip().tolist()

                    # --- 3️⃣ Extract data (row 3 onwards) ---
                    data_df = raw_df.iloc[3:].reset_index(drop=True)
                    data_df.columns = headers

                    # --- 4️⃣ Add SheetName column ---
                    data_df.insert(0, "SheetName", vendor_name)

                    # --- 5️⃣ Save ---
                    sheet_tag = f"p{part_index}"
                    new_filename = (
                        f"{safe_filename_base}_{sheet_tag}_{sender_id_for_name}_{stamp_for_name}{ext}"
                    )
                    class_filepath = os.path.join(class_folder, new_filename)

                    data_df.to_excel(class_filepath, index=False)

                    # --- bookkeeping ---
                    attachments_found.append(class_filepath)

                    email_metadata = {
                        "email_id": eid.decode(),
                        "message_id": message_id,
                        "sender": sender_canonical,
                        "subject": subject,
                        "timestamp": received_dt.isoformat(),
                        "filename": new_filename,
                        "filepath": class_filepath,
                        "attachment_type": ext.lstrip("."),
                        "classification": classification
                    }

                    _append_metadata_row(email_metadata)
                    _append_attachments_log(
                        new_filename,
                        received_dt.isoformat(),
                        classification,
                        sender_id_for_name_raw
                    )

                    print(f"✅ Saved sheet '{sheet_name}' -> {class_filepath} (classification: {classification})")

                    part_index += 1


            # If CSV: treat as single-sheet — add SheetName='Sheet1' and save (CSV)
            elif ext == ".csv":
                try:
                    csv_io = io.BytesIO(raw_bytes)
                    # try to read CSV into DataFrame (let pandas infer encoding)
                    try:
                        df = pd.read_csv(csv_io)
                    except Exception:
                        # fallback: try with latin1
                        csv_io.seek(0)
                        df = pd.read_csv(csv_io, encoding="latin1")

                    # add SheetName column (CSV has no real sheets)
                    try:
                        df.insert(0, "SheetName", "Sheet1")
                    except Exception:
                        df["SheetName"] = "Sheet1"

                    new_filename = f"{safe_filename_base}_p1_{sender_id_for_name}_{stamp_for_name}{ext}"
                    class_filepath = os.path.join(class_folder, new_filename)

                    df.to_csv(class_filepath, index=False, encoding="utf-8")
                    attachments_found.append(class_filepath)

                    email_metadata = {
                        "email_id": eid.decode(),
                        "message_id": message_id,
                        "sender": sender_canonical,
                        "subject": subject,
                        "timestamp": received_dt.isoformat(),
                        "filename": new_filename,
                        "filepath": class_filepath,
                        "attachment_type": ext.lstrip("."),
                        "classification": classification
                    }
                    _append_metadata_row(email_metadata)
                    _append_attachments_log(new_filename, received_dt.isoformat(), classification, sender_id_for_name_raw)

                    print(f"✅ Saved CSV -> {class_filepath} (classification: {classification})")
                except Exception as e:
                    print(f"❌ Failed to process CSV attachment '{decoded_name}': {e}. Saving raw file instead.")
                    # fallback: save raw bytes as single file
                    new_filename = f"{safe_filename_base}_{sender_id_for_name}_{stamp_for_name}{ext}"
                    class_filepath = os.path.join(class_folder, new_filename)
                    try:
                        with open(class_filepath, "wb") as f:
                            f.write(raw_bytes)
                        attachments_found.append(class_filepath)
                        email_metadata = {
                            "email_id": eid.decode(),
                            "message_id": message_id,
                            "sender": sender_canonical,
                            "subject": subject,
                            "timestamp": received_dt.isoformat(),
                            "filename": new_filename,
                            "filepath": class_filepath,
                            "attachment_type": ext.lstrip("."),
                            "classification": classification
                        }
                        _append_metadata_row(email_metadata)
                        _append_attachments_log(new_filename, received_dt.isoformat(), classification, sender_id_for_name_raw)
                        print(f"✅ Saved fallback CSV: {class_filepath} (classification: {classification})")
                    except Exception as we:
                        print(f"❌ Failed to save fallback file {class_filepath}: {we}")

            # Other file types: save as-is (existing behaviour)
            else:
                safe_filename = re.sub(r'[^a-zA-Z0-9_.-]', '_', decoded_name)
                new_filename = f"{os.path.splitext(safe_filename)[0]}_{sender_id_for_name}_{stamp_for_name}{ext}"
                class_filepath = os.path.join(class_folder, new_filename)

                try:
                    with open(class_filepath, "wb") as f:
                        f.write(raw_bytes)

                    attachments_found.append(class_filepath)

                    email_metadata = {
                        "email_id": eid.decode(),
                        "message_id": message_id,
                        "sender": sender_canonical,
                        "subject": subject,
                        "timestamp": received_dt.isoformat(),
                        "filename": new_filename,
                        "filepath": class_filepath,
                        "attachment_type": ext.lstrip("."),
                        "classification": classification
                    }
                    _append_metadata_row(email_metadata)
                    _append_attachments_log(new_filename, received_dt.isoformat(), classification, sender_id_for_name_raw)

                    print(f"✅ Saved attachment: {class_filepath} (classification: {classification})")
                except Exception as e:
                    print(f"❌ Failed to save attachment {class_filepath}: {e}")

    return attachments_found
