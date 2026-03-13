/** Excel serial (days since 1899-12-30) or string → ISO 'YYYY-MM-DD' */
export function excelSerialToISO(v: any): string {
  if (v == null || v === "") return "";
  if (typeof v === "number" && isFinite(v) && v > 10_000 && v < 80_000) {
    const base = Date.UTC(1899, 11, 30); // 1899-12-30
    const ms = base + v * 24 * 60 * 60 * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  const d = new Date(s);
  if (!isNaN(d as unknown as number)) return d.toISOString().slice(0, 10);
  const m = s.match(/(20\d{2})[-/_ ]([01]?\d)(?:[-/_ ]([0-3]?\d))?/);
  if (m) {
    const yyyy = m[1];
    const mm = String(Number(m[2])).padStart(2, "0");
    const dd = m[3] ? String(Number(m[3])).padStart(2, "0") : "01";
    return `${yyyy}-${mm}-${dd}`;
  }
  return s;
}

/** Optional: force month start 'YYYY-MM-01' */
export function toMonthStartISO(v: any): string {
  const iso = excelSerialToISO(v);
  if (!iso) return "";
  const [y, m] = iso.split("-"); // 'YYYY-MM-??'
  return `${y}-${m}-01`;
}
