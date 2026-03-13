import pandas as pd
import random

# Load Excel file
file_path = r"d:\Innodatatics\Intership june\ISB\History - Copy.xlsx"
df = pd.read_excel(file_path, sheet_name="stock")
i = 0
# Loop through each row
for idx, row in df.iterrows():
    # Get month values from columns 5 to 8 (df[5:9])
    month_values = row.iloc[5:9]
    
    # Skip rows with all NaNs
    if month_values.isna().all():
        continue

    min_val = month_values.min()
    max_val = month_values.max()

    # Generate random value between min and max
    random_stock = random.randint(int(min_val), int(max_val))
    
    # Assign to "Current Stock" column
    df.at[idx, "Current Stock"] = random_stock

# Save back to Excel (optional)
df.to_excel(r"d:\Innodatatics\Intership june\ISB\History_updated.xlsx", index=False)
