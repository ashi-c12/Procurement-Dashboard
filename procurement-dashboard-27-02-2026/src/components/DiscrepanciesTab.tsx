// "use client";
// import { useEffect, useState } from "react";
// import { apiDiscrepancies } from "../Backend/api";

// export default function DiscrepanciesTab() {
//   const [disc, setDisc] = useState<any>(null);
//   const [loading, setLoading] = useState(true);
//   const [focusKey, setFocusKey] = useState<string | null>(null);

//   useEffect(() => {
//     async function fetchData() {
//       try {
//         setLoading(true);
//         const data = await apiDiscrepancies();
//         setDisc(data);
//       } catch (e: any) {
//         console.error("Discrepancies failed", e);
//       } finally {
//         setLoading(false);
//       }
//     }
//     fetchData();
//   }, []);

//   if (loading) return <div className="text-sm text-gray-600">Checking for discrepancies…</div>;
//   if (!disc || !disc.rows?.length) return <div className="text-sm text-gray-600">No major data issues found 🎉</div>;

//   return (
//     <div className="space-y-6">
//       <h2 className="text-lg font-semibold">Data Discrepancies</h2>
//       <div className="text-sm text-gray-700">
//         Total SKUs: {disc.totalSKUs} | Issues Found: {disc.totalIssues}
//       </div>

//       <table className="min-w-full border text-sm">
//         <thead className="bg-gray-100">
//           <tr>
//             <th className="p-2 text-left">Item Code</th>
//             <th className="p-2 text-left">Vendor</th>
//             <th className="p-2 text-left">KIT Item</th>
//             <th className="p-2 text-left">Issue</th>
//             <th className="p-2 text-left">Details</th>
//           </tr>
//         </thead>
//         <tbody>
//           {disc.issues.map((x: any, i: number) => (
//             <tr
//               key={i}
//               className={`cursor-pointer ${focusKey === x.key ? "bg-blue-50" : i % 2 ? "bg-gray-50" : ""}`}
//               onClick={() => setFocusKey(focusKey === x.key ? null : x.key)}
//             >
//               <td className="p-2">{x.itemCode}</td>
//               <td className="p-2">{x.vendor}</td>
//               <td className="p-2">{x.vehicle}</td>
//               <td className="p-2 font-medium">{x.issueType}</td>
//               <td className="p-2">
//                 {x.monthsMissing?.join(", ") ||
//                   x.duplicateMonths?.join(", ") ||
//                   x.inconsistentValues?.join(", ")}
//               </td>
//             </tr>
//           ))}
//         </tbody>
//       </table>

//       {/* Detail matrix */}
//       {disc?.issues?.length > 0 && focusKey && (() => {
//         const row = disc.issues.find((x: any) => x.key === focusKey);
//         if (!row) return null;
//         const months = disc.stats.months as string[];
//         return (
//           <div className="rounded-xl border p-4 bg-white shadow-sm">
//             <h3 className="text-md font-semibold mb-2">Detail for {row.itemCode}</h3>
//             <div className="grid grid-cols-6 md:grid-cols-12 gap-1 text-xs">
//               {months.map((m) => (
//                 <div
//                   key={m}
//                   className={`p-2 text-center rounded ${
//                     row.monthsMissing?.includes(m)
//                       ? "bg-red-100 text-red-700"
//                       : "bg-green-50 text-green-700"
//                   }`}
//                 >
//                   {m}
//                 </div>
//               ))}
//             </div>
//           </div>
//         );
//       })()}
//     </div>
//   );
// }
"use client";
import { useEffect, useState, useMemo } from "react";
import { apiDiscrepancies } from "../Backend/api";

