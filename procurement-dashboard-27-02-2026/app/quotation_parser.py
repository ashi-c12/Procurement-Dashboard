from __future__ import annotations
import os
import json
import base64
from typing import List, Dict, Any
from dotenv import load_dotenv

import pandas as pd
from docx import Document
import openai
import PyPDF2
from pathlib import Path

# Local folder to read attachments from
BASE_DIR = Path(__file__).resolve().parent
LOCAL_QUOTATION_FOLDER = BASE_DIR  / "attachments" / "quotation" #os.path.join("attachments", "quotation")
ENV_PATH = BASE_DIR / "project.env"
load_dotenv(ENV_PATH)
# -------------------- CONFIG --------------------
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
MODEL = os.getenv("OPENAI_MODEL", "gpt-5-nano")
openai.api_key = OPENAI_API_KEY



REQUIRED_FIELDS = [
    "Vendor Name",
    "RFQ ID",
    "Description",
    "Unit Cost",
    "Shipping Cost",
    "Total Cost with Tax",
    "GST",
    "SKU",
    "Lead Time",
    "Quantity",
    "Dispatch Mode",
    "Warranty",
]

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
            if text.lower().startswith("rfq for"):
                # remove "RFQ for" prefix
                vendor_name = text[6:].strip()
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
        # df["SheetName"] = sheet_name
        # lines.append(f"--- Sheet: {sheet_name} ---")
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
            "text": "The image may contain vendor details at the top such as 'RFQ for <Vendor Name>', 'Address', and 'Contact Number'. Extract Vendor Name by stripping 'RFQ for'."
        })
        contents.append({
            "type": "image_url",
            "image_url": {"url": f"data:image/png;base64,{data['content']}"}
        })

    prompt = f"""
You are an intelligent quotation parser.
The document may contain multiple rows, each representing one SKU.

⚠️ Vendors may use different column names (e.g., 'Price per Unit', 'Quoted Rate', 'Unit Price' → all mean "Unit Cost").
You must normalize values into these exact fields only:

{REQUIRED_FIELDS}

Rules:
- Vendor Name: if the document starts with 'RFQ for <X>', strip 'RFQ for' and use '<X>'.
- Treat each row as one JSON object.
- If a field is missing, set it as null.
- Always return a valid JSON array (list of objects).
- Do not invent fields outside {REQUIRED_FIELDS}.
- Common mappings:
    * SheetName → Vendor Name
    * Unit Price / Quoted Rate / Price per Unit → Unit Cost
    * Product ID / Item Code / Part Number → SKU
    * Delivery (Wks) / Lead Time (days) → Lead Time
    * Shipping Method / Dispatch Mode → Dispatch Mode
    * After Sales Service → Warranty
    * Total Cost / Amount → Total Cost with Tax
    * QTY Ordered / Quantity → Quantity

Now extract structured data for every row.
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

def quotation_parser():
    # Ensure attachment folder exists
    input_dir = LOCAL_QUOTATION_FOLDER
    if not os.path.exists(input_dir):
        print(f"❌ Input folder not found: {input_dir}")
        print("Please create the folder and place your quotation files inside it, then re-run.")
        exit(1)

    # List files from attachments/quotation
    files = list_local_files(input_dir)
    if not files:
        print(f"❌ No supported files found in '{input_dir}'. Exiting.")
        exit(0)

    # Process files
    all_records = []
    
    for fp in files:
        # Check if output file already exists
        if os.path.exists(BASE_DIR / "log_folder" / "quotation_summary.xlsx"):
            if fp.split("\\")[-1] in pd.read_excel(BASE_DIR /  "log_folder" / "quotation_summary.xlsx")["Source File"].values:
                continue
        print(f"→ Processing {fp}")
        recs = run_llm_parser(fp)
        if recs:
            print(f"   + Extracted {len(recs)} quotations")
            all_records.extend(recs)
        else:
            print("   + No records extracted")

    if os.path.exists(BASE_DIR / "log_folder" / "quotation_summary.xlsx"):
        old_df = pd.read_excel(BASE_DIR / "log_folder" / "quotation_summary.xlsx")

        # Build dataframe
        df = pd.DataFrame(all_records)

        # Ensure all REQUIRED_FIELDS + Source File exist
        for col in REQUIRED_FIELDS + ["Source File"]:
            if col not in df.columns:
                df[col] = None

        # Reorder columns
        df = df[REQUIRED_FIELDS + ["Source File"]]

        attachments_log_path = BASE_DIR / "log_folder" / "attachments_log.csv"

        # Read attachments_log
        df_log = pd.read_csv(attachments_log_path)

        # Merge email_id from log into summary based on matching Source File <-> filename
        df_merged = df.merge(
            df_log[["filename", "email_id"]],
            left_on="Source File",
            right_on="filename",
            how="left"
        ).drop(columns=["filename"])

        # Save to Excel (or CSV if you prefer)
        output_file = BASE_DIR / "log_folder" / "quotation_summary.xlsx"

        df_merged = pd.concat([old_df, df_merged], ignore_index=True).drop_duplicates()

        df_merged.to_excel(output_file, index=False)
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

        attachments_log_path = BASE_DIR / "log_folder" / "attachments_log.csv"

        # Read attachments_log
        df_log = pd.read_csv(attachments_log_path)

        # Merge email_id from log into summary based on matching Source File <-> filename
        df_merged = df.merge(
            df_log[["filename", "email_id"]],
            left_on="Source File",
            right_on="filename",
            how="left"
        ).drop(columns=["filename"])

        # Save to Excel (or CSV if you prefer)
        output_file = BASE_DIR / "log_folder" / "quotation_summary.xlsx"

        df_merged.to_excel(output_file, index=False)
        print(f"\n✅ Extraction complete! Saved to {output_file}")


# -------------------- MAIN --------------------
if __name__ == "__main__":
    quotation_parser()
