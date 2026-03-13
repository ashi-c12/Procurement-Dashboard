// src/Backend/api.ts
import * as XLSX from "xlsx";

/* ---------------------- env helper (Vite + Next safe) ---------------------- */
function readApiBase(): string {
  // Vite
  const viteBase =
    typeof import.meta !== "undefined" &&
    (import.meta as any)?.env?.VITE_API_BASE;

  // Next (SSR or dev tools)
  const nextBase =
    typeof process !== "undefined" &&
    (process as any)?.env?.NEXT_PUBLIC_API_BASE;

  const base = (viteBase || nextBase || "").trim();
  return base; 
}

const API_BASE = readApiBase();
const apiURL = (path: string) => (API_BASE ? `${API_BASE}${path}` : path);
const cacheBust = (url: string) => `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;

async function jsonSafe(r: Response) {
  try { return await r.json(); } catch { return {}; }
}

/* ------------------------------ types -------------------------------------- */
export type ForecastParams = {
  oem?: string;
  kit?: string;
  item_code?: string;
  months?: number;
  overall_by_item_code?: boolean;
  from_start?: boolean;
};

export type StockRow = {
  month: string;
  itemCode: string;
  productType: string;
  vehicle: string;
  itemDesc: string;
  stock: number;
  vendor?: string;
};

/* ------------------------- helpers for stock XLSX -------------------------- */
const coerceMonth = (value: any): string => {
  if (value == null && value !== 0) return "";
  if (value instanceof Date && !isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
  }
  const s = String(value).trim();
  const m1 = s.match(/(20\d{2})[-/_ ]?([01]?\d)\b/);
  if (m1) return `${m1[1]}-${String(Number(m1[2])).padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(d as unknown as number)
    ? ""
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

const toNumber = (x: any) => {
  if (x == null) return 0;
  if (typeof x === "number" && Number.isFinite(x)) return x;
  const v = String(x).replace(/,/g, "").trim();
  const m = v.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) || 0 : 0;
};

function pickHeader(headers: string[], ...cands: string[]) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const c of cands) {
    const hit = headers.find((h) => norm(h) === norm(c));
    if (hit) return hit;
  }
  for (const c of cands) {
    const hit = headers.find((h) => norm(h).includes(norm(c)));
    if (hit) return hit;
  }
  return "";
}

export function broadcastMeta(meta: any) {
  window.dispatchEvent(new CustomEvent("meta:updated", { detail: meta }));
}

/* ------------------------------- API calls --------------------------------- */
// Forecasts (auto-train on first 404)
export async function apiForecasts(params: ForecastParams) {
  const q = new URLSearchParams();
  if (params.oem) q.set("oem", params.oem);
  if (params.kit) q.set("kit", params.kit);
  if (params.item_code) q.set("item_code", params.item_code);
  if (params.months != null) q.set("months", String(params.months));
  if (params.overall_by_item_code) q.set("overall_by_item_code", "true");
  if (params.from_start) q.set("from_start", "true");

  //  relative (Next) then BASE (FastAPI)
  let r = await fetch(`/api/forecasts?${q.toString()}`);
  if (!r.ok) r = await fetch(apiURL(`/api/forecasts?${q.toString()}`));

  if (r.status === 404) {
    // train once, then retry both
    let t = await fetch(`/api/train`, { method: "POST" });
    if (!t.ok) t = await fetch(apiURL(`/api/train`), { method: "POST" });
    if (!t.ok) throw new Error(`Train failed (${t.status})`);
    r = await fetch(`/api/forecasts?${q.toString()}`);
    if (!r.ok) r = await fetch(apiURL(`/api/forecasts?${q.toString()}`));
  }

  if (!r.ok) {
    const j = await jsonSafe(r);
    throw new Error(j?.error || `Fetch forecasts failed (${r.status})`);
  }
  return r.json();
}

// Discrepancies
export async function apiDiscrepancies(start?: string, end?: string) {
  const p = new URLSearchParams();
  if (start) p.set("start", start);
  if (end) p.set("end", end);

  let r = await fetch(cacheBust(`/api/discrepancies?${p.toString()}`));
  if (!r.ok) r = await fetch(cacheBust(apiURL(`/api/discrepancies?${p.toString()}`)));

  if (!r.ok) throw new Error(`discrepancies api failed: ${r.status}`);
  return r.json();
}

// Train
export async function apiTrain() {
  let r = await fetch(`/api/train`, { method: "POST" });
  if (!r.ok) r = await fetch(apiURL(`/api/train`), { method: "POST" });
  if (!r.ok) throw new Error(`Train failed (${r.status})`);
  return r.json();
}

// History (long) — safe
export async function apiHistoryLong(): Promise<{ ok?: boolean; rows: any[] }> {
  try {
    let r = await fetch(cacheBust(`/api/history/long`), { cache: "no-store" });
    if (!r.ok) r = await fetch(cacheBust(apiURL(`/api/history/long`)), { cache: "no-store" });
    const j = await jsonSafe(r);
    return r.ok ? j : { ok: false, rows: [] };
  } catch {
    return { ok: false, rows: [] };
  }
}

