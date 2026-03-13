import pandas as pd
from .email_listener import (
    fetch_and_process_emails,
    connect_to_inbox,
    SAVE_DIR
)
from .quotation_parser import quotation_parser

from .vendor_selection import (test_rfq_normalization, run_selection)

from .po_generation import (create_and_dispatch_pos)

from .invoice_matching import (invoice_matching)

from pathlib import Path

def main_call():
    try:
        
        # === Step 1: Connect to mailbox and fetch attachments ===
        mail = connect_to_inbox()
        if not mail:
            print("Exiting due to failed email connection.")
            return
        
        attachments_found = fetch_and_process_emails(mail)
        print(f"✅ Step 1/5 --> Downloaded {len(attachments_found)} new attachments to '{SAVE_DIR}'.")
        if not attachments_found:
            print("No new attachments found to process. Exiting.")

        # === Step 2: Load unified quotations from CSV ===
        print("Parsing quotation attachments...")
        quotation_parser()  # Parse all downloaded quotation attachments and update 'quotation_summary.csv' with structured vendor data.
        print("✅ Step 2/5 --> Quotation parsing completed.")

        # # === Step 3: Vendor comparison & selection ===
        print("Running vendor comparision & selection...")
        
        test_rfq_normalization()  # Test RFQ normalization logic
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
        print("✅ Step 3/5 --> Vendor selection completed.")

        # # === Step 4: Generate & dispatch POs ===
        print("Generating and dispatching POs...")
        create_and_dispatch_pos()
        print("✅ Step 4/5 --> PO generation and dispatch completed.")

        # # === Step 5: Invoice matching & logging ===
        print("Running invoice matching and logging...")
        invoice_matching()
        print("✅ Step 5/5 --> Invoice matching and logging completed.")

    finally:
        if 'mail' in locals():
            mail.logout()
            print("✅ Logged out from mailbox.")
        pass


#if __name__ == "__main__":
#   main()