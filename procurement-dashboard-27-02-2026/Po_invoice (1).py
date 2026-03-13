import pandas as pd
import os
from datetime import datetime
from docx import Document
import random

from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Table, TableStyle, Spacer
)
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_CENTER
from reportlab.lib import colors

import smtplib
from email.message import EmailMessage
from pathlib import Path
from reportlab.pdfbase import pdfmetrics


EMAIL_TEMPLATES = [
    """Subject: Invoice Submission – {vendor} – {invoice_no} – RFQ {rfq_id}

Dear Procurement Team,

Please find attached our invoice against RFQ ID {rfq_id}.

Invoice Details:
Vendor: {vendor}
RFQ ID: {rfq_id}
PO ID(s): {po_ids}
Invoice Number: {invoice_no}
Invoice Date: {date}
Total Amount: {total_amount:.2f}

Kindly review and confirm receipt.

Regards,
Accounts Team
""",

    """Subject: Invoice for Processing – RFQ {rfq_id} – {vendor}

Hi Team,

Attached is the invoice raised against RFQ ID {rfq_id}.

Invoice No: {invoice_no}
Vendor: {vendor}
RFQ ID: {rfq_id}
PO ID(s): {po_ids}
Total Amount: {total_amount:.2f}

Please let us know if anything else is required.

Thanks & Regards,
Finance Team
""",

    """Subject: Submission of Invoice – RFQ {rfq_id} – Ref {invoice_no}

Hello,

As discussed, please find the invoice details for RFQ ID {rfq_id}.

Vendor Name: {vendor}
RFQ ID: {rfq_id}
PO ID(s): {po_ids}
Invoice Number: {invoice_no}
Date: {date}
Invoice Value: {total_amount:.2f}

Awaiting your confirmation.

Best Regards,
Billing Desk
""",

    """Subject: Invoice – {vendor} – RFQ {rfq_id}

Dear Sir/Madam,

We are submitting our invoice with reference to RFQ ID {rfq_id}.

Summary:
Vendor: {vendor}
RFQ ID: {rfq_id}
PO ID(s): {po_ids}
Invoice No: {invoice_no}
Invoice Date: {date}
Total Payable: {total_amount:.2f}

Please acknowledge receipt.

Sincerely,
Accounts Department
""",

    """Subject: Invoice Document – RFQ {rfq_id} – {vendor}

Dear Team,

Please find attached the invoice raised against RFQ ID {rfq_id}.

Invoice Information:
Vendor: {vendor}
RFQ ID: {rfq_id}
PO ID(s): {po_ids}
Invoice Number: {invoice_no}
Total Amount: {total_amount:.2f}
Date: {date}

Looking forward to your confirmation.

Warm regards,
Finance & Accounts
"""
]

def cleanup_invoice_output_dir(directory):
    for filename in os.listdir(directory):
        file_path = os.path.join(directory, filename)
        try:
            if os.path.isfile(file_path):
                os.remove(file_path)
                print(f"🧹 Deleted: {filename}")
        except Exception as e:
            print(f"⚠️ Failed to delete {filename}: {e}")


def cleanup_non_pdf_files(file_paths):
    for file_path in file_paths:
        try:
            if os.path.exists(file_path):
                os.remove(file_path)
                print(f"🧹 Deleted: {os.path.basename(file_path)}")
        except Exception as e:
            print(f"⚠️ Could not delete {file_path}: {e}")

def send_invoice_email(
    to_emails,
    vendor,
    invoice_no,
    rfq_id,
    po_ids,
    total_amount,
    attachments,
    template_index=None,
    cc_emails=None,
    smtp_server="smtp.gmail.com",
    smtp_port=587,
    sender_email=None,
    sender_password=None
):
    """
    Sends invoice email with selected template and attachments
    """

    if template_index is None:
        template_index = random.randint(0, len(EMAIL_TEMPLATES) - 1)

    email_body = EMAIL_TEMPLATES[template_index].format(
        vendor=vendor,
        invoice_no=invoice_no,
        rfq_id=rfq_id,
        po_ids=po_ids,
        total_amount=total_amount,
        date=datetime.now().strftime("%d-%m-%Y")
    )

    # ---- Extract subject ----
    subject_line, body = email_body.split("\n", 1)
    subject = subject_line.replace("Subject:", "").strip()

    msg = EmailMessage()
    msg["From"] = sender_email
    msg["To"] = ", ".join(to_emails)
    msg["Subject"] = subject

    """ f cc_emails:
        msg["Cc"] = ", ".join(cc_emails) """

    msg.set_content(body.strip())

    # ---- Attach files ----
    for file_path in attachments:
        file_path = Path(file_path)
        with open(file_path, "rb") as f:
            msg.add_attachment(
                f.read(),
                maintype="application",
                subtype="octet-stream",
                filename=file_path.name
            )

    # ---- Send mail ----
    with smtplib.SMTP(smtp_server, smtp_port) as server:
        server.starttls()
        server.login(sender_email, sender_password)
        server.send_message(msg)

    print(f"📧 Email sent to {to_emails} for {vendor}")



