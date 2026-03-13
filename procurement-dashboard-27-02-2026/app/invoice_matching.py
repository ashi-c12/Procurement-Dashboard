from __future__ import annotations
import os
import json
import base64
from typing import List, Dict, Any
from pathlib import Path
import pandas as pd
from docx import Document
import openai
import PyPDF2
import warnings
warnings.filterwarnings("ignore")
from dotenv import load_dotenv
from decimal import Decimal, InvalidOperation


BASE_DIR = Path(__file__).resolve().parent
LOCAL_QUOTATION_FOLDER = BASE_DIR  / "attachments" / "quotation" #os.path.join("attachments", "quotation")
ENV_PATH = BASE_DIR / "project.env"
load_dotenv(ENV_PATH)


# -------------------- CONFIG --------------------
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
MODEL = os.getenv("OPENAI_MODEL", "gpt-5-nano")
openai.api_key = OPENAI_API_KEY

LOCAL_INVOICE_FOLDER = BASE_DIR / "attachments\\invoice"  # Local folder containing invoice attachments

REQUIRED_FIELDS = [
    "Invoice Number",
    "PO Number",
    "RFQ ID",
    "Vendor Name",
    "Description",
    "Unit Cost",
    "Shipping Cost",
    "Total Cost",
    "GST",
    "SKU",
    "Lead Time",
    "Quantity",
    "Dispatch Mode",
    "Warranty",
]

def normalize_decimal(x):
    """
    Converts numbers like:
    123      -> Decimal('123')
    123.000  -> Decimal('123')
    123.010  -> Decimal('123.01')
    """
    if pd.isna(x):
        return None
    try:
        return Decimal(str(x)).normalize()
    except (InvalidOperation, ValueError):
        return None

def normalize_quantity(x):
    if pd.isna(x):
        return None
    try:
        d = Decimal(str(x))
        # if decimal part exists and is not zero → reject
        if d % 1 != 0:
            return "DECIMAL_ERROR"
        return int(d)
    except (InvalidOperation, ValueError):
        return None

