import pandas as pd
import os
import random
import re
import uuid
from datetime import datetime
from faker import Faker
from docx import Document
from docx2pdf import convert
from pdf2image import convert_from_path
POPPLER_PATH = r"C:\Users\ASUS\Downloads\Release-25.12.0-0\poppler\Library\bin"
fake = Faker()
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# ===== CONFIG =====
now = datetime.now()
input_file = "Complete_OEM_Item_Description_clean.xlsx"

word_output_dir = os.path.join(BASE_DIR, "Final_data", "vendor_word_docs")
email_output_dir = os.path.join(BASE_DIR, "Final_data", "vendor_email_docs")
image_output_dir = os.path.join(BASE_DIR, "Final_data", "vendor_word_images")


""" os.makedirs("Final_data", exist_ok=True)
os.makedirs(word_output_dir, exist_ok=True)
os.makedirs(email_output_dir, exist_ok=True)
os.makedirs(image_output_dir, exist_ok=True) """

NUM_BUYER_ITEMS = 100
WORD_VENDOR_COUNT = 5       # first 5 vendors = Word doc RFQs
IMAGE_VENDOR_COUNT = 5      # vendors 6-10 = images (generated from Word content, no Word/Excel save)
EMAIL_VENDOR_COUNT = 0      # last 5 vendors = email draft Word docs

# ===== QUANTITY FULFILLMENT MODE =====
# OP1: "FULL"  -> vendor supplies full required quantity
# OP2: "PARTIAL" -> current behavior (random quantity <= required)
QTY_MODE = "FULL"   # change to "FULL" when needed

# Email templates (5 fixed formats)
EMAIL_TEMPLATES = [
    """Subject: Quotation for RFQ Submission – {vendor_name} – {rfq_id}

Dear Procurement Manager,

Please find attached our quotation in response to RFQ ID: {rfq_id}, dated {date}.
Details:
- Vendor: {vendor_name}
- RFQ ID: {rfq_id}


The attached document contains itemized costs, quantities, and terms. Kindly review and confirm receipt.

Regards,
Aiden Clarke
sales executive
{vendor_name}
aidenclarke@gmail.com
""",
    """Subject: Quotation – {vendor_name} – {rfq_id}

Hi Team,

Attached is the Quotation for our RFQ response.
Vendor: {vendor_name} | RFQ ID: {rfq_id} 

Please review the attached document.

Thanks,
Daniel Okafor
{vendor_name}
""",
    """Subject: Submission of Quotation – {vendor_name} – RFQ {rfq_id}

Hello,

As per RFQ ID {rfq_id}, please find attached our Quotation and quotation details.

Summary:
Vendor: {vendor_name}
Date: {date}

Looking forward to your feedback.

Warm Regards,
Sofia Petrova
sales executive
{vendor_name}
""",
    """Subject: RFQ Quotation – {vendor_name} – ID {rfq_id}

Dear Sir/Madam,

We are submitting our Quotation for RFQ ID: {rfq_id}.

Details:
- Vendor: {vendor_name}
- RFQ ID: {rfq_id}

Please review the attached quotation urgently so we can proceed with order processing.

Sincerely,
Priya Menon
sales executive
{vendor_name}
""",
    """Subject: Quotation – {vendor_name} – Ref {rfq_id}

Dear Team,

In reference to RFQ ID {rfq_id}, please find enclosed our official quotation.

Summary:
Vendor: {vendor_name}
Date: {date}

We request confirmation upon receipt.

Best regards,
Lucas Martinez
sales executive
{vendor_name}
lucasmartinez@gmail.com
[Phone]
"""
]