def generate_invoice_email_draft(
    vendor,
    invoice_no,
    rfq_id,
    po_ids,
    total_amount,
    output_dir,
    template_index=None
):
    doc = Document()

    if template_index is None:
        template_index = random.randint(0, len(EMAIL_TEMPLATES) - 1)

    email_text = EMAIL_TEMPLATES[template_index].format(
        vendor=vendor,
        invoice_no=invoice_no,
        rfq_id=rfq_id,
        po_ids=po_ids,
        total_amount=total_amount,
        date=datetime.now().strftime("%d-%m-%Y")
    )

    for line in email_text.strip().split("\n"):
        doc.add_paragraph(line)

    file_path = os.path.join(
        output_dir,
        f"Invoice_Email_{vendor.replace(' ', '_')}.docx"
    )

    doc.save(file_path)


def draw_invoice_header(canvas, doc):
    vendor_clean = vendor.replace("\n", " ").strip()
    title_text = f"INVOICE for {vendor_clean}"

    page_width, page_height = A4
    max_width = page_width - 80  # respect margins

    font_name = "Helvetica-Bold"
    font_size = 18

    # 🔥 Auto-shrink font until it fits in ONE line
    while pdfmetrics.stringWidth(title_text, font_name, font_size) > max_width:
        font_size -= 1
        if font_size < 8:
            break

    canvas.setFont(font_name, font_size)
    canvas.drawCentredString(
        page_width / 2,
        page_height - 50,
        title_text
    )


def generate_invoice_pdf(
    vendor,
    vendor_df,
    invoice_no,
    rfq_id,
    po_ids,
    total_amount,
    output_path
):


    doc = SimpleDocTemplate(
        output_path,
        pagesize=A4,
        leftMargin=40,
        rightMargin=40,
        topMargin=40,
        bottomMargin=40
    )

    styles = getSampleStyleSheet()
    item_style = ParagraphStyle(
    "ItemStyle",
    parent=styles["Normal"],
    wordWrap="CJK",
    fontSize=9
    )
    elements = []
    elements.append(Spacer(1, 10))
    elements.append(
        Paragraph(f"<b>RFQ ID:</b> {rfq_id}", styles["Normal"])
    )
    elements.append(
        Paragraph(f"<b>PO ID(s):</b> {po_ids}", styles["Normal"])
    )
    elements.append(Spacer(1, 15))

    elements.append(
    Paragraph(f"<b>Invoice Number:</b> {invoice_no}", styles["Normal"])
    )
    elements.append(
        Paragraph(
            f"<b>Invoice Date:</b> {datetime.now().strftime('%d-%m-%Y')}",
            styles["Normal"]
        )
    )
    elements.append(Spacer(1, 10))

    # -------- TABLE HEADER --------
    table_data = [
        ["Item", "Qty", "Unit Price", "Total"]
    ]

    # -------- TABLE ROWS --------
    for _, row in vendor_df.iterrows():

        item_text = Paragraph(str(row[DESC_COL]), item_style)

        table_data.append([
            item_text,
            f"{row[QTY_COL]:.0f}",
            f"{row[PRICE_COL]:.2f}",
            f"{row['LINE_TOTAL']:.2f}"
        ])
        

    # -------- GRAND TOTAL ROW --------
    table_data.append([
        "Grand Total",
        "",
        "",
        f"{total_amount:.2f}"
    ])

    table = Table(
        table_data,
        colWidths=[220, 60, 90, 90]
    )

    table.setStyle(TableStyle([
    ("GRID", (0,0), (-1,-1), 0.8, colors.black),

    ("FONT", (0,0), (-1,0), "Helvetica-Bold"),
    ("BACKGROUND", (0,0), (-1,0), colors.whitesmoke),

    ("ALIGN", (1,1), (-1,-2), "RIGHT"),
    ("ALIGN", (1,-1), (-1,-1), "RIGHT"),

    ("VALIGN", (0,0), (-1,-1), "MIDDLE"),

    ("LEFTPADDING", (0,0), (-1,-1), 6),
    ("RIGHTPADDING", (0,0), (-1,-1), 6),

    ("FONT", (0,-1), (-1,-1), "Helvetica-Bold"),
    ("SPAN", (0,-1), (2,-1)),
    ]))

    elements.append(table)
    doc.build(elements, onFirstPage=draw_invoice_header)

    #doc.build(elements)




def find_col(df, keywords):
    for c in df.columns:
        cl = c.lower()
        if any(k in cl for k in keywords):
            return c
    raise ValueError(f"No column found for {keywords}")




# ==============================
# CONFIG
# ==============================

PO_LOG_FILE = r"C:\procurement-dashboard-27-02-2026\procurement-dashboard-27-02-2026\app\log_folder\po_log.xlsx"
INVOICE_OUTPUT_DIR = r"C:\procurement-dashboard-27-02-2026\procurement-dashboard-27-02-2026\app\invoice"

os.makedirs(INVOICE_OUTPUT_DIR, exist_ok=True)

# ==============================
# LOAD PO LOG
# ==============================
po_df = pd.read_excel(PO_LOG_FILE)



# ---- normalize column names (safe) ----
po_df.columns = po_df.columns.str.strip()



