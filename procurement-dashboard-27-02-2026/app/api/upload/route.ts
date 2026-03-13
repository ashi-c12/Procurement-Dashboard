// app/api/upload/route.ts
import { NextResponse } from "next/server";
import * as path from "path";
import * as fs from "fs";
import * as XLSX from "xlsx";

export const revalidate = 0;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// ---- helpers (month/headers/merge) ----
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
function pick(headers: string[], ...cands: string[]) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const c of cands) { const hit = headers.find(h => norm(h) === norm(c)); if (hit) return hit; }
  for (const c of cands) { const hit = headers.find(h => norm(h).includes(norm(c))); if (hit) return hit; }
  return "";
}

// Canonical ID columns (adjust if your file uses different identifiers)
const ID_COLS = ["KIT ITEM","OEM","Item Code","Item Description","Product type","Vehicle 1"];
const rowKey = (r: any) => ID_COLS.map(c => String(r[c] ?? "").trim()).join("|||");

function normalizeTable(raw: any[]) {
  if (!raw?.length) return { rows: [], monthCols: [] as string[] };
  const headers = Object.keys(raw[0]);
  const mapId: Record<string,string> = {
    "KIT ITEM": pick(headers, "KIT ITEM","Kit Item","KIT","Vehicle","Kit"),
    "OEM": pick(headers, "OEM","Vendor","vendor","oem"),
    "Item Code": pick(headers, "Item Code","itemcode","Item_Code","Code"),
    "Item Description": pick(headers, "Item Description","Description","Item","Name"),
    "Product type": pick(headers, "Product type","producttype","Type"),
    "Vehicle 1": pick(headers, "Vehicle 1","Vehicle","Kit","KIT","KIT ITEM","Kit Item"),
  };
  const monthCols = headers.filter(h => coerceMonthHeader(h));
  const rows = raw.map(r => {
    const base: any = {};
    ID_COLS.forEach(c => base[c] = String(r[mapId[c]] ?? "").trim());
    monthCols.forEach(h => base[h] = toNumber(r[h]));
    return base;
  });
  return { rows, monthCols };
}

function upsertTable(mainRows: any[], mainHeaders: string[], incoming: any[], incomingMonthCols: string[]) {
  const monthCanon = new Map<string,string>();
  incomingMonthCols.forEach(h => monthCanon.set(h, coerceMonthHeader(h)));

  const existingMonths = new Set(mainHeaders.filter(h => coerceMonthHeader(h)).map(coerceMonthHeader));
  const toAdd: string[] = [];
  for (const [,canon] of monthCanon) if (canon && !existingMonths.has(canon)) { toAdd.push(canon); existingMonths.add(canon); }

  if (toAdd.length) {
    mainRows.forEach(r => toAdd.forEach(m => r[m] = Number(r[m] ?? 0)));
    toAdd.forEach(m => mainHeaders.push(m));
  }

  const idx = new Map<string, any>();
  mainRows.forEach(r => idx.set(rowKey(r), r));

  for (const r of incoming) {
    const key = rowKey(r);
    let target = idx.get(key);
    if (!target) {
      target = {} as any;
      ID_COLS.forEach(c => target[c] = r[c] ?? "");
      mainHeaders.filter(h => coerceMonthHeader(h)).forEach(h => target[h] = 0);
      mainRows.push(target);
      idx.set(key, target);
    }
    for (const rawM of incomingMonthCols) {
      const canon = monthCanon.get(rawM)!;
      const val = toNumber(r[rawM]);
      if (canon) target[canon] = Math.max(Number(target[canon] ?? 0), val); // MAX rule
    }
  }
  return { rows: mainRows, headers: mainHeaders };
}

