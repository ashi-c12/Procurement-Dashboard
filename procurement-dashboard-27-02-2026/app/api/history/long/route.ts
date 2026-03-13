// app/api/history/long/route.ts
import { NextResponse } from "next/server";
import * as fs from "fs";
import * as path from "path";
import * as XLSX from "xlsx";

export const revalidate = 0;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type LongRow = {
  month: string;
  itemCode: string;
  productType: string;
  vendor: string;
  vehicle: string;
  itemDesc: string;
  procurement: number;
  stock: number;
};

function coerceMonthHeader(k: string): string {
  const s = String(k || "").trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const m = s.match(/\b(20\d{2})[\/\-_ ]?([01]?\d)\b/);
  if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
const toNumber = (x: any) => {
  if (x == null) return 0;
  if (typeof x === "number" && Number.isFinite(x)) return x;
  const m = String(x).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) || 0 : 0;
};
const pick = (headers: string[], ...cands: string[]) => {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const c of cands) { const hit = headers.find(h => norm(h) === norm(c)); if (hit) return hit; }
  for (const c of cands) { const hit = headers.find(h => norm(h).includes(norm(c))); if (hit) return hit; }
  return "";
};

function wideToLong(raw: any[], idMap: any, valueField: "procurement" | "stock") {
  if (!raw?.length) return [] as LongRow[];
  const headers = Object.keys(raw[0] || {});
  const months = headers.filter(h => coerceMonthHeader(h));
  const out: LongRow[] = [];
  for (const r of raw) {
    const base = {
      itemCode:    String(r[idMap.code] ?? "").trim(),
      itemDesc:    String(r[idMap.itemDesc] ?? "").trim(),
      productType: String(r[idMap.prodType] ?? "").trim(),
      vehicle:     String(r[idMap.vehicle] ?? "").trim(),
      vendor:      String(r[idMap.vendor] ?? "").trim(),
    };
    for (const mh of months) {
      const m = coerceMonthHeader(mh);
      if (!m) continue;
      const v = toNumber(r[mh]);
      out.push({
        month: m, ...base,
        procurement: valueField === "procurement" ? v : 0,
        stock:       valueField === "stock" ? v : 0,
      });
    }
  }
  return out;
}

export async function GET() {
  try {
    const filePath = path.join(process.cwd(), "app", "data", "History.xlsx");
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ ok: true, rows: [] }, { headers: { "Cache-Control": "no-store" } });
    }

    const wb = XLSX.readFile(filePath, { cellDates: true, cellNF: false, cellText: false });
    const names = wb.SheetNames;

    const shP = wb.Sheets[
      names.find(n => /procurementdata/i.test(n)) ??
      names.find(n => /procurement/i.test(n)) ??
      names[0]
    ];
    const shS = wb.Sheets[
      names.find(n => /^stock(s)?$/i.test(n)) ??
      names.find(n => /stock/i.test(n)) ?? ""
    ];

    const procRaw = shP ? XLSX.utils.sheet_to_json(shP, { defval: null, raw: true }) : [];
    const stockRaw = shS ? XLSX.utils.sheet_to_json(shS, { defval: null, raw: true }) : [];

    const PH = Object.keys(procRaw[0] || {}); const p = (...k: string[]) => pick(PH, ...k);
    const SH = Object.keys(stockRaw[0] || {}); const s = (...k: string[]) => pick(SH, ...k);

    const procLong = wideToLong(procRaw, {
      code: p("Item Code","itemcode","Item_Code","Code"),
      itemDesc: p("Item Description","Description","Item","Name"),
      prodType: p("Product type","producttype","Type"),
      vehicle: p("Vehicle 1","Vehicle","Kit","KIT","KIT ITEM","Kit Item"),
      vendor: p("OEM","Vendor","vendor","oem"),
    }, "procurement");

    const stockLong = wideToLong(stockRaw, {
      code: s("Item Code","itemcode","Item_Code","Code"),
      itemDesc: s("Item Description","Description","Item","Name"),
      prodType: s("Product type","producttype","Type"),
      vehicle: s("Vehicle 1","Vehicle","Kit","KIT","KIT ITEM","Kit Item"),
      vendor: s("OEM","Vendor","vendor","oem"),
    }, "stock");

    const key5 = (d: any) => [d.month, d.itemCode, d.itemDesc, d.productType, d.vehicle].join("|||");
    const merged = new Map<string, LongRow>();
    for (const r of procLong) merged.set(key5(r), r);
    for (const r of stockLong) {
      const k = key5(r);
      const prev = merged.get(k);
      if (!prev) merged.set(k, r);
      else prev.stock = Math.max(prev.stock, r.stock);
    }

    return NextResponse.json({ ok: true, rows: Array.from(merged.values()) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    console.error("history/long error", e);
    return NextResponse.json({ ok: false, rows: [], error: e?.message || String(e) }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
