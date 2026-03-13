// app/api/stock/route.ts
import { NextResponse } from "next/server";
import * as fs from "fs";
import * as path from "path";
import * as XLSX from "xlsx";

export const revalidate = 0;
export const dynamic = "force-dynamic";
export const runtime = "nodejs"; 

type StockRow = {
  month: string;      // YYYY-MM
  itemCode: string;
  productType: string;
  vehicle: string;
  itemDesc: string;
  stock: number;
};

function coerceMonth(value: any): string {
  if (value == null && value !== 0) return "";

  if (value instanceof Date && !isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
  }

  const s = String(value).trim();
  const m1 = s.match(/\b(20\d{2})[-/_ ]?([01]?\d)\b/);
  if (m1) return `${m1[1]}-${String(Number(m1[2])).padStart(2, "0")}`;

  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  return "";
}

function toNumber(x: any) {
  if (x == null) return 0;
  if (typeof x === "number" && Number.isFinite(x)) return x;
  const v = String(x).replace(/,/g, "").trim();
  const m = v.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) || 0 : 0;
}

export async function GET() {
  try {
    const filePath = path.join(process.cwd(), "app", "data", "Stock.xlsx");
    if (!fs.existsSync(filePath)) {
      return NextResponse.json(
        { rows: [], meta: { ok: true, reason: "missing file" } },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const wb = XLSX.readFile(filePath, { cellDates: true, cellNF: false, cellText: false });

    // Prefer exact "Stock" / "Stocks" else any sheet containing "stock"
    const sheetName =
      wb.SheetNames.find((n) => /^stock(s)?$/i.test(n)) ??
      wb.SheetNames.find((n) => /stock/i.test(n)) ??
      wb.SheetNames[0];

    if (!sheetName) {
      return NextResponse.json(
        { rows: [], meta: { ok: true, reason: "no stock sheet" } },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const ws = wb.Sheets[sheetName];
    const raw: any[] = XLSX.utils.sheet_to_json(ws, { defval: null, raw: true });
    if (!raw.length) {
      return NextResponse.json(
        { rows: [], meta: { ok: true, reason: "empty sheet" } },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // Resolve header names (case/space/underscore insensitive)
    const headers = Object.keys(raw[0] || {});
    const pick = (...cands: string[]) => {
      const norm = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      for (const c of cands) {
        const hit = headers.find((h) => norm(h) === norm(c));
        if (hit) return hit;
      }
      for (const c of cands) {
        const hit = headers.find((h) => norm(h).includes(norm(c)));
        if (hit) return hit;
      }
      return "";
    };

    const colMonth = pick("Month", "Date", "month", "date");
    const colItem  = pick("Item Code", "itemcode", "Item_Code", "Code");
    const colType  = pick("Product type", "producttype", "Type");
    const colVeh   = pick("KIT ITEM", "KIT", "Vehicle", "Kit Item");
    const colDesc  = pick("Item Description", "Description", "Item", "Name");
    const colStock = pick("Stock", "Qty", "Quantity", "Inventory", "Volume");

    if (!colMonth || !colStock) {
      return NextResponse.json(
        { rows: [], meta: { ok: false, reason: "missing required headers", colMonth, colStock } },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // Build long rows
    const rows: StockRow[] = raw
      .map((r) => {
        const month = coerceMonth(r[colMonth]);
        if (!month) return null;
        return {
          month,
          itemCode: String(r[colItem] ?? "").trim(),
          productType: String(r[colType] ?? "").trim(),
          vehicle: String(r[colVeh] ?? "").trim(),
          itemDesc: String(r[colDesc] ?? "").trim(),
          stock: toNumber(r[colStock]),
        } as StockRow;
      })
      .filter(Boolean) as StockRow[];

    return NextResponse.json(
      { rows, meta: { ok: true, sheet: sheetName } },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    console.error("Stock API error:", err);
    return NextResponse.json(
      { rows: [], meta: { ok: false, error: String(err?.message || err) } },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