# Column variations for RFQ data
column_variations = {
    'SKU': ['SKU', 'Item Code', 'Product ID', 'Part Number'],
    'Description': ['Description', 'Desc', 'Product Description', 'Item Description'],
    'Qty': ['Qty', 'Quantity', 'Order Qty', 'QTY Ordered'],
    'Unit Price': ['Unit Price', 'Price per Unit', 'Quoted Rate', 'Unit Cost'],
    'Tax': ['Tax (%)', 'GST', 'Tax Applied', 'Tax Rate'],
    'Lead Time': ['Lead Time (days)', 'Delivery (Wks)', 'Shipping Time'],
    'Freight': ['Freight', 'Freight Charges', 'Shipping Cost', 'Shipping Charges'],
    'Validity': ['Validity', 'Validity Period', 'Quote Validity', 'Quotation Validity'],
    'Warranty': ['Warranty', 'Warranty Period', 'After Sales Service'],
    'Payment Terms': ['Payment Terms', 'Payment', 'Terms'],
    'Contact': ['Contact Person', 'Vendor Contact', 'Contact Name', 'Sales Rep'],
    'Email': ['Email', 'Contact Email'],
    'Total': ['Total', 'Total Value (Incl. Tax)', 'Amount', 'Total Cost'],
    'Notes': ['Notes', 'Remarks', 'Additional Info'],
    'Batch Number': ['Batch Number', 'Lot Number'],
    'MOQ': ['MOQ', 'Minimum Order Qty'],
    'Shipping Method': ['Shipping Method', 'Dispatch Mode']
}
mandatory_fields = ['SKU', 'Description', 'Qty', 'Unit Price']

def get_random_email(vendor_name, rfq_id):
    template = random.choice(EMAIL_TEMPLATES)
    return template.format(
        vendor_name=vendor_name,
        rfq_id=rfq_id,
        date=now.strftime('%B %d, %Y'),
        invoice_no=f"INV-{random.randint(1000,9999)}"
    )
import smtplib
from email.message import EmailMessage

def send_email(to_email, subject, body, attachments):
    msg = EmailMessage()
    msg["From"] = "rojectsinnodatatics@gmail.com"
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body)

    for file_path in attachments:
        with open(file_path, "rb") as f:
            msg.add_attachment(
                f.read(),
                maintype="application",
                subtype="octet-stream",
                filename=os.path.basename(file_path)
            )

    with smtplib.SMTP("smtp.gmail.com", 587) as server:
        server.starttls()
        server.login("projectsinnodatatics@gmail.com", "evaz rduh tmoz zzpd")
        server.send_message(msg)


def sanitized_name(name, existing_names):
    name = re.sub(r'[\\/*?:\[\]]', "_", name).strip()
    base_name = name[:31]
    new_name = base_name
    counter = 1
    while new_name.lower() in (n.lower() for n in existing_names):
        suffix = f"({counter})"
        new_name = f"{base_name[:31 - len(suffix)]}{suffix}"
        counter += 1
    existing_names.add(new_name)
    return new_name

def sanitized_filename(name):
    return re.sub(r'[^A-Za-z0-9]+', '_', name).strip("_")

def choose_columns_for_vendor():
    selected_keys = set(mandatory_fields)
    optional_keys = list(set(column_variations.keys()) - selected_keys)
    selected_keys.update(random.sample(optional_keys, random.randint(3, 7)))
    return [random.choice(column_variations[f]) for f in selected_keys]

def map_column_to_field(col_name):
    for key, synonyms in column_variations.items():
        if col_name in synonyms:
            return key
    return None

def generate_row_data(internal_fields, part_desc, qty_required):
    if QTY_MODE == "FULL":
        vendor_qty = qty_required
    else:  # PARTIAL (current behavior)
        vendor_qty = random.randint(1, qty_required)

    unit_price = random.randint(300, 8000)
    tax_percent = random.choice([0, 5, 12, 18])
    row = {}
    for field in internal_fields:
        if field == 'SKU':
            row[field] = fake.bothify('SKU-#####')
        elif field == 'Description':
            row[field] = part_desc
        elif field == 'Qty':
            row[field] = vendor_qty
        elif field == 'Unit Price':
            row[field] = unit_price
        elif field == 'Tax':
            row[field] = tax_percent if tax_percent != 0 else ''
        elif field == 'Lead Time':
            row[field] = f"{random.randint(1, 30)} Days"
        elif field == 'Freight':
            row[field] = random.choice([0, random.randint(100, 2000)])
        elif field == 'Validity':
            row[field] = f"{random.randint(15, 90)} Days"
        elif field == 'Warranty':
            row[field] = random.choice(['6 months', '1 yr', 'No Warranty'])
        elif field == 'Payment Terms':
            row[field] = random.choice(['30 Days', '45 Days', 'Advance'])
        elif field == 'Notes':
            row[field] = random.choice(['', 'Ready stock', 'Limited stock'])
        elif field == 'Batch Number':
            row[field] = f"BN-{random.randint(1000,9999)}"
        elif field == 'Shipping Method':
            row[field] = random.choice(['Air', 'Road', 'Sea', 'Express'])
        elif field == 'Contact':
            row[field] = fake.name()
        elif field == 'Email':
            row[field] = fake.email()
        elif field == 'Total':
            total_val = vendor_qty * unit_price * (1 + (tax_percent or 0) / 100)
            row[field] = round(total_val, 2)
        else:
            row[field] = ''
    return row