// History Meta — safe
export async function apiMeta(): Promise<{ ok?: boolean; span?: any; error?: any; headers?: any }> {
  try {
    let r = await fetch(cacheBust(`/api/history/meta`), { cache: "no-store" });
    if (!r.ok) r = await fetch(cacheBust(apiURL(`/api/history/meta`)), { cache: "no-store" });
    const j = await jsonSafe(r);
    if (r.ok) return j;
    // surface error details from backend 400
    return { ok: false, ...j };
  } catch (e: any) {
    return { ok: false, span: { first: "", last: "", n_months: 0 }, error: e?.message };
  }
}


export async function apiUploadStock(file: File, signal?: AbortSignal) {
  const fd = new FormData();
  fd.append("file", file);
  let r = await fetch(`/api/stock/upload`, { method: "POST", body: fd, signal });
  if (!r.ok) r = await fetch(`${readApiBase()}/api/stock/upload`, { method: "POST", body: fd, signal });
  if (!r.ok) throw new Error(`stock upload failed: ${r.status}`);
  return r.json();
}

export async function apiHistoryMeta() {
  const j = await apiMeta();
  if (!j?.ok) throw new Error("meta failed");
  return j;
}

// Upload (tries both)
export async function apiUpload(file: File) {
  const fd = new FormData();
  fd.append("file", file);

  let r = await fetch(`/api/upload`, { method: "POST", body: fd });
  if (!r.ok) r = await fetch(apiURL(`/api/upload`), { method: "POST", body: fd });

  if (!r.ok) throw new Error(`Upload failed (${r.status})`);
  return r.json();
}

export async function apiUploadTrainAndMeta(file: File) {
  const uploadRes = await apiUpload(file);
  await apiTrain();
  const meta = await apiMeta();

  // send upload email notification
  try {
    const when = new Date().toLocaleString();
    const filename = file.name;
    await apiNotifyUploadEmail({
      filename,
      note: "A new procurement history file was uploaded and training completed.",
      when,
    });
  } catch (err) {
    console.error("Upload notify email failed:", err);
  }

  return { upload: uploadRes, meta };
}

/* ------------------------------- Stock ------------------------------------- */
async function parseStockFromPublicExcel(): Promise<{ rows: StockRow[]; meta?: any }> {
  const res = await fetch(cacheBust(`/data/History.xlsx`), { cache: "no-store" });
  if (!res.ok) throw new Error(`Cannot fetch /data/History.xlsx (${res.status})`);

  const buf = await res.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array", cellDates: true, cellNF: false, cellText: false });

  const stockSheetName =
    wb.SheetNames.find((n) => /^stock(s)?$/i.test(n)) ??
    wb.SheetNames.find((n) => /stock/i.test(n));
  if (!stockSheetName) return { rows: [], meta: { ok: true, reason: "No Stock sheet found" } };

  const ws = wb.Sheets[stockSheetName];
  const raw: any[] = XLSX.utils.sheet_to_json(ws, { defval: null, raw: true });
  if (!raw.length) return { rows: [], meta: { ok: true, reason: "Empty Stock sheet" } };

  const headers = Object.keys(raw[0] || {});
  const colMonth = pickHeader(headers, "Month", "Date", "month", "date");
  const colItem  = pickHeader(headers, "Item Code", "itemcode", "Item_Code", "Code");
  const colType  = pickHeader(headers, "Product type", "producttype", "Type");
  const colVeh   = pickHeader(headers, "KIT ITEM", "Kit Item", "KIT", "Vehicle");
  const colDesc  = pickHeader(headers, "Item Description", "Description", "Item", "Name");
  const colStock = pickHeader(headers, "Stock", "Qty", "Quantity", "Inventory", "Volume");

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

  return { rows, meta: { ok: true, sheet: stockSheetName } };
}

const meta = await apiMeta();
broadcastMeta(meta);

export async function apiStock(): Promise<{ rows: StockRow[]; meta?: any }> {
  let r = await fetch(`/api/stock?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) r = await fetch(`${readApiBase()}/api/stock?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`stock api failed: ${r.status}`);
  const j = await r.json();
  if (Array.isArray(j?.rows)) return j;
  if (Array.isArray(j)) return { rows: j };
  return { rows: [] };
}
/* ------------------------------ Email helpers ------------------------------ */
export async function apiNotifyUploadEmail(payload: {
  to?: string; filename: string; note?: string; when?: string;
}) {
  try {
    const r1 = await fetch(`/api/notify-upload-email`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (r1.ok) return (await r1.json());
  } catch {}


  const r2 = await fetch(apiURL(`/api/stock/notify-upload-email`), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r2.ok) throw new Error(`notify failed (${r2.status})`);
  return r2.json();
}


export async function apiSendForecastEmail(payload: {
  to: string; subject?: string; csv: string; context?: any;
}) {
  try {
    const r1 = await fetch(`/api/send-forecast-email`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (r1.ok) return jsonSafe(r1);
  } catch {}
  const r2 = await fetch(apiURL(`/api/stock/send-forecast-email`), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r2.ok) throw new Error(`send forecast failed ${r2.status}`);
  return jsonSafe(r2);
}