const aoaToSheet = (aoa: any[][]) => XLSX.utils.aoa_to_sheet(aoa);
const sheetToAoa = (ws: XLSX.WorkSheet) => XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][];

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "file missing" }, { status: 400, headers: { "Cache-Control": "no-store" } });

    const buf = Buffer.from(await file.arrayBuffer());
    const inWb = XLSX.read(buf, { type: "buffer", cellDates: true, cellNF: false, cellText: false });

    const mainPath = path.join(process.cwd(), "app", "data", "History.xlsx");
    const mainWb = fs.existsSync(mainPath)
      ? XLSX.readFile(mainPath, { cellDates: true, cellNF: false, cellText: false })
      : XLSX.utils.book_new();

    // ---------- Procurement ----------
    const inProc =
      inWb.SheetNames.find(n => /procurementdata/i.test(n)) ??
      inWb.SheetNames.find(n => /procurement/i.test(n));
    if (inProc) {
      const raw = XLSX.utils.sheet_to_json(inWb.Sheets[inProc], { defval: null, raw: true });
      const { rows: inc, monthCols } = normalizeTable(raw);

      const mainProc =
        mainWb.SheetNames.find(n => /procurementdata/i.test(n)) ??
        mainWb.SheetNames.find(n => /procurement/i.test(n)) ??
        "ProcurementData";

      if (!mainWb.Sheets[mainProc]) {
        mainWb.Sheets[mainProc] = aoaToSheet([ [...ID_COLS] ]);
        if (!mainWb.SheetNames.includes(mainProc)) mainWb.SheetNames.push(mainProc);
      }

      const aoa = sheetToAoa(mainWb.Sheets[mainProc]);
      const headers = (aoa[0] as string[]) || [...ID_COLS];
      const mainRows = XLSX.utils.sheet_to_json(mainWb.Sheets[mainProc], { defval: 0, raw: true }) as any[];

      const { rows, headers: newHeaders } = upsertTable(mainRows, [...headers], inc, monthCols);
      const out = [newHeaders, ...rows.map(r => newHeaders.map(h => r[h] ?? ""))];
      mainWb.Sheets[mainProc] = aoaToSheet(out);
    }

    // ---------- Stock (optional) ----------
    const inStock =
      inWb.SheetNames.find(n => /^stock(s)?$/i.test(n)) ??
      inWb.SheetNames.find(n => /stock/i.test(n));
    if (inStock) {
      const raw = XLSX.utils.sheet_to_json(inWb.Sheets[inStock], { defval: null, raw: true });
      const { rows: inc, monthCols } = normalizeTable(raw);

      const mainStock =
        mainWb.SheetNames.find(n => /^stock(s)?$/i.test(n)) ??
        mainWb.SheetNames.find(n => /stock/i.test(n)) ??
        "Stock";

      if (!mainWb.Sheets[mainStock]) {
        mainWb.Sheets[mainStock] = aoaToSheet([ [...ID_COLS] ]);
        if (!mainWb.SheetNames.includes(mainStock)) mainWb.SheetNames.push(mainStock);
      }

      const aoa = sheetToAoa(mainWb.Sheets[mainStock]);
      const headers = (aoa[0] as string[]) || [...ID_COLS];
      const mainRows = XLSX.utils.sheet_to_json(mainWb.Sheets[mainStock], { defval: 0, raw: true }) as any[];

      const { rows, headers: newHeaders } = upsertTable(mainRows, [...headers], inc, monthCols);
      const out = [newHeaders, ...rows.map(r => newHeaders.map(h => r[h] ?? ""))];
      mainWb.Sheets[mainStock] = aoaToSheet(out);
    }

    // Save workbook
    XLSX.writeFile(mainWb, mainPath);

    // span meta
    const months = new Set<string>();
    mainWb.SheetNames.forEach(sn => {
      const aoa = sheetToAoa(mainWb.Sheets[sn]);
      const headers = (aoa[0] as string[]) || [];
      headers.forEach(h => { const m = coerceMonthHeader(h); if (m) months.add(m); });
    });
    const arr = Array.from(months).sort();
    const span = arr.length ? { first: arr[0], last: arr[arr.length - 1], n_months: arr.length } : { first: "", last: "", n_months: 0 };

    return NextResponse.json({ ok: true, span }, { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    console.error("upload merge failed", e);
    return NextResponse.json({ ok: false, error: e?.message || String(e) }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