def generate_vendor_df(vendor_name, vendor_items, buyer_df, rfq_id):
    matches = buyer_df[buyer_df['Part Name'].isin(vendor_items)]
    if matches.empty:
        return None
    chosen_column_names = ['RFQ ID'] + choose_columns_for_vendor()
    internal_fields = [map_column_to_field(c) for c in chosen_column_names if c != 'RFQ ID']
    rows = []
    for _, br in matches.iterrows():
        part = br['Part Name']

        # Skip if this item is already fully satisfied
        if remaining_qty.get(part, 0) <= 0:
            continue

        if QTY_MODE == "FULL":
            qty_to_allocate = remaining_qty[part]
        else:
            qty_to_allocate = random.randint(1, remaining_qty[part])

        row_data = generate_row_data(
            internal_fields,
            part,
            qty_to_allocate
        )

        # Reduce remaining demand
        remaining_qty[part] -= qty_to_allocate

        rows.append([rfq_id] + [row_data.get(f, '') for f in internal_fields])

    """ for _, br in matches.iterrows():
        row_data = generate_row_data(internal_fields, br['Part Name'], int(br['Required Qty']))
        rows.append([rfq_id] + [row_data.get(f, '') for f in internal_fields]) """
    if not rows:
        return None
    else:
        return pd.DataFrame(rows, columns=chosen_column_names)

def save_vendor_to_word(df_vendor, file_path, vendor_name):
    doc = Document()
    # Heading
    doc.add_heading(f"RFQ from {vendor_name}", level=1)

    # Add vendor name as address (as per your request)
    vendor_address = vendor_name

    # Generate a 10-digit contact number starting with "98"
    vendor_contact_number = "98" + "".join(str(random.randint(0, 9)) for _ in range(8))

    doc.add_paragraph(f"Address: {vendor_address}")
    doc.add_paragraph(f"Contact Number: {vendor_contact_number}")
    doc.add_paragraph("")  # blank line before table

    # Add the table as before
    table = doc.add_table(rows=1, cols=len(df_vendor.columns))
    table.style = 'Table Grid'
    for i, col_name in enumerate(df_vendor.columns):
        table.cell(0, i).text = str(col_name)
    for _, row in df_vendor.iterrows():
        cells = table.add_row().cells
        for i, val in enumerate(row):
            cells[i].text = str(val)

    doc.save(file_path)
    print(f"📝 Word RFQ saved for '{vendor_name}' at {file_path}")

def save_vendor_to_image(df_vendor, word_path,pdf_path,img_path, vendor_name):
    doc = Document()
    # Heading
    doc.add_heading(f"RFQ from {vendor_name}", level=1)

    # Add vendor name as address (as per your request)
    vendor_address = vendor_name

    # Generate a 10-digit contact number starting with "98"
    vendor_contact_number = "98" + "".join(str(random.randint(0, 9)) for _ in range(8))

    doc.add_paragraph(f"Address: {vendor_address}")
    doc.add_paragraph(f"Contact Number: {vendor_contact_number}")
    doc.add_paragraph("")  # blank line before table

    # Add the table as before
    table = doc.add_table(rows=1, cols=len(df_vendor.columns))
    table.style = 'Table Grid'
    for i, col_name in enumerate(df_vendor.columns):
        table.cell(0, i).text = str(col_name)
    for _, row in df_vendor.iterrows():
        cells = table.add_row().cells
        for i, val in enumerate(row):
            cells[i].text = str(val)

    doc.save(word_path)
    try:
            convert(word_path, pdf_path)
            images = convert_from_path(pdf_path, dpi=300, poppler_path=POPPLER_PATH)

            # Save each page as a separate image
            if len(images) == 1:
                # Only one page, save normally without page number in file name
                images[0].save(img_path, "PNG")
            else:
                # Multiple pages, save each with page number suffix
                base_path = img_path[:-4]  # remove ".png" extension
                for i, page_image in enumerate(images, start=1):
                    page_image.save(f"{base_path}_page_{i}.png", "PNG")

            os.remove(pdf_path)
            os.remove(word_path)
            print(f"📝 Image RFQ saved for '{vendor_name}' as {len(images)} page(s) images")
    except Exception as e:
        print(f"Error converting {word_path}: {e}")

