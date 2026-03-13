// app/api/history/meta/route.ts
import { NextResponse } from "next/server";
import * as fs from "fs";
import * as path from "path";
import * as XLSX from "xlsx";

export const revalidate = 0;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function coerceMonthHeader(k: string): string {
  const s = String(k || "").trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const m = s.match(/\b(20\d{2})[\/\-_ ]?([01]?\d)\b/);
  if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export async function GET() {
  try {
    const fp = path.join(process.cwd(), "app", "data", "History.xlsx");
    if (!fs.existsSync(fp)) return NextResponse.json({ ok: true, span: { first: "", last: "", n_months: 0 } }, { headers: { "Cache-Control": "no-store" } });

    const wb = XLSX.readFile(fp, { cellDates: true, cellNF: false, cellText: false });
    const months = new Set<string>();
    wb.SheetNames.forEach(sn => {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1 }) as any[][];
      const headers = (aoa[0] as string[]) || [];
      headers.forEach(h => { const m = coerceMonthHeader(h); if (m) months.add(m); });
    });
    const arr = Array.from(months).sort();
    const span = arr.length ? { first: arr[0], last: arr[arr.length-1], n_months: arr.length } : { first: "", last: "", n_months: 0 };
    return NextResponse.json({ ok: true, span }, { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    console.error("history/meta error", e);
    return NextResponse.json({ ok: false, span: { first: "", last: "", n_months: 0 }, error: e?.message || String(e) }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
