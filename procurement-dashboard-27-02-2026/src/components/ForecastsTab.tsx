// src/components/ForecastsTab.tsx
"use client";
import { useCallback } from "react";


import React, { useEffect, useMemo, useRef, useState } from "react";
import { apiForecasts,apiSendForecastEmail,apiUpload, apiTrain, apiMeta, apiNotifyUploadEmail, apiUploadTrainAndMeta } from "../Backend/api";

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */
type Combo = { vendor: string; vehicle: string; itemCode: string };
type Multi = { itemCodes?: string[]; vendors?: string[]; vehicles?: string[] };

function broadcastMeta(meta: any) {
  window.dispatchEvent(new CustomEvent("meta:updated", { detail: meta }));
}

type Props = {
  combo: Combo;             // single selections (fallbacks)
  multi?: Multi;            // multi selections (arrays)
  companyEmail?: string;    // notify on upload (Feature 1)
  onHistoryUpdated?: (meta?: any) => void;
};

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

function coerceMonthHeader(k: string): string {
  const s = String(k || "").trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const m = s.match(/\b(20\d{2})[\/\-_ ]?([01]?\d)\b/);
  if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Extract rows regardless of wrapper shape */
function unwrapRows(r: any): any[] {
  if (!r) return [];
  if (Array.isArray(r)) return r;
  if (Array.isArray(r.data)) return r.data;
  if (Array.isArray(r.rows)) return r.rows;
  if (Array.isArray(r.result)) return r.result;
  return [];
}

function nextMonths(ym: string, n: number): string[] {
  if (!/^\d{4}-\d{2}$/.test(ym) || n <= 0) return [];
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1, 1);
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    const dd = new Date(d);
    dd.setMonth(d.getMonth() + i);
    out.push(`${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}


/** Normalize API rows into a consistent wide-table shape */
function normalizeApiRows(raw: any[]): any[] {
  return (raw || []).map((r: any) => {
    const kit =
      r["KIT ITEM"] ?? r["Kit"] ?? r["kit"] ?? r.kit_item ?? r.kitItem ?? r["KIT_Item"] ?? "";
    const oem =
      r["OEM"] ?? r["oem"] ?? r["vendor"] ?? r.vendor ?? r["Vendor"] ?? r["VENDOR"] ?? "";
    const item =
      r["Customer Name"] ??
      r["CustomerName"] ??
      r["Item Code"] ??
      r["item_code"] ??
      r["Item_Code"] ??
      r.item_code ??
      r.itemCode ??
      r["ItemCode"] ??
      "";

    const out: any = {
      "KIT ITEM": (kit || "-").toString(),
      OEM: (oem || "-").toString(),
      "Customer Name": (item || "-").toString(),
    };

    const skip = new Set([
      "KIT ITEM","Kit","kit","kit_item","kitItem","KIT_Item",
      "OEM","oem","vendor","vendor_name","Vendor","VENDOR",
      "Customer Name","CustomerName","Item Code","item_code","Item_Code","itemCode","ItemCode",
    ]);

    Object.keys(r).forEach((key) => {
      if (skip.has(key)) return;
      const m = coerceMonthHeader(key);
      if (m) {
        const v = r[key];
        const num = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
        out[m] = Number.isFinite(num) ? num : 0;
      }
    });

    return out;
  });
}

/** Split an array into chunks of size N */
function chunk<T>(arr: T[], size: number): T[][] {
  const res: T[][] = [];
  for (let i = 0; i < arr.length; i += size) res.push(arr.slice(i, i + size));
  return res;
}

/** Sum months into target */
function addMonths(target: any, src: any, months: string[]) {
  months.forEach((m) => {
    const a = Number(target[m] ?? 0);
    const b = Number(src[m] ?? 0);
    target[m] = a + (Number.isFinite(b) ? b : 0);
  });
}

/** CSV builder for the current table */
function toCSV(
  rows: any[],
  monthCols: string[],
  idCols: { kit: boolean; oem: boolean; item: boolean }
) {
  const headers = [
    ...(idCols.kit ? ["KIT ITEM"] : []),
    ...(idCols.oem ? ["OEM"] : []),
    ...(idCols.item ? ["Customer Name"] : []),
    ...monthCols,
  ];
  const lines = [headers.join(",")];
  for (const r of rows) {
    const row = [
      ...(idCols.kit ? [csvCell(r["KIT ITEM"] ?? "-")] : []),
      ...(idCols.oem ? [csvCell(r["OEM"] ?? "-")] : []),
      ...(idCols.item ? [csvCell(r["Customer Name"] ?? r["Item Code"] ?? "-")] : []),
      ...monthCols.map((m) => String(Math.round(Number(r[m] ?? 0)))),
    ];
    lines.push(row.join(","));
  }
  return lines.join("\n");
}
const csvCell = (v: any) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/* ------------------------------------------------------------------ */
/* Component                                                          */
/* ------------------------------------------------------------------ */
export default function ForecastsTab({ combo, multi, companyEmail, onHistoryUpdated }: Props) {
  const [monthsToShow, setMonthsToShow] = useState<number>(3);
  const [overallByItem,   setOverallByItem]   = useState<boolean>(false);
  const [overallByVendor, setOverallByVendor] = useState<boolean>(false);

  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const [uploadMsg, setUploadMsg] = useState<string>("");
  const [infoMsg, setInfoMsg] = useState<string>("");

  // Pagination state
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize] = useState<number>(10);

  // Email modal state (Feature 2)
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailSubject, setEmailSubject] = useState("Forecast Report");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Multi-select arrays (fall back to combo)
  const multiItemCodes = (multi?.itemCodes ?? []).filter(Boolean);
  const multiVendors   = (multi?.vendors   ?? []).filter(Boolean);
  const multiVehicles  = (multi?.vehicles  ?? []).filter(Boolean);

  // At least one item code required to fetch
  const selectionComplete = multiItemCodes.length > 0 || !!combo?.itemCode;

  /** Fetch forecasts for ALL selected combinations (batched) */
  async function loadForecasts() {
    if (!selectionComplete) {
      setRows([]);
      setInfoMsg("Tip: select at least one Customer Name to fetch forecasts.");
      return;
    }

    setLoading(true);
    setInfoMsg("");

    try {
      // Build lists; omit empty on requests (means "any")
      const itemCodes = multiItemCodes.length ? multiItemCodes : [combo.itemCode].filter(Boolean);
      const vendors   = multiVendors.length   ? multiVendors   : (combo.vendor  ? [combo.vendor]  : [""]);
      const vehicles  = multiVehicles.length  ? multiVehicles  : (combo.vehicle ? [combo.vehicle] : [""]);

      // Cross-product → list of param objects
      type Call = { item_code: string; oem?: string; kit?: string };
      const calls: Call[] = [];
      for (const ic of itemCodes) {
        for (const v of vendors) {
          for (const k of vehicles) {
            const c: Call = { item_code: ic };
            if (v) c.oem = v;
            if (k) c.kit = k;
            calls.push(c);
          }
        }
      }

      if (calls.length === 0) {
        setRows([]);
        setInfoMsg("No valid combinations to fetch.");
        setLoading(false);
        return;
      }

      // Batch the requests
      const CHUNK_SIZE = 40;
      const batches = chunk(calls, CHUNK_SIZE);

      const merged: any[] = [];
      for (let i = 0; i < batches.length; i++) {
        const part = batches[i];
        const results = await Promise.allSettled(
          part.map((p) =>
            apiForecasts({
              months: monthsToShow,
              from_start: true, 
              overall_by_item_code: false, // always request raw → aggregate client-side
              item_code: p.item_code,
              ...(p.oem ? { oem: p.oem } : {}),
              ...(p.kit ? { kit: p.kit } : {}),
            })
          )
        );

        results.forEach((r) => {
          if (r.status === "fulfilled") {
            merged.push(...normalizeApiRows(unwrapRows(r.value)));
          }
        });

        setInfoMsg(
          `Loaded ${Math.min((i + 1) * CHUNK_SIZE, calls.length)} of ${calls.length} combinations…`
        );
      }

      setRows(merged);
      setInfoMsg(""); // clear progress on success
    } catch (e) {
      console.error("fetch forecasts failed", e);
      setRows([]);
      setInfoMsg("Failed to fetch forecasts.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadForecasts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    combo.vendor, combo.vehicle, combo.itemCode,
    (multi?.itemCodes ?? []).join("|"),
    (multi?.vendors ?? []).join("|"),
    (multi?.vehicles ?? []).join("|"),
    monthsToShow,
  ]);

  /** Upload + Train flow  +  auto email notify (Feature 1) */
async function onUploadExcel(file: File) {
  if (!file) return;
  setUploadMsg("Uploading & training…");
  try {
    let meta: any;
    if (typeof apiUploadTrainAndMeta === "function") {
      meta = await apiUploadTrainAndMeta(file);
    } else {
      await apiUpload(file);
      await apiTrain();
      meta = await apiMeta();
    }

    // setUploadMsg("Upload + train complete.");
    // onHistoryUpdated?.(meta);
    // broadcastMeta(meta); 
    // await loadForecasts();
    // ✅ update local metaLast so columns shift to the new month immediately
    setUploadMsg("Upload + train complete.");
    onHistoryUpdated?.(meta);
    broadcastMeta(meta);

    const newLast = String(meta?.span?.last || "");
    if (/^\d{4}-\d{2}$/.test(newLast)) setMetaLast(newLast);

    await loadForecasts();

    if (companyEmail) {
      try {
        await apiNotifyUploadEmail({
          to: companyEmail,
          filename: file.name,
          note: "New month appended and model retrained.",
          //meta,  // so server can show history span
        });
      } catch (err: any) {
        console.warn("notify upload email failed", err);
      }
    }

  } catch (e: any) {
    setUploadMsg(`Upload/train failed (${e?.message || e})`);
  } finally {
    if (fileInputRef.current) fileInputRef.current.value = "";
    setTimeout(() => setUploadMsg(""), 3000);
  }
}

const [metaLast, setMetaLast] = useState<string>("");

// fetch once
useEffect(() => {
  apiMeta()
    .then(m => {
      const last = String(m?.span?.last || "");
      if (/^\d{4}-\d{2}$/.test(last)) setMetaLast(last);
    })
    .catch(() => {});
}, []);

const monthCols = useMemo(() => {
  // Prefer deterministic “next N after history last”
  // Derive from actual API response so displayed months match backend data.
  // Backend returns last N months from forecast; show those same columns.
  const keys = new Set<string>();
  rows.forEach(r => Object.keys(r).forEach(k => keys.add(k)));
  const months = Array.from(keys).filter(k => /^\d{4}-\d{2}$/.test(k)).sort();
  if (months.length) return months.slice(-Math.max(1, monthsToShow));

  // Placeholder when no rows yet
  if (metaLast) return nextMonths(metaLast, Math.max(1, monthsToShow));
  return [];
}, [metaLast, rows, monthsToShow]);

  /** Aggregate / filter for display */
  const displayRows = useMemo(() => {
    if (!rows.length) return [];

    const byItem = overallByItem && !overallByVendor;
    const byVendor = overallByVendor && !overallByItem;

    const countZeros = (r: any) =>
      monthCols.reduce((cnt, m) => (Number(r[m]) === 0 ? cnt + 1 : cnt), 0);

    // No roll-up
    if (!byItem && !byVendor) {
      const seen = new Set<string>();
      const filtered = rows.filter((row) => {
        const key = `${row["KIT ITEM"] ?? "-"}||${row["OEM"] ?? "-"}||${row["Customer Name"] ?? row["Item Code"] ?? "-"}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return countZeros(row) < monthCols.length; // drop all-zero rows
      });

      const withSomeZeros = filtered.filter((r) => {
        const z = countZeros(r);
        return z > 0 && z < monthCols.length;
      });
      const noZeros = filtered.filter((r) => countZeros(r) === 0);
      return [...noZeros, ...withSomeZeros];
    }

    // Roll-up by Item
    if (byItem) {
      const map = new Map<string, any>();
      rows.forEach((r) => {
        const key = r["Customer Name"] ?? r["Item Code"] ?? "-";
        const cur = map.get(key) ?? { "Customer Name": key };
        addMonths(cur, r, monthCols);
        map.set(key, cur);
      });

      const all = Array.from(map.values());
      const filtered = all.filter((r) => countZeros(r) < monthCols.length);
      const withSomeZeros = filtered.filter((r) => {
        const z = countZeros(r);
        return z > 0 && z < monthCols.length;
      });
      const noZeros = filtered.filter((r) => countZeros(r) === 0);
      return [...noZeros, ...withSomeZeros];
    }

    // Roll-up by Vendor
    const vmap = new Map<string, any>();
    rows.forEach((r) => {
      const key = r["OEM"] || "-";
      const cur = vmap.get(key) ?? { OEM: key };
      addMonths(cur, r, monthCols);
      vmap.set(key, cur);
    });

    const all = Array.from(vmap.values());
    const filtered = all.filter((r) => countZeros(r) < monthCols.length);
    const withSomeZeros = filtered.filter((r) => {
      const z = countZeros(r);
      return z > 0 && z < monthCols.length;
    });
    const noZeros = filtered.filter((r) => countZeros(r) === 0);
    return [...noZeros, ...withSomeZeros];
  }, [rows, monthCols, overallByItem, overallByVendor]);

  // Pagination for displayRows
  const totalPages = Math.ceil(displayRows.length / pageSize);
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return displayRows.slice(start, start + pageSize);
  }, [displayRows, currentPage, pageSize]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [combo.vendor, combo.vehicle, combo.itemCode, overallByItem, overallByVendor, monthsToShow]);

  /* ---------- table layout flags ---------- */
  const showByItem = overallByItem && !overallByVendor;
  const showByVendor = overallByVendor && !overallByItem;

  const showKitCol  = !showByItem && !showByVendor;
  const showOemCol  = showByVendor || (!showByItem && !showByVendor);
  const showItemCol = showByItem   || (!showByItem && !showByVendor);

  /* ---------- toggles (mutually exclusive) ---------- */
  const onToggleOverallByItem = (checked: boolean) => {
    setOverallByItem(checked);
    if (checked) setOverallByVendor(false);
  };
  const onToggleOverallByVendor = (checked: boolean) => {
    setOverallByVendor(checked);
    if (checked) setOverallByItem(false);
  };

  /* ---------- email sending (Feature 2) ---------- */
  function isValidEmailList(list: string) {
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const arr = String(list || "").split(",").map((s) => s.trim()).filter(Boolean);
    return arr.length > 0 && arr.every((e) => re.test(e));
  }

  async function onSendEmail() {
    if (!isValidEmailList(emailTo)) {
      setEmailMsg("Enter one or more valid emails (comma-separated).");
      return;
    }
    setEmailBusy(true);
    setEmailMsg("");
    try {
      const idFlags = {
        kit:  !overallByItem && !overallByVendor,
        oem:   overallByVendor || (!overallByItem && !overallByVendor),
        item:  overallByItem || (!overallByItem && !overallByVendor),
      };
      const csv = toCSV(displayRows, monthCols, idFlags);
      await apiSendForecastEmail({
        to: emailTo,
        subject: emailSubject,
        csv,
        context: {
          monthsToShow,
          overallByItem,
          overallByVendor,
          // include more filter context if you want
        },
      });
      setEmailMsg("Report sent ✅");
      setTimeout(() => {
        setEmailOpen(false);
        setEmailBusy(false);
        setEmailMsg("");
      }, 1000);
    } catch (e: any) {
      setEmailMsg(`Sending failed: ${e?.message || e}`);
      setEmailBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {/* Controls + Notices */}
      <div className="space-y-3">
        {/* Row: left controls + right buttons */}
        <div className="flex items-center justify-between gap-4">
          {/* Left controls */}
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-gray-700">Months to show</span>
            <select
              className="border rounded px-2 py-1 bg-white h-9"
              value={monthsToShow}
              onChange={(e) => setMonthsToShow(Number(e.target.value))}
            >
              {[1, 2, 3].map((m) => (
                <option key={m} value={m}>
                  {m} {m === 1 ? "month" : "months"}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-blue-600"
                checked={overallByItem}
                onChange={(e) => onToggleOverallByItem(e.target.checked)}
              />
              Overall by Customer Name
            </label>

            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-blue-600"
                checked={overallByVendor}
                onChange={(e) => onToggleOverallByVendor(e.target.checked)}
              />
              Overall by Vendor
            </label>
          </div>

          {/* Right buttons (same baseline) */}
          <div className="flex items-center gap-3">
            <button
              className="inline-flex items-center justify-center h-10 px-4 rounded border bg-white hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
              onClick={() => setEmailOpen(true)}
              disabled={displayRows.length === 0}
              title={displayRows.length === 0 ? "Load forecasts first" : "Email current forecast view"}
            >
              Email Forecast
            </button>

            {/* Hidden file input */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadExcel(f);
              }}
            />

            <button
              className="inline-flex items-center justify-center h-10 px-4 rounded bg-black text-white hover:opacity-90"
              onClick={() => fileInputRef.current?.click()}
              title="Upload new Excel file and retrain model"
            >
              Upload Excel &amp; Train
            </button>
          </div>
        </div>

        {/* Helper text below so it doesn't affect alignment */}
        <p className="text-[11px] text-gray-500 leading-tight">
          Upload any monthly extract to refresh data. (Not required to view existing data.)
        </p>

        {/* Info & Upload status */}
        {infoMsg && (
          <div className="text-xs rounded border border-blue-200 bg-blue-50 text-blue-800 px-3 py-2">
            {infoMsg}
          </div>
        )}

        {uploadMsg && (
          <div
            className={`text-sm rounded border px-3 py-2 ${
              /fail/i.test(uploadMsg)
                ? "bg-red-50 border-red-200 text-red-700"
                : "bg-green-50 border-green-200 text-green-700"
            }`}
          >
            {uploadMsg}
          </div>
        )}
      </div>

      {/* Table */}
      <div className="rounded-xl border overflow-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              {!showByItem && !showByVendor && <th className="p-2 text-left">KIT ITEM</th>}
              {(showByItem || (!showByItem && !showByVendor)) && (
                <th className="p-2 text-left">Customer Name</th>
              )}
              {(showByVendor || (!showByItem && !showByVendor)) && (
                <th className="p-2 text-left">OEM</th>
              )}
              
              {monthCols.map((m) => (
                <th key={m} className="p-2 text-right">
                  {m}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {loading ? (
              <tr>
                <td
                  className="p-3 text-gray-600"
                  colSpan={
                    (showByItem ? 1 : (!showByVendor ? 3 : 2)) + monthCols.length
                  }
                >
                  Loading…
                </td>
              </tr>
            ) : displayRows.length === 0 ? (
              <tr>
                <td
                  className="p-3 text-gray-600"
                  colSpan={
                    (showByItem ? 1 : (!showByVendor ? 3 : 2)) + monthCols.length
                  }
                >
                  No rows
                </td>
              </tr>
            ) : (
              paginatedRows.map((r, i) => {
                const globalIndex = (currentPage - 1) * pageSize + i;
                return (
                  <tr
                    key={`${r["KIT ITEM"] ?? ""}-${r["OEM"] ?? ""}-${r["Customer Name"] ?? r["Item Code"] ?? ""}-${globalIndex}`}
                    className={globalIndex % 2 ? "bg-gray-50" : ""}
                  >
                    {!showByItem && !showByVendor && (
                      <td className="p-2">{r["KIT ITEM"] ?? "-"}</td>
                    )}
                    {(showByItem || (!showByItem && !showByVendor)) && (
                      <td className="p-2">{r["Customer Name"] ?? r["Item Code"] ?? "-"}</td>
                    )}
                    {(showByVendor || (!showByItem && !showByVendor)) && (
                      <td className="p-2">{r["OEM"] ?? "-"}</td>
                    )}
                    
                    {monthCols.map((m) => (
                      <td key={m} className="p-2 text-right">
                        {Math.round(Number(r[m] ?? 0)).toLocaleString()}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Controls */}
      {displayRows.length > pageSize && (
        <div className="flex items-center justify-between gap-4 py-3">
          <div className="text-sm text-gray-600">
            Showing <b>{(currentPage - 1) * pageSize + 1}</b> to <b>{Math.min(currentPage * pageSize, displayRows.length)}</b> of <b>{displayRows.length}</b> rows
          </div>
          <div className="flex items-center gap-2">
            <button
              className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-gray-50 transition-colors"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            >
              Previous
            </button>
            
            <div className="flex items-center gap-1">
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                let pageNum;
                if (totalPages <= 5) {
                  pageNum = i + 1;
                } else if (currentPage <= 3) {
                  pageNum = i + 1;
                } else if (currentPage >= totalPages - 2) {
                  pageNum = totalPages - 4 + i;
                } else {
                  pageNum = currentPage - 2 + i;
                }
                
                return (
                  <button
                    key={pageNum}
                    className={`px-3 py-1 rounded text-sm transition-colors ${
                      currentPage === pageNum
                        ? "bg-black text-white"
                        : "border border-gray-300 bg-white hover:bg-gray-50"
                    }`}
                    onClick={() => setCurrentPage(pageNum)}
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>

            <button
              className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-gray-50 transition-colors"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Email modal (Feature 2) */}
      {emailOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-[92%] max-w-md rounded-xl bg-white shadow-xl border p-5">
            <div className="text-lg font-semibold mb-2">Email Forecast Report</div>

            <label className="text-sm text-gray-700">Recipient email(s)</label>
            <input
              className="w-full border rounded px-3 py-2 mt-1"
              placeholder="buyer@co.com, planner@co.com"
              value={emailTo}
              onChange={(e) => setEmailTo(e.target.value)}
              disabled={emailBusy}
            />

            <label className="text-sm text-gray-700 mt-3">Subject</label>
            <input
              className="w-full border rounded px-3 py-2 mt-1"
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
              disabled={emailBusy}
            />

            {emailMsg && (
              <div
                className={`mt-2 text-sm ${
                  emailMsg.toLowerCase().includes("fail")
                    ? "text-red-600"
                    : "text-green-700"
                }`}
              >
                {emailMsg}
              </div>
            )}

            <p className="text-xs text-gray-500 mt-2">
              We’ll attach the current table as <code>forecast.csv</code>. You can enter multiple
              emails separated by commas.
            </p>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                className="px-3 py-2 rounded border bg-white hover:bg-gray-50"
                onClick={() => setEmailOpen(false)}
                disabled={emailBusy}
              >
                Cancel
              </button>
              <button
                className="px-3 py-2 rounded bg-black text-white hover:opacity-90 disabled:opacity-50"
                onClick={onSendEmail}
                disabled={emailBusy || displayRows.length === 0}
              >
                {emailBusy ? "Sending…" : "Send Email"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