export default function DiscrepanciesTab() {
  const [disc, setDisc] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [focusKey, setFocusKey] = useState<string | null>(null);

  /* ================= PAGINATION STATE ================= */
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10); // ✅ 10 records per page by default

  useEffect(() => {
    async function fetchData() {
      try {
        setLoading(true);
        const data = await apiDiscrepancies();
        setDisc(data);
        setPage(1); // ✅ reset page on new data
      } catch (e: any) {
        console.error("Discrepancies failed", e);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, []);

  if (loading)
    return <div className="text-sm text-gray-600">Checking for discrepancies…</div>;

  if (!disc || !disc.issues?.length)
    return <div className="text-sm text-gray-600">No major data issues found 🎉</div>;

  /* ================= PAGINATED ROWS ================= */
  const totalPages = Math.ceil(disc.issues.length / pageSize);

  const paginatedRows = useMemo(() => {
    return disc.issues.slice(
      (page - 1) * pageSize,
      page * pageSize
    );
  }, [disc.issues, page]);

  return (
    <div className="space-y-6">

      {/* ================= HEADER ================= */}
      <div className="bg-white rounded-[2rem] shadow-card p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Data Discrepancies</h2>
            <div className="text-sm text-gray-600">
              Total SKUs: <span className="font-semibold text-gray-900">{disc.totalSKUs}</span> | 
              Issues Found: <span className="font-semibold text-gray-900">{disc.totalIssues}</span>
            </div>
          </div>
          <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2">
            <div className="text-xs text-blue-600 font-medium">Page {page} of {totalPages}</div>
            <div className="text-xs text-blue-500">{paginatedRows.length} items on this page</div>
          </div>
        </div>
      </div>

      {/* ================= TABLE (NO SCROLL) ================= */}
      <div className="rounded-[2rem] border border-gray-200 bg-white overflow-hidden shadow-card">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              <th className="p-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Kit Item</th>
              <th className="p-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Vendor (OEM)</th>
              <th className="p-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Customer Name</th>
              <th className="p-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Item</th>
              <th className="p-3 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Missing Months</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-gray-200">
            {paginatedRows.map((x: any, i: number) => (
              <tr
                key={i}
                className={`cursor-pointer transition-colors ${
                  focusKey === x.key 
                    ? "bg-blue-50 border-l-4 border-l-brand-500" 
                    : "hover:bg-gray-50"
                }`}
                onClick={() =>
                  setFocusKey(focusKey === x.key ? null : x.key)
                }
              >
                <td className="p-3 text-gray-900">{x.vehicle || "-"}</td>
                <td className="p-3 text-gray-700">{x.vendor || "-"}</td>
                <td className="p-3 text-gray-900 font-medium">{x.itemCode}</td>
                <td className="p-3 text-gray-700">{x.item || "-"}</td>
                <td className="p-3 text-right font-semibold text-red-600">
                  {x.missingMonthsCount || x.monthsMissing?.length || 0}
                </td>
              </tr>
            ))}

            {!paginatedRows.length && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-gray-500">
                  No records on this page
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ================= PAGINATION CONTROLS ================= */}
      <div className="flex items-center justify-end gap-4">
        <button
          className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-gray-50 transition-colors"
          disabled={page === 1}
          onClick={() => setPage(p => Math.max(1, p - 1))}
        >
          Prev
        </button>

        <span className="text-sm text-gray-600">
          Page <b>{page}</b> / <b>{totalPages}</b>
        </span>

        <button
          className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-gray-50 transition-colors"
          disabled={page === totalPages}
          onClick={() => setPage(p => Math.min(totalPages, p + 1))}
        >
          Next
        </button>
      </div>

      {/* ================= DETAIL MATRIX ================= */}
      {focusKey && (() => {
        const row = disc.issues.find((x: any) => x.key === focusKey);
        if (!row) return null;

        return (
          <div className="rounded-[2rem] border border-gray-200 p-6 bg-white shadow-card">
            <h3 className="text-lg font-semibold mb-4 text-gray-900">
              Detail for {row.itemCode}
            </h3>

            <div className="grid grid-cols-6 md:grid-cols-12 gap-2 text-xs">
              {(disc.stats.months || []).map((m: string) => (
                <div
                  key={m}
                  className={`p-2 text-center rounded-xl font-medium ${
                    row.monthsMissing?.includes(m)
                      ? "bg-red-100 text-red-700 border border-red-200"
                      : "bg-green-50 text-green-700 border border-green-200"
                  }`}
                >
                  {m}
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