def save_email_draft_to_word(vendor_name, rfq_id, template_index, df_vendor):
    doc = Document()
    invoice_no = f"INV-{random.randint(1000, 9999)}"

    # Intro text from the chosen template (excluding attachment lines)
    intro_text = EMAIL_TEMPLATES[template_index].format(
        vendor_name=vendor_name,
        rfq_id=rfq_id,
        date=now.strftime('%B %d, %Y'),
        invoice_no=invoice_no
    ).strip()

    # Remove lines that talk about “attached” since we’re including table
    intro_lines = [line for line in intro_text.splitlines() if "attach" not in line.lower()]
    cleaned_intro = "\n".join(intro_lines)

    # Add intro section
    doc.add_paragraph(cleaned_intro)
    doc.add_paragraph("")  # blank line

    # --- Add Vendor RFQ Table Inline ---
    table = doc.add_table(rows=1, cols=len(df_vendor.columns))
    table.style = 'Table Grid'

    # Header
    for i, col_name in enumerate(df_vendor.columns):
        table.cell(0, i).text = str(col_name)

    # Data rows
    for _, row in df_vendor.iterrows():
        cells = table.add_row().cells
        for i, val in enumerate(row):
            cells[i].text = str(val)

    file_path = os.path.join(email_output_dir, f"{sanitized_filename(vendor_name)}.docx")
    doc.save(file_path)
    print(f"📧 Email draft with inline RFQ saved for '{vendor_name}' using template {template_index + 1} at {file_path}")