# CHANGE THESE IF YOUR COLUMN NAMES DIFFER
""" VENDOR_COL = "Vendor"
PO_ID_COL = "PO ID"
DESC_COL = "Item Description"
QTY_COL = "Quantity"
PRICE_COL = "Unit Price" """

VENDOR_COL = find_col(po_df, ["vendor", "supplier"])
PO_ID_COL  = find_col(po_df, ["po"])
DESC_COL   = find_col(po_df, ["desc", "item"])
QTY_COL    = find_col(po_df, ["qty", "quantity"])
PRICE_COL  = find_col(po_df, ["unit price", "price", "rate", "cost"])
RFQ_COL = find_col(po_df, ["rfq"])
TOTAL_COL = "Total Value"

if TOTAL_COL not in po_df.columns:
    raise ValueError("Column 'Total Value' not found in po_log_updated.xlsx")

# ==============================
# ASK RFQ ID TO PROCESS
# ==============================

input_rfq_id = input("🔎 Enter RFQ ID to process invoices for: ").strip()

if not input_rfq_id:
    raise ValueError("RFQ ID cannot be empty")

# Filter only the required RFQ
po_df = po_df[po_df[RFQ_COL].astype(str) == input_rfq_id]

if po_df.empty:
    print(f"⚠️ No records found for RFQ ID: {input_rfq_id}")
    exit(0)

print(f"✅ Processing invoices ONLY for RFQ ID: {input_rfq_id}")

# ==============================
# DERIVED FIELDS
# ==============================
#po_df["Total Price"] = po_df[QTY_COL] * po_df[PRICE_COL]
po_df["LINE_TOTAL"] = po_df[TOTAL_COL]


# ==============================
# GENERATE INVOICES (ONE PER VENDOR)
# ==============================
for vendor, vendor_df in po_df.groupby(VENDOR_COL):

    invoice_no = f"INV-{vendor[:5].upper()}-{datetime.now().strftime('%Y%m%d%H%M')}"
    #total_amount = round(vendor_df["Total Price"].sum(), 2)
    total_amount = round(vendor_df["LINE_TOTAL"].sum(), 2)
    print(f"Generating invoice for {vendor} - Total: {total_amount:.2f}")
    safe_vendor = vendor.replace(" ", "_")

    # ---------- EXCEL ----------
    excel_file = os.path.join(
        INVOICE_OUTPUT_DIR,
        f"Invoice_{safe_vendor}.xlsx"
    )

    with pd.ExcelWriter(excel_file, engine="xlsxwriter") as writer:
        vendor_df[
            [PO_ID_COL, DESC_COL, QTY_COL, PRICE_COL, TOTAL_COL]
        ].to_excel(writer, sheet_name="Invoice Details", index=False)

        summary_df = pd.DataFrame({
            "Invoice Number": [invoice_no],
            "Vendor": [vendor],
            "Invoice Date": [datetime.now().strftime("%Y-%m-%d")],
            "Total Amount": [total_amount]
        })
        summary_df.to_excel(writer, sheet_name="Summary", index=False)

    # ---------- PDF ----------
    pdf_file = os.path.join(
    INVOICE_OUTPUT_DIR,
    f"Invoice_{vendor.replace(' ', '_')}.pdf"
    )
    rfq_id = str(vendor_df[RFQ_COL].iloc[0])
    po_ids = sorted(
    vendor_df[PO_ID_COL]
    .astype(str)
    .dropna()
    .unique()
    )

    po_id_text = ", ".join(po_ids)

    generate_invoice_pdf(
    vendor=vendor,
    vendor_df=vendor_df,
    invoice_no=invoice_no,
    rfq_id=rfq_id,
    po_ids=po_id_text,
    total_amount=total_amount,
    output_path=pdf_file
    )



        # ---------- EMAIL DRAFT ----------
    generate_invoice_email_draft(
        vendor=vendor,
        invoice_no=invoice_no,
        rfq_id=rfq_id,
        po_ids=po_id_text,
        total_amount=total_amount,
        output_dir=INVOICE_OUTPUT_DIR
    )


    # ---------- SEND EMAIL ----------
    send_invoice_email(
        to_emails=["procurement@innodatatics.com"],   # can be vendor-specific
        cc_emails=["finance@company.com"],
        vendor=vendor,
        invoice_no=invoice_no,
        rfq_id=rfq_id,
        po_ids=po_id_text,
        total_amount=total_amount,
        attachments=[pdf_file],
        sender_email="procurement@innodatatics.com",
        sender_password="hrnm jxhn wunh kybp"   # use app password, not real pwd
    )

    print(f"✅ Invoice generated (Excel + PDF) for {vendor}")

# ---------- CLEANUP (keep only PDF) ----------
""" cleanup_non_pdf_files([
    excel_file,
    os.path.join(
        INVOICE_OUTPUT_DIR,
        f"Invoice_Email_{vendor.replace(' ', '_')}.docx"
    )
]) """
cleanup_invoice_output_dir(INVOICE_OUTPUT_DIR)
print("🧹 Cleanup completed. Only PDF invoices retained.")