// app/api/stock/upload/route.ts
import { NextResponse } from "next/server";
import * as fs from "fs";
import * as path from "path";
import * as XLSX from "xlsx";

export const revalidate = 0;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function coerceMonthHeader(k: string): string {
  const s = String(k || "").trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const m = s.match(/\b(20\d{2})[\/\-_ ]?([01]?\d)\b/);
  if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function toNumber(x: any) {
  if (x == null) return 0;
  if (typeof x === "number" && Number.isFinite(x)) return x;
  const m = String(x).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) || 0 : 0;
}
const pick = (headers: string[], ...cands: string[]) => {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const c of cands) { const h = headers.find(x => norm(x) === norm(c)); if (h) return h; }
  for (const c of cands) { const h = headers.find(x => norm(x).includes(norm(c))); if (h) return h; }
  return "";
};

// Identifier columns we keep as-is
const ID_COLS = ["KIT ITEM", "OEM", "Item Code", "Item Description", "Product type", "Vehicle 1"];
const rowKey = (r: any) => ID_COLS.map(c => String(r[c] ?? "").trim()).join("|||");

function normalizeStockRaw(raw: any[]) {
  if (!raw?.length) return { rows: [], monthCols: [] as string[], ids: {} as any };
  const headers = Object.keys(raw[0]);
  const ids = {
    kit: pick(headers, "KIT ITEM","Kit Item","KIT","Vehicle"),
    oem: pick(headers, "OEM","Vendor","vendor","oem"),
    code: pick(headers, "Item Code","itemcode","Item_Code","Code"),
    desc: pick(headers, "Item Description","Description","Item","Name"),
    type: pick(headers, "Product type","producttype","Type"),
    veh1: pick(headers, "Vehicle 1","Vehicle","Kit","KIT","KIT ITEM","Kit Item"),
  };
  const monthCols = headers.filter(h => coerceMonthHeader(h));
  const rows = raw.map(r => {
    const o: any = {
      "KIT ITEM": String(r[ids.kit] ?? "").trim(),
      "OEM": String(r[ids.oem] ?? "").trim(),
      "Item Code": String(r[ids.code] ?? "").trim(),
      "Item Description": String(r[ids.desc] ?? "").trim(),
      "Product type": String(r[ids.type] ?? "").trim(),
      "Vehicle 1": String(r[ids.veh1] ?? "").trim(),
    };
    monthCols.forEach(h => o[h] = toNumber(r[h]));
    return o;
  });
  return { rows, monthCols, ids };
}

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: "file missing" }, { status: 400, headers: { "Cache-Control": "no-store" }});
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const inWb = XLSX.read(buf, { type: "buffer", cellDates: true, cellNF: false, cellText: false });

    // stock sheet from the uploaded file
    const inStockName =
      inWb.SheetNames.find(n => /^stock(s)?$/i.test(n)) ??
      inWb.SheetNames.find(n => /stock/i.test(n)) ??
      inWb.SheetNames[0];
    const inRaw = XLSX.utils.sheet_to_json(inWb.Sheets[inStockName], { defval: null, raw: true });

    const { rows: inc, monthCols } = normalizeStockRaw(inRaw);

    // open/create main stock workbook
    const mainPath = path.join(process.cwd(), "app", "data", "Stock.xlsx");
    const mainWb = fs.existsSync(mainPath)
      ? XLSX.readFile(mainPath, { cellDates: true, cellNF: false, cellText: false })
      : XLSX.utils.book_new();

    const mainSheet = mainWb.SheetNames.find(n => /^stock(s)?$/i.test(n)) ?? "Stock";
    if (!mainWb.Sheets[mainSheet]) {
      const ws = XLSX.utils.aoa_to_sheet([ [...ID_COLS] ]);
      mainWb.Sheets[mainSheet] = ws;
      mainWb.SheetNames.push(mainSheet);
    }

    // read main rows + headers
    const ws = mainWb.Sheets[mainSheet];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][];
    const headers = (aoa[0] as string[]) || [...ID_COLS];
    const mainRows = XLSX.utils.sheet_to_json(ws, { defval: 0, raw: true }) as any[];

    // ensure incoming months exist in header (canonicalized)
    const canon = (h: string) => coerceMonthHeader(h);
    const existingMonths = new Set(headers.map(canon).filter(Boolean));
    const add: string[] = [];
    monthCols.forEach(h => {
      const m = canon(h);
      if (m && !existingMonths.has(m)) { add.push(m); existingMonths.add(m); }
    });
    if (add.length) {
      mainRows.forEach(r => add.forEach(m => r[m] = Number(r[m] ?? 0)));
      add.forEach(m => headers.push(m));
    }

    // upsert (MAX rule per month)
    const idx = new Map<string, any>();
    mainRows.forEach(r => idx.set(rowKey(r), r));

    for (const r of inc) {
      const key = rowKey(r);
      let target = idx.get(key);
      if (!target) {
        target = {} as any;
        ID_COLS.forEach(c => target[c] = r[c] ?? "");
        headers.forEach(h => { if (coerceMonthHeader(h)) target[h] = 0; });
        mainRows.push(target);
        idx.set(key, target);
      }
      monthCols.forEach(h => {
        const m = canon(h);
        if (!m) return;
        const v = toNumber(r[h]);
        target[m] = Math.max(Number(target[m] ?? 0), v);
      });
    }

    // write back
    const out = [headers, ...mainRows.map(r => headers.map(h => r[h] ?? ""))];
    mainWb.Sheets[mainSheet] = XLSX.utils.aoa_to_sheet(out);
    XLSX.writeFile(mainWb, mainPath);

    // span for UI toast
    const months = headers.map(coerceMonthHeader).filter(Boolean).sort();
    const span = months.length ? { first: months[0], last: months[months.length-1], n_months: months.length } : { first: "", last: "", n_months: 0 };

    return NextResponse.json({ ok: true, span }, { headers: { "Cache-Control": "no-store" }});
  } catch (e: any) {
    console.error("stock upload failed", e);
    return NextResponse.json({ ok: false, error: e?.message || String(e) }, { status: 500, headers: { "Cache-Control": "no-store" }});
  }
}