if __name__ == "__main__":
    # Load master data
    df_master = pd.read_excel(input_file, dtype=str).dropna(subset=['OEM', 'Item Description'])
    df_master['OEM'] = df_master['OEM'].str.strip()
    
    BUYER_REQ_FILE = r"C:\procurement-dashboard-27-02-2026\procurement-dashboard-27-02-2026\app\rfq_folder\Buyer_Requirements_for_RFQ_8f6f5cb7.xlsx"

    # --------------------------------------------------
    # LOAD EXISTING BUYER REQUIREMENTS (MASTER)
    # --------------------------------------------------
    buyer_df = pd.read_excel(BUYER_REQ_FILE)
    # Remaining quantity tracker (global across vendors)
    remaining_qty = {
        row["Part Name"]: int(row["Required Qty"])
        for _, row in buyer_df.iterrows()
    }

    required_cols = {"RFQ ID", "Part Name", "Required Qty"}
    if not required_cols.issubset(buyer_df.columns):
        raise ValueError(
            f"Buyer file must contain columns {required_cols}"
        )

    rfq_id = str(buyer_df["RFQ ID"].iloc[0]).strip()

    print(f"🔑 Using existing RFQ ID: {rfq_id}")

    word_output_dir = word_output_dir + f"/RFQ_ID_{rfq_id}"
    email_output_dir = email_output_dir + f"/RFQ_ID_{rfq_id}"
    image_output_dir = image_output_dir + f"/RFQ_ID_{rfq_id}"
    output_excel = f"Final_data/vendor_excel_docs/RFQ_ID_{rfq_id}/Vendor_RFQs.xlsx"
    buyer_file = f"Final_data/Buyer_Requirements_for_RFQ_{rfq_id}.xlsx"
    po_output_dir = f"Final_data/PurchaseOrders/RFQID{rfq_id}"
    invoice_output_dir = f"Final_data/Invoices/RFQID{rfq_id}"
    os.makedirs(f"Final_data/vendor_excel_docs/RFQ_ID_{rfq_id}", exist_ok=True)
    os.makedirs(word_output_dir, exist_ok=True)
    os.makedirs(email_output_dir, exist_ok=True)
    os.makedirs(image_output_dir, exist_ok=True)

    all_vendors_sorted = sorted(df_master['OEM'].unique())
    vendors_for_word = all_vendors_sorted[:WORD_VENDOR_COUNT]
    vendors_for_image = all_vendors_sorted[WORD_VENDOR_COUNT:WORD_VENDOR_COUNT + IMAGE_VENDOR_COUNT]
    #vendors_for_email = all_vendors_sorted[-EMAIL_VENDOR_COUNT:]
    #vendor_email_template_map = {vendor: idx for idx, vendor in enumerate(vendors_for_email)}

    existing_sheet_names = set()
    all_vendor_dfs = {}
    vendor_word_files = {}
    vendor_image_files = {}

    with pd.ExcelWriter(output_excel, engine='xlsxwriter') as writer:
        for vendor in all_vendors_sorted:
            vendor_items = set(df_master[df_master['OEM'] == vendor]['Item Description'])
            df_vendor = generate_vendor_df(vendor, vendor_items, buyer_df, rfq_id)
            if df_vendor is None:
                continue
            if vendor in vendors_for_word:
                file_path = os.path.join(word_output_dir, f"{sanitized_filename(vendor)}.docx")
                save_vendor_to_word(df_vendor, file_path, vendor)
                vendor_word_files[vendor] = os.path.abspath(file_path)
            elif vendor in vendors_for_image:
                word_path = os.path.join(image_output_dir, f"{sanitized_filename(vendor)}_{rfq_id}.docx")
                pdf_path = os.path.join(image_output_dir, f"{sanitized_filename(vendor)}_{rfq_id}.pdf")
                img_path = os.path.join(image_output_dir, f"{sanitized_filename(vendor)}.png")
                save_vendor_to_image(df_vendor, word_path,pdf_path,img_path, vendor)
                vendor_image_files.setdefault(vendor, []).append(os.path.abspath(img_path))

                '''elif vendor in vendors_for_email:
                save_email_draft_to_word(vendor, rfq_id, vendor_email_template_map[vendor], df_vendor)'''
                """ else:
                sheetname = sanitized_name(vendor, existing_sheet_names)
                df_vendor.to_excel(writer, sheet_name=sheetname, index=False) """
            else:
                sheetname = sanitized_name(vendor, existing_sheet_names)

                # Write vendor name on top
                worksheet = writer.book.add_worksheet(sheetname)
                writer.sheets[sheetname] = worksheet

                worksheet.write(0, 0, f"RFQ From {vendor}")

                # Write dataframe starting from row 2
                df_vendor.to_excel(
                    writer,
                    sheet_name=sheetname,
                    startrow=2,
                    index=False
                )

            all_vendor_dfs[vendor] = df_vendor
    
    for vendor, file_path in vendor_word_files.items():
        body = get_random_email(vendor, rfq_id)
        subject = body.splitlines()[0].replace("Subject:", "").strip()

        send_email(
            to_email="procurement@innodatatics.com",
            subject=subject,
            body=body,
            attachments=[file_path]
        )
    for vendor, image_list in vendor_image_files.items():
        body = get_random_email(vendor, rfq_id)
        subject = body.splitlines()[0].replace("Subject:", "").strip()

        send_email(
            to_email="procurement@innodatatics.com",
            subject=subject,
            body=body,
            attachments=image_list
        )
    
    body = get_random_email("Multiple Vendors", rfq_id)
    subject = body.splitlines()[0].replace("Subject:", "").strip()
    output_excel = os.path.join(BASE_DIR,"Final_data","vendor_excel_docs",f"RFQ_ID_{rfq_id}","Vendor_RFQs.xlsx")

    unfulfilled = {k: v for k, v in remaining_qty.items() if v > 0}

    if unfulfilled:
        raise ValueError(
            f"❌ RFQ generation failed. Unfulfilled items: {unfulfilled}"
        )
    else:
        print("✅ All buyer requirements satisfied exactly.")

    send_email(
        to_email="procurement@innodatatics.com",
        subject=subject,
        body=body,
        attachments=[output_excel]
    )



    print(f"✅ Word RFQs saved for: {vendors_for_word}")
    print(f"✅ RFQ images saved for: {vendors_for_image}")
    #print(f"✅ Email drafts saved for: {vendors_for_email}")
    print(f"✅ Multi-sheet Excel saved -> {output_excel}")