def invoice_matching():
    # -------------------- FILE PICKER --------------------
    def list_local_files(folder_path: str) -> list:
        supported_exts = {".png", ".jpg", ".jpeg", ".docx", ".xls", ".xlsx", ".txt", ".csv", ".pdf"}
        files = []
        for root, _, filenames in os.walk(folder_path):
            for f in filenames:
                if os.path.splitext(f)[1].lower() in supported_exts:
                    files.append(os.path.join(root, f))
        return files

    # -------------------- FILE READERS --------------------
    def encode_image(image_path: str) -> str:
        with open(image_path, "rb") as f:
            return base64.b64encode(f.read()).decode("utf-8")

    def read_docx(file_path: str) -> str:
        doc = Document(file_path)
        lines = []

        # Extract Vendor Name from heading/first non-empty paragraph
        vendor_name = None
        for p in doc.paragraphs:
            if p.text.strip():
                text = p.text.strip()
                if text.lower().startswith("invoice for"):
                    # remove "Invoice for" prefix
                    vendor_name = text[11:].strip()
                else:
                    vendor_name = text
                break
        if not vendor_name:
            vendor_name = "Unknown Vendor"

        # Extract tables
        for table in doc.tables:
            headers = [cell.text.strip() for cell in table.rows[0].cells]
            for row in table.rows[1:]:
                row_dict = {}
                for i, cell in enumerate(row.cells):
                    key = headers[i] if i < len(headers) else f"Col{i}"
                    val = cell.text.strip() if cell.text.strip() else "null"
                    row_dict[key] = val
                row_dict["Vendor Name"] = vendor_name
                row_line = ", ".join(f"{k}: {v}" for k, v in row_dict.items())
                lines.append(row_line)

        return "\n".join(lines)

    def read_excel(file_path: str) -> str:
        dfs = pd.read_excel(file_path, sheet_name=None)
        lines = []
        for sheet_name, df in dfs.items():
            lines.append(f"--- Sheet: {sheet_name} ---")
            for _, row in df.iterrows():
                row_dict = {col: (row[col] if pd.notna(row[col]) else "null") for col in df.columns}
                row_line = ", ".join(f"{k}: {v}" for k, v in row_dict.items())
                lines.append(row_line)
        return "\n".join(lines)

    def read_pdf(file_path: str) -> str:
        text = []
        with open(file_path, "rb") as f:
            reader = PyPDF2.PdfReader(f)
            for page in reader.pages:
                text.append(page.extract_text() or "")
        return "\n".join(text)

    def read_file(file_path: str) -> Dict[str, Any]:
        ext = os.path.splitext(file_path)[1].lower()
        if ext in [".png", ".jpg", ".jpeg"]:
            return {"type": "image", "content": encode_image(file_path)}
        elif ext == ".docx":
            return {"type": "text", "content": read_docx(file_path)}
        elif ext in [".xls", ".xlsx"]:
            return {"type": "text", "content": read_excel(file_path)}
        elif ext in [".txt", ".csv"]:
            return {"type": "text", "content": open(file_path, "r", encoding="utf-8").read()}
        elif ext == ".pdf":
            return {"type": "text", "content": read_pdf(file_path)}
        else:
            print(f"⚠️ Skipping unsupported file: {file_path}")
            return None

    # -------------------- GPT CALL --------------------
    def run_llm_parser(file_path: str) -> List[Dict[str, Any]]:
        data = read_file(file_path)
        if not data:
            return []

        contents = []
        if data["type"] == "text":
            contents.append({"type": "text", "text": data["content"]})
        elif data["type"] == "image":
            contents.append({
                "type": "text",
                "text": "The image may contain vendor details at the top such as 'Invoice for <Vendor Name>', 'Address', and 'Contact Number'. Extract Vendor Name by stripping 'Invoice for'."
            })
            contents.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/png;base64,{data['content']}"}
            })

        prompt = f"""
    You are an intelligent invoice parser.
    Each document/attachment may contain multiple rows, each representing one SKU or one Item.

    ⚠️ Vendors may use different column names (e.g., 'Price', 'Price per Unit', 'Quoted Rate', 'Unit Price' → all mean "Unit Cost").
    You must normalize values into these exact fields only:

    {REQUIRED_FIELDS}

    Rules:
    - Vendor Name: if the document starts with 'Invoice for <X>', strip 'Invoice for' and use '<X>'.
    - Treat each row as one JSON object.
    - For each document parsed and for every line item in the table identified by a unique serial number or 'NO', look for the {REQUIRED_FIELDS} and extract all the data available per item as a separate entry.
    - Make multiple row entries per document if required depending on the number of SKU or Items mentioned in each document. One row entry should correspond to one SKU or Item per document parsed.
    - Extract the complete invoice number from each document. Each Invoice number can consist of one or more '-'.
    - If a field is missing, set it as null.
    - Always return a valid JSON array (list of objects).
    - Do not invent fields outside {REQUIRED_FIELDS}.
    - Common mappings:
        * Unit Price / Price / Quoted Rate / Price per Unit → Unit Cost
        * Product ID / Item Code / Part Number → SKU
        * Delivery (Wks) / Lead Time (days) → Lead Time
        * Shipping Method / Dispatch Mode → Dispatch Mode
        * After Sales Service → Warranty
        * Total / Total Cost / Amount → Total Cost
        * QTY / QTY Ordered / Quantity → Quantity
        * Item Description / Part Name / Part → Description

    Now extract structured data for every row of every document.
    """

        messages = [
            {"role": "system", "content": "You are a strict JSON extraction engine. Always output valid JSON only."},
            {"role": "user", "content": [{"type": "text", "text": prompt}] + contents},
        ]

        resp = openai.chat.completions.create(
            model=MODEL,
            messages=messages,
        )

        raw_output = resp.choices[0].message.content

        try:
            parsed = json.loads(raw_output)
            if isinstance(parsed, list):
                for rec in parsed:
                    rec["Source File"] = os.path.basename(file_path)
                return parsed
            else:
                parsed["Source File"] = os.path.basename(file_path)
                return [parsed]
        except Exception:
            return [{
                "error": "Model did not return valid JSON",
                "raw": raw_output,
                "Source File": os.path.basename(file_path),
            }]

    local_dir = LOCAL_INVOICE_FOLDER

    if not os.path.exists(local_dir):
        print(f"❌ Folder '{local_dir}' not found. Please ensure invoice attachments are present locally.")
        exit(0)

    # List local files
    files = list_local_files(local_dir)
    if not files:
        print("❌ No supported files found in local folder. Exiting.")
        exit(0)

    # Process files
    all_records = []
    for fp in files:
        # Check if output file already exists
        if os.path.exists(BASE_DIR / "log_folder\\Invoice_log.xlsx"):
            if fp.split('\\')[-1] in pd.read_excel(BASE_DIR / "log_folder\\Invoice_log.xlsx")["Source File"].values:
                continue
        print(f"→ Processing {fp}")
        recs = run_llm_parser(fp)
        if recs:
            print(f"   + Extracted {len(recs)} records")
            all_records.extend(recs)
        else:
            print("   + No records extracted")

    if os.path.exists(BASE_DIR / "log_folder\\Invoice_log.xlsx"):
        # Concat existing data
        old_df = pd.read_excel(BASE_DIR / "log_folder\\Invoice_log.xlsx")

        # Build dataframe
        df = pd.DataFrame(all_records)

        # Ensure all REQUIRED_FIELDS + Source File exist
        for col in REQUIRED_FIELDS + ["Source File"]:
            if col not in df.columns:
                df[col] = None

        # Reorder columns
        df = df[REQUIRED_FIELDS + ["Source File"]]

        # Save to Excel (or CSV if you prefer)
        output_file = BASE_DIR / "log_folder\\Invoice_log.xlsx"

        df = pd.concat([df, old_df], ignore_index=True).drop_duplicates()

        df.to_excel(output_file, index=False)
        print(f"\n✅ Extraction complete! Saved to {output_file}")

    else:
        # Build dataframe
        df = pd.DataFrame(all_records)

        # Ensure all REQUIRED_FIELDS + Source File exist
        for col in REQUIRED_FIELDS + ["Source File"]:
            if col not in df.columns:
                df[col] = None

        # Reorder columns
        df = df[REQUIRED_FIELDS + ["Source File"]]

        # Save to Excel
        output_file = BASE_DIR / "log_folder\\Invoice_log.xlsx"
        df.to_excel(output_file, index=False)
        print(f"\n✅ Extraction complete! Saved to {output_file}")

    # Config
    input_path = Path(BASE_DIR / "log_folder\\po_log.xlsx")      # file you said you're reading from
    sheet_name = 0                        # change if you need a specific sheet name
    old_column = "Quantity"
    new_column = "RemainingQuantity"
    save_back_to_same_file = False        # set True to overwrite original file
    output_path = Path(BASE_DIR / "log_folder\\po_log_updated.xlsx")

    # Read
    df = pd.read_excel(input_path, sheet_name=sheet_name)

    # Sanity checks
    if old_column not in df.columns:
        raise KeyError(f"Column '{old_column}' not found in '{input_path.name}'.")

    # Step 1: Add new column if missing (fill with NA)
    if new_column not in df.columns:
        df[new_column] = pd.NA
        print(f"✅ Column '{new_column}' created.")
    else:
        print(f"Column '{new_column}' already exists. Will only fill missing values.")

    # Step 2: Copy values from old column to new column only where new is null/NA
    mask = df[new_column].isna()
    n_to_update = mask.sum()

    if n_to_update:
        df.loc[mask, new_column] = df.loc[mask, old_column]
        print(f"✅ Updated {n_to_update} rows in '{new_column}' from '{old_column}'.")
    else:
        print(f"No missing values found in '{new_column}'. Nothing to update.")

    # (Optional) convert to pandas nullable integer type if appropriate
    # Use 'Int64' (capital I) which allows NA. If conversion fails, leave as-is.
    try:
        df[new_column] = df[new_column].astype("Int64")
        print(f"✅ Converted '{new_column}' to nullable integer dtype 'Int64'.")
    except Exception:
        print(f"⚠️ Could not convert '{new_column}' to 'Int64' (mixed or non-numeric values). Left dtype as {df[new_column].dtype!s}.")

    # Save result
    if save_back_to_same_file:
        df.to_excel(input_path, index=False)
        print(f"✅ Saved changes to {input_path}")
    else:
        df.to_excel(output_path, index=False)
        print(f"✅ Saved updated dataframe to {output_path}")


    # === CONFIG ===
    input_path = Path(BASE_DIR / "log_folder\\po_log.xlsx")     # input Excel file
    old_column = "Total Value"           # source column (remove extra quotes)
    new_column = "RemainingBudget"       # new column name
    output_path = Path(BASE_DIR / "log_folder\\po_log_updated.xlsx")  # output Excel file
    save_back_to_same_file = False       # True to overwrite same file

    # === Step 1: Read Excel ===
    df = pd.read_excel(input_path)

    # Sanity check: ensure old column exists
    if old_column not in df.columns:
        raise KeyError(f"❌ Column '{old_column}' not found in Excel file.")

    # === Step 2: Add new column if missing ===
    if new_column not in df.columns:
        df[new_column] = pd.NA
        print(f"✅ Column '{new_column}' created.")
    else:
        print(f"Column '{new_column}' already exists. Will only update missing values.")

    # === Step 3: Copy values from old column where new column is null ===
    mask = df[new_column].isna()
    rows_to_update = mask.sum()

    if rows_to_update > 0:
        df.loc[mask, new_column] = df.loc[mask, old_column]
        print(f"✅ Updated {rows_to_update} rows in '{new_column}' from '{old_column}'.")
    else:
        print(f"No missing values in '{new_column}'. Nothing to update.")

    # === Step 4: Convert dtype to float (REAL equivalent) ===
    try:
        df[new_column] = pd.to_numeric(df[new_column], errors='coerce')
        print(f"✅ Converted '{new_column}' to float (REAL).")
    except Exception as e:
        print(f"⚠️ Could not convert '{new_column}' to float. Error: {e}")

    # === Step 5: Save to Excel ===
    if save_back_to_same_file:
        df.to_excel(input_path, index=False)
        print(f"✅ Saved changes to {input_path}")
    else:
        df.to_excel(output_path, index=False)
        print(f"✅ Saved updated file as {output_path}")

    # --------------------------
    # Config / Input files
    # --------------------------
    invoice_file = Path(BASE_DIR / "log_folder\\Invoice_log.xlsx")    # file you mentioned
    po_file = Path(BASE_DIR / "log_folder\\po_log.xlsx")             # change if your po dataframe file is named differently
    output_po = Path(BASE_DIR / "log_folder\\Updated_po_log.xlsx")
    output_inv = Path(BASE_DIR / "log_folder\\Updated_Invoice_log.xlsx")

    # --------------------------
    # Load into DataFrames
    # --------------------------
    invoices_df = pd.read_excel(invoice_file)
    po_df = pd.read_excel(po_file)

    # Work on copies to avoid surprises
    invoices_df = invoices_df.copy()
    po_df = po_df.copy()

    # --------------------------
    # Ensure required columns exist (add with defaults if missing)
    # --------------------------
    # For po_df: Fulfillment (TEXT default ''), `PO Fulfillment` (TEXT default ''), Discrepancies (TEXT default '')
    for col_name, default in [("Fulfillment", ""), ("PO Fulfillment", ""), ("Discrepancies", "")]:
        if col_name not in po_df.columns:
            po_df[col_name] = ""
            print(f"Created column '{col_name}' in po_df with default empty string.")

    # For invoices_df: Invoice Status
    if "Invoice Status" not in invoices_df.columns:
        invoices_df["Invoice Status"] = ""
        print("Created column 'Invoice Status' in invoices_df with default empty string.")

    # --------------------------
    # Helper: safe convertors
    # --------------------------
    def to_int_safe(x):
        try:
            if pd.isna(x):
                return 0
            return int(x)
        except (ValueError, TypeError):
            return None  # indicate conversion error

    def to_float_safe(x):
        try:
            if pd.isna(x):
                return 0.0
            return float(x)
        except (ValueError, TypeError):
            return None

    # --------------------------
    # Ensure numeric columns in po_df exist (RemainingQuantity, RemainingBudget, "Unit Cost")
    # If missing, create with NA-equivalents
    # --------------------------
    for col in ["RemainingQuantity", "RemainingBudget", "Unit Cost", "Vendor Name", "PO ID", "Description"]:
        if col not in po_df.columns:
            po_df[col] = pd.NA
            print(f"Warning: '{col}' not found in po_df. Created column with NA.")

    # --------------------------
    # Main reconciliation loop
    # --------------------------
    # We'll iterate rows of invoices_df (could be large; for very large dataframes you might vectorize or use merges)
    for inv_idx, inv_row in invoices_df.iterrows():
        invoice_no = inv_row.get("Invoice Number")
        po_no = inv_row.get("PO Number")
        part_name = inv_row.get("Description")        # using Description for matching (as in original)
        qty_raw = inv_row.get("Quantity")
        inv_price_raw = inv_row.get("Unit Cost")
        inv_vendor = inv_row.get("Vendor Name")
        inv_total_raw = inv_row.get("Total Cost")

        # Skip if already processed (Invoice Status present and not blank)
        inv_status = invoices_df.at[inv_idx, "Invoice Status"]
        if pd.notna(inv_status) and str(inv_status).strip() != "":
            # Already processed: skip
            continue

        # Find matching PO row(s) where PO ID == po_no and Description == part_name
        matches = po_df[(po_df["PO ID"] == po_no) & (po_df["Description"] == part_name)]

        if matches.empty:
            # No matching PO line: mark invoice as error (or keep blank; original code did nothing)
            invoices_df.at[inv_idx, "Invoice Status"] = "Invoice Error"
            print(f"⚠️ No matching PO line for Invoice '{invoice_no}' with PO '{po_no}' and Description '{part_name}'. Marked as 'Invoice Error'.")
            # Optionally add a discrepancy in invoice or log elsewhere; we'll mark invoice as error
            continue

        # Use the first match (mirrors fetchone behaviour)
        match_idx = matches.index[0]
        match_row = po_df.loc[match_idx]

        # Extract PO-side values
        remaining_qty_raw = match_row.get("RemainingQuantity")
        fulfillment_status = match_row.get("Fulfillment", "")
        po_price_raw = match_row.get("Unit Cost")
        discrepancies_text = match_row.get("Discrepancies", "")
        po_vendor = match_row.get("Vendor Name")
        remaining_budget_raw = match_row.get("RemainingBudget")

        # Normalize existing discrepancies to a list
        discrepancies_list = []
        if pd.notna(discrepancies_text) and str(discrepancies_text).strip() != "":
            # split by comma and strip
            discrepancies_list = [d.strip() for d in str(discrepancies_text).split(",") if d.strip()]

        # --------------------------
        # Type conversions with error detection (mirrors original)
        # --------------------------
        # Quantity
        """ qty = to_int_safe(qty_raw)
        if qty is None:
            if "Quantity conversion error" not in discrepancies_list:
                discrepancies_list.append("Quantity conversion error")
            qty = 0

        # RemainingQuantity
        remaining_qty = to_int_safe(remaining_qty_raw) """
        qty = normalize_quantity(qty_raw)
        remaining_qty = normalize_quantity(remaining_qty_raw)

        if qty == "DECIMAL_ERROR" or remaining_qty == "DECIMAL_ERROR":
            if "Quantity decimal mismatch" not in discrepancies_list:
                discrepancies_list.append("Quantity decimal mismatch")
        elif qty is None or remaining_qty is None:
            if "Quantity conversion error" not in discrepancies_list:
                discrepancies_list.append("Quantity conversion error")
        elif qty > remaining_qty:
            if "Quantity discrepancy" not in discrepancies_list:
                discrepancies_list.append("Quantity discrepancy")

        if remaining_qty is None:
            if "RemainingQuantity conversion error" not in discrepancies_list:
                discrepancies_list.append("RemainingQuantity conversion error")
            remaining_qty = 0

        # Invoice unit price
        inv_price = to_float_safe(inv_price_raw)
        if inv_price is None:
            if "Invoice price conversion error" not in discrepancies_list:
                discrepancies_list.append("Invoice price conversion error")
            inv_price = 0.0

        # PO unit price
        po_price = to_float_safe(po_price_raw)
        if po_price is None:
            if "PO price conversion error" not in discrepancies_list:
                discrepancies_list.append("PO price conversion error")
            po_price = 0.0

        # Invoice total
        inv_total = to_float_safe(inv_total_raw)
        if inv_total is None:
            if "Invoice total conversion error" not in discrepancies_list:
                discrepancies_list.append("Invoice total conversion error")
            inv_total = 0.0

        # RemainingBudget
        remaining_budget = to_float_safe(remaining_budget_raw)
        if remaining_budget is None:
            if "RemainingBudget conversion error" not in discrepancies_list:
                discrepancies_list.append("RemainingBudget conversion error")
            remaining_budget = 0.0

        # --------------------------
        # Discrepancy checks
        # --------------------------
        if qty > remaining_qty:
            if "Quantity discrepancy" not in discrepancies_list:
                discrepancies_list.append("Quantity discrepancy")

        # Price mismatch (exact equality as in original)
        """ if inv_price != po_price:
            if "Pricing discrepancy" not in discrepancies_list:
                discrepancies_list.append("Pricing discrepancy") """
        inv_price = normalize_decimal(inv_price_raw)
        po_price = normalize_decimal(po_price_raw)

        if inv_price is None or po_price is None:
            discrepancies_list.append("Pricing conversion error")
        elif inv_price != po_price:
            discrepancies_list.append("Pricing discrepancy")


        # Vendor mismatch
        # Note: handle NaNs/None safely
        if pd.notna(inv_vendor) and pd.notna(po_vendor):
            if str(inv_vendor).strip() != str(po_vendor).strip():
                if "Vendor discrepancy" not in discrepancies_list:
                    discrepancies_list.append("Vendor discrepancy")
        else:
            # If one is missing and the other not, flag discrepancy
            if (pd.isna(inv_vendor) and pd.notna(po_vendor)) or (pd.notna(inv_vendor) and pd.isna(po_vendor)):
                if "Vendor discrepancy" not in discrepancies_list:
                    discrepancies_list.append("Vendor discrepancy")

        # Budget check
        """ if inv_total > remaining_budget:
            if "Budget discrepancy" not in discrepancies_list:
                discrepancies_list.append("Budget discrepancy") """
        inv_total = normalize_decimal(inv_total_raw)
        remaining_budget = normalize_decimal(remaining_budget_raw)

        if inv_total is None or remaining_budget is None:
            discrepancies_list.append("Budget conversion error")
        elif inv_total > remaining_budget:
            discrepancies_list.append("Budget discrepancy")


        # Join discrepancies into text
        final_discrepancies_text = ", ".join(discrepancies_list) if discrepancies_list else ""

        # --------------------------
        # Update PO and Invoice DataFrames
        # --------------------------
        if final_discrepancies_text:
            # Write discrepancies into po_df and mark invoice as Invoice Error
            po_df.at[match_idx, "Discrepancies"] = final_discrepancies_text
            invoices_df.at[inv_idx, "Invoice Status"] = "Invoice Error"
            print(f"⚠️ Discrepancies found for Invoice '{invoice_no}': {final_discrepancies_text}. Marked as 'Invoice Error'.")
        else:
            # No discrepancies → update RemainingQuantity, RemainingBudget, Fulfillment, clear Discrepancies
            new_remaining_qty = remaining_qty - qty
            new_remaining_budget = remaining_budget - inv_total

            # Determine fulfillment text
            if new_remaining_qty == 0:
                fulfillment = "Fulfilled"
            elif new_remaining_qty < remaining_qty:
                fulfillment = "Partially Fulfilled"
            else:
                fulfillment = ""  # untouched or increased (unlikely), mirror original

            # Update PO row
            po_df.at[match_idx, "RemainingQuantity"] = new_remaining_qty
            po_df.at[match_idx, "RemainingBudget"] = new_remaining_budget
            po_df.at[match_idx, "Fulfillment"] = fulfillment
            # Clear Discrepancies
            po_df.at[match_idx, "Discrepancies"] = ""

            # Mark invoice as passed
            invoices_df.at[inv_idx, "Invoice Status"] = "Invoice Passed"

    # --------------------------
    # Update PO Fulfillment status per PO ID
    # --------------------------
    # Ensure numeric types for RemainingQuantity and RemainingBudget to safely compare
    po_df["RemainingQuantity"] = pd.to_numeric(po_df["RemainingQuantity"], errors="coerce").fillna(0).astype(int)
    po_df["RemainingBudget"] = pd.to_numeric(po_df["RemainingBudget"], errors="coerce").fillna(0.0)

    po_ids = po_df["PO ID"].dropna().unique()

    for po_no in po_ids:
        df_po = po_df[po_df["PO ID"] == po_no]

        all_qty_zero = (df_po["RemainingQuantity"] == 0).all()
        # For budget check, allow small floating rounding tolerance if needed; original code used exact == 0
        all_budget_zero = (df_po["RemainingBudget"] == 0.0).all()
        all_fulfilled = (df_po["Fulfillment"] == "Fulfilled").all()

        if all_qty_zero and all_budget_zero and all_fulfilled:
            status = "PO Fulfilled"
        else:
            status = "PO Open"

        po_df.loc[po_df["PO ID"] == po_no, "PO Fulfillment"] = status

    # --------------------------
    # Save updated DataFrames to Excel
    # --------------------------
    po_df.to_excel(output_po, index=False)
    invoices_df.to_excel(output_inv, index=False)

    print("✅ Reconciliation complete.")
    print(f"📂 {output_po} and {output_inv} exported.")

    # --------------------------
    # (Optional) show head of updated_po
    # --------------------------
    # print(po_df.head(10))

if __name__ == "main":
    invoice_matching()
    # --------------------------
