
// src/components/StockDetailTab.tsx
"use client";
import { latestMonths } from "../lib/month";
import { useMemo, useRef, useState, useEffect } from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  LabelList,
} from "recharts";
import { apiUploadStock } from "../Backend/api"; 

type Row = {
  month: string;          // "YYYY-MM"
  itemCode: string;
  itemDesc: string;
  productType: string;
  vendor: string;
  vehicle: string;        // KIT item
  procurement: number;
  stock: number;          // merged stock value (only present for months that exist in Stock sheet)
  currentStock?: number | null;
};

type Props = {
  data: Row[];                 // already filtered from parent (fdata)
  selectedMonths: string[];    // ignored for display range (we derive months from stock presence)
  filters: {
    itemCode: string[];
    productType: string[];
    vehicle: string[];
  };
  onStockFileUploaded?: () => void | Promise<void>;
};

const fmtK = (n: number) => {
  const v = Math.abs(n);
  if (v >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
  if (v >= 1_000) return (n / 1_000).toFixed(1) + "K";
  return Math.round(n).toString();
};

const niceM = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleString("en-US", { month: "short", year: "2-digit" });
};

export default function StockDetailTab({ data, selectedMonths = [], onStockFileUploaded }: Props) {
  // --- Upload state & refs (NEW) ---
  const [uploadMsg, setUploadMsg] = useState<string>("");
  const [uploadBusy, setUploadBusy] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const timeoutRefs = useRef<NodeJS.Timeout[]>([]);

  // Track component mount status and clean up on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      // Cancel ongoing upload if component unmounts
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      // Clear all pending timeouts
      timeoutRefs.current.forEach(clearTimeout);
      timeoutRefs.current = [];
    };
  }, []);

  async function onUploadStock(file: File) {
    if (!file || !isMountedRef.current) return;
    
    // Cancel any previous upload
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    
    // Create new abort controller for this upload
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    
    setUploadBusy(true);
    setUploadMsg("Uploading stock file…");
    
    try {
      await apiUploadStock(file, abortController.signal);
      
      // Check if still mounted and not aborted before updating state
      if (!isMountedRef.current || abortController.signal.aborted) {
        return;
      }
      
      setUploadMsg("✅ Stock data uploaded and merged.");
      
      // Prefer parent-controlled refresh if provided
      if (typeof onStockFileUploaded === "function") {
        await onStockFileUploaded();
      } else {
        // Only reload if still on this tab
        if (isMountedRef.current) {
          const timeoutId = setTimeout(() => {
            if (isMountedRef.current) {
              window.location.reload();
            }
          }, 600);
          timeoutRefs.current.push(timeoutId);
        }
      }
    } catch (e: any) {
      // Don't show error if upload was aborted or component unmounted
      if (e.name === 'AbortError' || !isMountedRef.current) {
        return;
      }
      setUploadMsg(`❌ Upload failed: ${e?.message || e}`);
    } finally {
      // Only update state if still mounted
      if (isMountedRef.current && !abortController.signal.aborted) {
        setUploadBusy(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        
        // Only set timeout for message clearing if still mounted
        const timeoutId = setTimeout(() => {
          if (isMountedRef.current) {
            setUploadMsg("");
          }
        }, 3500);
        timeoutRefs.current.push(timeoutId);
      }
      
      abortControllerRef.current = null;
    }
  }

  // 1) Build a long→matrix view (do NOT dedupe item variants)
  type Key = string; // itemDesc|itemCode|vendor|productType|vehicle
  const matrix = useMemo(() => {
    const byKey = new Map<Key, {
      itemDesc: string; itemCode: string; vendor: string; productType: string; vehicle: string;
      monthStock: Record<string, number>;
      monthProc: Record<string, number>;
      currentStock?: number | null;   
    }>();

    for (const d of data) {
      const key: Key = [
        d.itemDesc || "(no desc)",
        d.itemCode || "",
        d.vendor || "",
        d.productType || "",
        d.vehicle || "",
      ].join("|");

      let row = byKey.get(key);
      if (!row) {
        row = {
          itemDesc: d.itemDesc || "(no desc)",
          itemCode: d.itemCode || "",
          vendor: d.vendor || "",
          productType: d.productType || "",
          vehicle: d.vehicle || "",
          monthStock: {},
          monthProc: {},
          
        };
        byKey.set(key, row);
      }

      if (d.currentStock !== undefined && d.currentStock !== null) {
        row.currentStock = Math.max(
          row.currentStock ?? 0,
          d.currentStock
        );
      }

      // Stock numbers exist ONLY for months present in the Stock sheet.
      if (d.stock !== undefined && d.stock !== null) {
        row.monthStock[d.month] = Math.max(row.monthStock[d.month] || 0, d.stock || 0);
      }
      // Sum procurement per month (context for the trend)
      row.monthProc[d.month] = (row.monthProc[d.month] || 0) + (d.procurement || 0);
    }

    return Array.from(byKey.values());
  }, [data]);

const stockMonths = useMemo(() => {
  const set = new Set<string>();
  for (const r of matrix) {
    for (const [m, val] of Object.entries(r.monthStock)) {
      if ((val || 0) > 0) set.add(m);
    }
  }
  const months = Array.from(set).sort();     // YYYY-MM sorts lexicographically
  return months.slice(-4);                    // <— only the latest 4 months
}, [matrix]);

// Months to show on the chart: union of stock months and selected month range so the chart has a proper time axis when filters (e.g. vendor) leave few stock months
const chartMonths = useMemo(() => {
  const set = new Set<string>(stockMonths);
  for (const m of selectedMonths) {
    if (m) set.add(m);
  }
  const sorted = Array.from(set).sort();
  return sorted.slice(-24);
}, [stockMonths, selectedMonths]);


  // 3) Show ONLY rows that have stock in at least one of the stockMonths
const matrixStockOnly = useMemo(() => {
  return matrix
    .map((r) => {
      const latestMonth = stockMonths[stockMonths.length - 1];

      // 🔑 Priority: Current Stock → Latest month stock → 0
      const latestStock =
        r.currentStock !== undefined && r.currentStock !== null
          ? r.currentStock
          : (latestMonth ? (r.monthStock[latestMonth] || 0) : 0);

      // historical stock presence (DO NOT use currentStock here)
      const hasAnyStockInRange = stockMonths.some(
        (m) => (r.monthStock[m] || 0) > 0
      );

      const totalStockAcross = stockMonths.reduce(
        (s, m) => s + (r.monthStock[m] || 0),
        0
      );

      return {
        ...r,
        latestMonth,
        latestStock,
        hasAnyStockInRange,
        totalStockAcross,
      };
    })
    // keep rows that have historical stock OR current stock
    .filter(
      (r) =>
        r.hasAnyStockInRange ||
        (r.latestStock !== undefined && r.latestStock > 0)
    );
}, [matrix, stockMonths]);



  // 4) Trend: use chartMonths (stock months + selected range) so the chart shows a proper time axis when e.g. vendor filter leaves only one stock month
const trend = useMemo(() => {
  const out: { month: string; procurement: number; stock: number }[] = [];

  for (const m of chartMonths) {
    let totalStock = 0;
    let totalProc = 0;

    for (const r of matrix) {
      totalStock += r.monthStock[m] || 0;
      totalProc  += r.monthProc[m] || 0;
    }

    out.push({
      month: m,
      stock: totalStock,
      procurement: totalStock > 0 ? totalProc : 0,
    });
  }

  return out;
}, [matrix, chartMonths]);



  // 5) KPIs (no Avg Proc / Coverage)
  const latestMonth = stockMonths[stockMonths.length - 1] || "";
  const kpis = useMemo(() => {
    const itemsWithStock = matrixStockOnly.length;
    const totalStock = matrixStockOnly.reduce(
  (s, r) => s + (r.latestStock || 0),
  0
);

    return { itemsWithStock, totalStock };
  }, [matrixStockOnly]);

  // 6) paging
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const totalPages = Math.max(1, Math.ceil(matrixStockOnly.length / pageSize));
  const pageRows = useMemo(
    () => matrixStockOnly.slice((page - 1) * pageSize, page * pageSize),
    [matrixStockOnly, page]
  );

//   return (
//     <div className="space-y-6">
//       <div className="text-lg font-semibold">
//         <div className="flex items-center justify-between gap-3">
//           <span>Stock Detail — {latestMonth || "—"}</span>

//           {/* --- Upload Stock Data (NEW) --- */}
//           <div className="flex items-center gap-2">
//             <input
//               ref={fileInputRef}
//               type="file"
//               accept=".xlsx,.xls"
//               className="hidden"
//               onChange={(e) => {
//                 const f = e.target.files?.[0];
//                 if (f) onUploadStock(f);
//               }}
//             />
//             <button
//               className="text-xs bg-black text-white px-3 py-2 rounded hover:opacity-90 disabled:opacity-60"
//               onClick={() => fileInputRef.current?.click()}
//               disabled={uploadBusy}
//               title="Upload a stock Excel file to append and refresh"
//             >
//               {uploadBusy ? "Uploading…" : "Upload Stock Data"}
//             </button>
//           </div>
//         </div>

//         <div className="text-xs text-gray-600 mt-1">
//           Showing <b>only SKUs with stock</b> and <b>only months present on the Stock sheet</b>.
//         </div>

//         {uploadMsg && (
//           <div
//             className={`mt-2 text-xs rounded border px-3 py-2 ${
//               /❌/.test(uploadMsg)
//                 ? "bg-red-50 border-red-200 text-red-700"
//                 : "bg-blue-50 border-blue-200 text-blue-700"
//             }`}
//           >
//             {uploadMsg}
//           </div>
//         )}
//       </div>

//       {/* KPI bar (trimmed) */}
//       <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
//         <div className="rounded-2xl border shadow-sm p-4 bg-white">
//           <div className="text-xs uppercase text-gray-600">Latest Stock Month</div>
//           <div className="text-xl font-semibold">{latestMonth || "—"}</div>
//         </div>
//         <div className="rounded-2xl border shadow-sm p-4 bg-white">
//           <div className="text-xs uppercase text-gray-600">Items With Stock</div>
//           <div className="text-xl font-semibold">{kpis.itemsWithStock}</div>
//         </div>
//         <div className="rounded-2xl border shadow-sm p-4 bg-white">
//           <div className="text-xs uppercase text-gray-600">Total Stock Units (latest)</div>
//           <div className="text-xl font-semibold">
//             {fmtK(kpis.totalStock)}{" "}
//             <span className="text-gray-500 text-sm">({Math.round(kpis.totalStock).toLocaleString()})</span>
//           </div>
//         </div>
//       </div>

//       {/* Trend (stock months only) */}
//       <div className="rounded-xl border">
//         <div className="text-sm font-medium p-4 pb-0">Stock vs Procurement — (Stock months only)</div>
//         <div className="h-72 p-4">
//           <ResponsiveContainer width="100%" height="100%">
//             <LineChart data={trend} margin={{ top: 20, right: 30, left: 10, bottom: 60 }}>
//               <CartesianGrid stroke="#e5e7eb" />
//               <XAxis dataKey="month" angle={-60} textAnchor="end" interval="preserveStartEnd" tickMargin={14} />
//               <YAxis tickFormatter={fmtK} />
//               <Tooltip
//                 formatter={(v: any, n) => [Number(v).toLocaleString(), n === "stock" ? "Stock" : "Procurement"]}
//                 labelFormatter={(lab) => `Month: ${lab}`}
//               />
//               <Line type="monotone" dataKey="procurement" stroke="#2563eb" strokeWidth={3} dot={{ r: 2 }} activeDot={{ r: 5 }}>
//                 <LabelList dataKey="procurement" position="top" formatter={(v: any) => fmtK(Number(v))} />
//               </Line>
//               <Line type="monotone" dataKey="stock" stroke="#059669" strokeWidth={3} dot={{ r: 2 }} activeDot={{ r: 5 }}>
//                 <LabelList dataKey="stock" position="top" formatter={(v: any) => fmtK(Number(v))} />
//               </Line>
//             </LineChart>
//           </ResponsiveContainer>
//         </div>
//       </div>

//       {/* Month matrix table */}
//       <div className="rounded-xl border overflow-auto">
//         <table className="min-w-full text-sm">
//           <thead className="bg-gray-50">
//             <tr>
//               <th className="p-2 text-left w-[26%]">Item</th>
//               <th className="p-2 text-left w-[12%]">Item Code</th>
//               <th className="p-2 text-left w-[16%]">Vendor</th>
//               <th className="p-2 text-left w-[14%]">Product</th>
//               <th className="p-2 text-left w-[12%]">KIT</th>
//               {stockMonths.map((m) => (
//                 <th key={m} className="p-2 text-center whitespace-nowrap">{niceM(m)}</th>
//               ))}
//               <th className="p-2 text-right w-[10%]">Stock (latest)</th>
//             </tr>
//           </thead>
//           <tbody>
//             {pageRows.map((r, i) => (
//               <tr key={`${r.itemDesc}|${r.itemCode}|${r.vendor}|${i}`} className={i % 2 ? "bg-gray-50" : ""}>
//                 <td className="p-2">{r.itemDesc || "-"}</td>
//                 <td className="p-2">{r.itemCode || "-"}</td>
//                 <td className="p-2">{r.vendor || "-"}</td>
//                 <td className="p-2">{r.productType || "-"}</td>
//                 <td className="p-2">{r.vehicle || "-"}</td>
//                 {stockMonths.map((m) => (
//                   <td key={m} className="p-2 text-center">
//                     {(r.monthStock[m] || 0).toLocaleString()}
//                   </td>
//                 ))}
//                 <td className="p-2 text-right">{Math.round(r.latestStock).toLocaleString()}</td>
//               </tr>
//             ))}
//             {!pageRows.length && (
//               <tr>
//                 <td className="p-4 text-center text-gray-500" colSpan={6 + stockMonths.length}>
//                   No stock rows for the current filters.
//                 </td>
//               </tr>
//             )}
//           </tbody>
//         </table>
//       </div>

//       {/* paging */}
//       <div className="flex items-center justify-end gap-2">
//         <button
//           className="px-3 py-1 border rounded disabled:opacity-50"
//           disabled={page <= 1}
//           onClick={() => setPage(p => Math.max(1, p - 1))}
//         >
//           Prev
//         </button>
//         <span className="text-sm text-gray-600">
//           Page {page} / {totalPages}
//         </span>
//         <button
//           className="px-3 py-1 border rounded disabled:opacity-50"
//           disabled={page >= totalPages}
//           onClick={() => setPage(p => Math.min(totalPages, p + 1))}
//         >
//           Next
//         </button>
//       </div>
//     </div>
//   );
// }
  return (
  <div className="space-y-6">

    {/* ================= HEADER ================= */}
    <div className="rounded-xl border bg-white p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-lg font-semibold">
            Stock Detail — {latestMonth || "—"}
          </div>
          <div className="text-xs text-gray-600 mt-1">
            Showing <b>only SKUs with stock</b> and <b>only months present on the Stock sheet</b>.
          </div>
        </div>

        {/* Upload */}
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadStock(f);
            }}
          />
          <button
            className="text-xs bg-black text-white px-3 py-2 rounded hover:opacity-90 disabled:opacity-60"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadBusy}
          >
            {uploadBusy ? "Uploading…" : "Upload Stock Data"}
          </button>
        </div>
      </div>

      {uploadMsg && (
        <div
          className={`mt-3 text-xs rounded border px-3 py-2 ${
            /❌/.test(uploadMsg)
              ? "bg-red-50 border-red-200 text-red-700"
              : "bg-blue-50 border-blue-200 text-blue-700"
          }`}
        >
          {uploadMsg}
        </div>
      )}
    </div>

    {/* ================= KPIs ================= */}
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div className="bg-white border rounded-xl p-4">
        <div className="text-xs uppercase text-gray-600">Latest Stock Month</div>
        <div className="text-2xl font-semibold">{latestMonth || "—"}</div>
      </div>

      <div className="bg-white border rounded-xl p-4">
        <div className="text-xs uppercase text-gray-600">Items With Stock</div>
        <div className="text-2xl font-semibold">{kpis.itemsWithStock}</div>
      </div>

      <div className="bg-white border rounded-xl p-4">
        <div className="text-xs uppercase text-gray-600">
          Total Stock Units (Latest)
        </div>
        <div className="text-2xl font-semibold">
          {fmtK(kpis.totalStock)}
          <span className="ml-2 text-sm text-gray-500">
            ({Math.round(kpis.totalStock).toLocaleString()})
          </span>
        </div>
      </div>
    </div>

    {/* ================= TREND ================= */}
    <div className="bg-white border rounded-xl">
      <div className="px-4 py-3 border-b text-sm font-medium">
        Stock vs Procurement — (Stock months only)
      </div>

      <div className="h-72 p-4">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={trend}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="month" tickFormatter={niceM} />
            <YAxis tickFormatter={fmtK} />
            <Tooltip />
            <Line
              type="monotone"
              dataKey="procurement"
              stroke="#2563eb"
              strokeWidth={3}
              dot={{ r: 2 }}
            />
            <Line
              type="monotone"
              dataKey="stock"
              stroke="#059669"
              strokeWidth={3}
              dot={{ r: 2 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>

    {/* ================= TABLE ================= */}
    <div className="bg-white border rounded-xl overflow-auto">
      <table className="min-w-full text-sm">
        <thead className="sticky top-0 bg-gray-50 border-b">
          <tr>
            <th className="p-2 text-left">Item</th>
            <th className="p-2 text-left">Customer Name</th>
            <th className="p-2 text-left">Vendor</th>
            <th className="p-2 text-left">Product</th>
            <th className="p-2 text-left">KIT</th>
            {stockMonths.map((m) => (
              <th key={m} className="p-2 text-center">
                {niceM(m)}
              </th>
            ))}
            <th className="p-2 text-right">Stock (latest)</th>
          </tr>
        </thead>

        <tbody>
          {pageRows.map((r, i) => (
            <tr key={i} className="border-b hover:bg-gray-50">
              <td className="p-2">{r.itemDesc || "-"}</td>
              <td className="p-2">{r.itemCode || "-"}</td>
              <td className="p-2">{r.vendor || "-"}</td>
              <td className="p-2">{r.productType || "-"}</td>
              <td className="p-2">{r.vehicle || "-"}</td>
              {stockMonths.map((m) => (
                <td key={m} className="p-2 text-center">
                  {(r.monthStock[m] || 0).toLocaleString()}
                </td>
              ))}
              <td className="p-2 text-right font-medium">
                {Math.round(r.latestStock).toLocaleString()}
              </td>
            </tr>
          ))}

          {!pageRows.length && (
            <tr>
              <td colSpan={6 + stockMonths.length} className="p-6 text-center text-gray-500">
                No stock rows for the current filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>

    {/* ================= PAGINATION ================= */}
    <div className="flex items-center justify-end gap-3">
      <button
        className="px-3 py-1 border rounded disabled:opacity-50"
        disabled={page <= 1}
        onClick={() => setPage((p) => Math.max(1, p - 1))}
      >
        Prev
      </button>
      <span className="text-sm text-gray-600">
        Page {page} / {totalPages}
      </span>
      <button
        className="px-3 py-1 border rounded disabled:opacity-50"
        disabled={page >= totalPages}
        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
      >
        Next
      </button>
    </div>

  </div>
);
}