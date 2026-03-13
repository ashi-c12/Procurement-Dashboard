// // // // // // // // // // // // // ProcurementDashboard.tsx
// "use client";

// import { useEffect, useMemo, useState, useCallback } from "react";
// import * as XLSX from "xlsx";
// import {
//   ResponsiveContainer,
//   LineChart,
//   Line,
//   XAxis,
//   YAxis,
//   Tooltip,
//   CartesianGrid,
//   BarChart,
//   Bar,
//   Treemap,
//   LabelList,
// } from "recharts";


// import ForecastsTab from "../components/ForecastsTab";
// import MultiSelect from "../components/MultiSelect";
// import InsightsChatTab from "../components/InsightsChatTab";
// import StockDetailTab from "../components/StockDetailTab";
// import ProcurementOperationTab from "../components/ProcurementOperationTab";
// import { apiHistoryLong, apiMeta, apiStock } from "../Backend/api";


// /* ----------------------------------------------------------
//    Types
// ---------------------------------------------------------- */


// type ColMap = {
//   month: string;
//   itemCode: string;
//   productType: string;
//   vendor: string;    // OEM
//   vehicle: string;   // KIT ITEM (code)
//   itemDesc: string;
//   procurementQty: string;
//   stockQty?: string;
// };


// type StockRow = {
//   month: string;
//   itemCode: string;
//   vendor?: string;
//   vehicle?: string;
//   productType?: string;
//   itemDesc?: string;
//   stock: number;
// };


// type DupMode = "RAW" | "SKU";
// type DupRule = "SUM" | "MAX";
// type TabKey = "summary" | "detail" | "stockDetail" | "discrepancies" | "forecasts" | "chat" |"Procurement";
// const inYmRange = (ym: string, a: string, b: string) =>  /^\d{4}-\d{2}$/.test(ym) && ym >= a && ym <= b;

// type FilterState = {
//   itemCode: string[];
//   productType: string[];
//   vendor: string[];
//   vehicle: string[];
// };

// type DiscRow = {
//   key: string;
//   itemCode: string;
//   vendor: string;
//   vehicle: string;
//   productType: string;
//   itemDesc: string;
//   missing: number;
//   blanks: number;
//   total: number;
//   monthsSeen: Set<string>;
//   monthQty: Record<string, number>;
// };

// /* ----------------------------------------------------------
//    Helpers
// ---------------------------------------------------------- */
// const uniq = (arr: any[]) => Array.from(new Set(arr.filter(Boolean)));
// const matchSel = (val: string, sel: string[]) =>
//   !sel || sel.length === 0 ? true : sel.includes(val ?? "");


// const toNumber = (x: any) => {
//   if (x == null) return 0;
//   if (typeof x === "number" && Number.isFinite(x)) return x;
//   const s = String(x).trim();
//   if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, "")) || 0;
//   const m = s.match(/-?\d+(\.\d+)?/);
//   return m ? Number(m[0]) || 0 : 0;
// };

// const formatK = (n: number) => {
//   const v = Math.abs(n);
//   if (v >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
//   if (v >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
//   return `${Math.round(n)}`;
// };

// function coerceMonth(value: any): string {
//   if (value == null) return "";

//   if (value instanceof Date && !isNaN(value.getTime())) {
//     return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
//   }

//   const s = String(value).trim();
//   if (!s) return "";

//   let m = s.match(/\b(20\d{2})[-\/_ ]?([01]?\d)\b/);
//   if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, "0")}`;

//   const monthMap: Record<string, number> = {
//     jan: 1, january: 1,
//     feb: 2, february: 2,
//     mar: 3, march: 3,
//     apr: 4, april: 4,
//     may: 5,
//     jun: 6, june: 6,
//     jul: 7, july: 7,
//     aug: 8, august: 8,
//     sep: 9, sept: 9, september: 9,
//     oct: 10, october: 10,
//     nov: 11, november: 11,
//     dec: 12, december: 12,
//   };

//   m = s.match(/\b([A-Za-z]{3,9})[-\/_ ]?(20\d{2}|\d{2})\b/i);
//   if (m) {
//     const mm = monthMap[m[1].toLowerCase()];
//     if (mm) {
//       let year = m[2];
//       if (year.length === 2) year = Number(year) < 50 ? `20${year}` : `19${year}`;
//       return `${year}-${String(mm).padStart(2, "0")}`;
//     }
//   }

//   m = s.match(/\b(20\d{2})[-\/_ ]?([A-Za-z]{3,9})\b/i);
//   if (m) {
//     const mm = monthMap[m[2].toLowerCase()];
//     if (mm) return `${m[1]}-${String(mm).padStart(2, "0")}`;
//   }

//   const d = new Date(s);
//   if (!isNaN(d.getTime())) {
//     return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
//   }

//   return "";
// }

// const monthSort = (a: string, b: string) => {
//   const ta = Date.parse(`${a}-01`);
//   const tb = Date.parse(`${b}-01`);
//   if (isNaN(ta) || isNaN(tb)) return String(a).localeCompare(String(b));
//   return ta - tb;
// };

// const skuKey = (d: any) => `${d.itemCode}|||${d.itemDesc}|||${d.productType}`;

// function colorByDeltaRate(rate: number) {
//   const r = Math.max(-1, Math.min(1, rate || 0));
//   if (r >= 0) return `hsl(160, 65%, ${55 - Math.round(r * 25)}%)`;
//   return `hsl(10, 70%, ${60 + Math.round(Math.abs(r) * 10)}%)`;
// }

// function TreemapNode(props: any) {
//   const { x, y, width, height, name, procurement, items, fill } = props;
//   return (
//     <g>
//       <rect x={x} y={y} width={width} height={height} fill={fill} stroke="#fff" />
//       {width > 120 && height > 44 && (
//         <>
//           <text x={x + 10} y={y + 18} fontWeight={700} fontSize={12}>
//             {name}
//           </text>
//           <text x={x + 10} y={y + 36} fontSize={11}>
//             {formatK(procurement)} proc · {items} items
//           </text>
//         </>
//       )}
//     </g>
//   );
// }

// const niceM = (ym: string) => {
//   if (!ym) return "";
//   const [y, m] = ym.split("-").map(Number);
//   if (!y || !m) return ym;
//   const d = new Date(y, m - 1, 1);
//   return d.toLocaleString("en-US", { month: "short", year: "2-digit" });
// };

// const findSheetLoose = (names: string[], needle: string) => {
//   const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
//   const want = norm(needle);
//   return names.find((n) => norm(n).includes(want));
// };

// const isMonthHeader = (h: string) => !!coerceMonth(h);

// type WideToLongMap = {
//   kit?: string;
//   itemDesc?: string;
//   prodType?: string;
//   vehicle?: string;
//   code?: string;
//   vendor?: string;
// };

// // Converts wide (month columns) to long rows.
// const wideToLong = (
//   rows: any[],
//   valueField: "procurement" | "stock",
//   colMap: WideToLongMap
// ) => {
//   if (!rows?.length) return [];
//   const headers = Object.keys(rows[0] ?? {});
//   const monthHeaders = headers.filter(isMonthHeader);

//   const out: any[] = [];
//   for (const r of rows) {
//     const base = {
//       itemCode:    r[colMap.code || "Item Code"] ?? "",
//       itemDesc:    r[colMap.itemDesc || "Item Description"] ?? "",
//       productType: r[colMap.prodType || "Product type"] ?? "",
//       vehicle:     r[colMap.kit || "KIT ITEM"] ?? "",
//       platform:    colMap.vehicle ? (r[colMap.vehicle] ?? "") : "",
//       vendor:      colMap.vendor ? (r[colMap.vendor] ?? "") : "",
//     };
//     for (const mh of monthHeaders) {
//       const m = coerceMonth(mh);
//       if (!m) continue;
//       const v = toNumber(r[mh]); // keep zeros
//       out.push({
//         ...base,
//         month: m,
//         procurement: valueField === "procurement" ? v : 0,
//         stock:       valueField === "stock" ? v : 0,
//       });
//     }
//   }
//   return out;
// };

// const mergeProcAndStock = (procLong: any[], stockLong: any[]) => {
//   const key5 = (d: any) => [d.month, d.itemCode, d.itemDesc, d.productType, d.vehicle].join("|||");
//   const merged = new Map<string, any>();

//   for (const r of procLong) {
//     const k = key5(r);
//     const prev = merged.get(k);
//     if (!prev) merged.set(k, { ...r });
//     else {
//       prev.procurement = Math.max(prev.procurement, r.procurement);
//       if (!prev.vendor && r.vendor) prev.vendor = r.vendor;
//     }
//   }
//   for (const s of stockLong) {
//     const k = key5(s);
//     const prev = merged.get(k);
//     if (!prev) merged.set(k, { ...s });
//     else {
//       prev.stock = Math.max(prev.stock, s.stock);
//       if (!prev.vendor && s.vendor) prev.vendor = s.vendor;
//     }
//   }
//   return Array.from(merged.values());
// };

// // Load /public/data/History.xlsx and push merged rows into state
// async function loadFromHistoryXlsx(
//   setRows: (r: any[]) => void,
//   setIsWide: (b: boolean) => void,
//   setWideMonthHeaders: (h: string[]) => void,
//   setMapping: (m: ColMap) => void,
//   setFilter: (f: FilterState) => void,
//   setToast: (s: string) => void,
//   path = "/data/History.xlsx"
// ) {
//   const res = await fetch(path, { cache: "no-store" });
//   const buf = await res.arrayBuffer();
//   const wb = XLSX.read(buf, { type: "array", cellDates: true, cellNF: false, cellText: false });
//   console.log("Sheet names:", wb.SheetNames);
//   console.log("Selected stock sheet:", findSheetLoose(wb.SheetNames, "stock"));

//   const sheetNames = wb.SheetNames;
//   const shProc  = wb.Sheets[
//     findSheetLoose(sheetNames, "procurementdata")
//     ?? findSheetLoose(sheetNames, "procurement")
//     ?? sheetNames[0]
//   ];
//   const shStock = wb.Sheets[
//     findSheetLoose(sheetNames, "stock")
//     ?? findSheetLoose(sheetNames, "stockData")
//     ?? findSheetLoose(sheetNames, "stock Data")
//     ?? ""
//   ];

//   const procRaw  = XLSX.utils.sheet_to_json(shProc,  { defval: null, raw: true });
//   const stockRaw = shStock ? XLSX.utils.sheet_to_json(shStock, { defval: null, raw: true }) : [];

//   const procLong  = wideToLong(procRaw,  "procurement", {
//     kit: "KIT ITEM", itemDesc: "Item Description", prodType: "Product type",
//     vehicle: "Vehicle 1", code: "Item Code", vendor: "OEM"
//   });
//   const stockLong = wideToLong(stockRaw, "stock", {
//     kit: "KIT ITEM", itemDesc: "Item Description", prodType: "Product type",
//     vehicle: "Vehicle 1", code: "Item Code"
//   });

//   const mergedRows = mergeProcAndStock(procLong, stockLong);
//   setRows(mergedRows);
//   setIsWide(false);
//   setWideMonthHeaders([]);
//  setMapping({
//   month: "month",
//   itemCode: "itemCode",
//   productType: "productType",
//   vendor: "vendor",
//   vehicle: "vehicle",
//   itemDesc: "itemDesc",
//   procurementQty: "procurement",
// stockQty: "stock",    // ✅ changed this key
// });


//   setFilter({ itemCode: [], productType: [], vendor: [], vehicle: [] });
// }

// async function loadStockOnlyFromXlsx(path = "/data/History.xlsx"): Promise<StockRow[]> {
//   const res = await fetch(`${path}?t=${Date.now()}`, { cache: "no-store" });
//   const buf = await res.arrayBuffer();
//   const wb = XLSX.read(buf, { type: "array", cellDates: true, cellNF: false, cellText: false });

//   const sheetNames = wb.SheetNames;
//   const shStock = wb.Sheets[
//     findSheetLoose(sheetNames, "stock")
//     ?? findSheetLoose(sheetNames, "stockData")
//     ?? findSheetLoose(sheetNames, "stock Data")
//     ?? ""
//   ];
//   if (!shStock) return [];

//   const stockRaw = XLSX.utils.sheet_to_json(shStock, { defval: null, raw: true });
//   const stockLong = wideToLong(stockRaw, "stock", {
//     kit: "KIT ITEM",
//     itemDesc: "Item Description",
//     prodType: "Product type",
//     vehicle: "Vehicle 1",
//     code: "Item Code",
//   });

//   return stockLong.map((r: any) => ({
//     month: r.month,
//     itemCode: r.itemCode ?? "",
//     vendor: r.vendor ?? "",
//     vehicle: r.vehicle ?? "",
//     productType: r.productType ?? "",
//     itemDesc: r.itemDesc ?? "",
//     stock: Number(r.stock || 0),
//   }));
// }


// /* ----------------------------------------------------------
//    Component
// ---------------------------------------------------------- */
// export default function ProcurementDashboard() {
//   // Upload + inferred mapping
//   const [rows, setRows] = useState<any[]>([]);
//   const [mapping, setMapping] = useState<ColMap | null>(null);

//   // Meta, toast
//   const [metaErr, setMetaErr] = useState("");
//   const [toast, setToast] = useState("");
//   const [metaSpan, setMetaSpan] = useState<{first:string; last:string} | null>(null);

//   // Wide mode (kept for future flexibility; unused by default)
//   const [isWide, setIsWide] = useState(false);
//   const [wideMonthHeaders, setWideMonthHeaders] = useState<string[]>([]);

//   // Dedup choices – fixed
//   const dupMode: DupMode = "SKU";
//   const dupRule: DupRule = "MAX";

//   const [treemapMeasure, setTreemapMeasure] = useState<"proc" | "items">("proc");
//   const [activeTab, setActiveTab] = useState<TabKey>("summary");

//   // Filters
//   const [filter, setFilter] = useState<FilterState>({
//     itemCode: [],
//     productType: [],
//     vendor: [],
//     vehicle: [],
//   });

//   // 🔁 version bump to force remount of filter/tabs on new data
//   const [dataVersion, setDataVersion] = useState(0);

//   const cb = (p: string) => `${p}${p.includes("?") ? "&" : "?"}t=${Date.now()}`;

//   // central reload
// const reloadFromApi = useCallback(async () => {
//   try {
//     const histResp = await apiHistoryLong();
//     const histRows: any[] = Array.isArray(histResp?.rows) ? histResp.rows : [];

//     // Fallback to static if history is empty
//     if (!histRows.length) {
//       await loadFromHistoryXlsx(
//         setRows, setIsWide, setWideMonthHeaders, setMapping, setFilter, setToast,
//         `/data/History.xlsx?t=${Date.now()}`
//       );
//       setDataVersion(v => v + 1);
//       return;
//     }

//     // ✅ Fetch stock, then log
//     // const stockResp = await apiStock().catch(() => ({ rows: [] as StockRow[] }));
//     const stockResp = await fetch(`/api/stock?t=${Date.now()}`, { cache: "no-store" })
//     .then(r => r.json())
//     .catch(() => ({ rows: [] as StockRow[] }));
//     const stockRows: StockRow[] = Array.isArray(stockResp?.rows) ? stockResp.rows : [];

//     console.log("histRows", histRows.length);
//     console.log("stockRows", stockRows.length);
//     console.log("sampleStockRow", stockRows[0]);

//     // Merge (month, itemCode, vendor, vehicle)
//     const key4 = (d: any) =>
//       [d.month ?? "", d.itemCode ?? "", d.vendor ?? "", d.vehicle ?? ""].join("|||");

//     const merged = new Map<string, any>();
//     for (const r of histRows) merged.set(key4(r), { ...r });

//     for (const s of stockRows) {
//       const k = key4(s);
//       const prev = merged.get(k);
//       if (!prev) {
//         merged.set(k, {
//           month: s.month,
//           itemCode: s.itemCode,
//           vendor: s.vendor ?? "",
//           vehicle: s.vehicle ?? "",
//           productType: s.productType ?? "",
//           itemDesc: s.itemDesc ?? "",
//           procurement: 0,
//           stock: Number(s.stock || 0),
//         });
//       } else {
//         prev.stock = Math.max(Number(prev.stock || 0), Number(s.stock || 0));
//         if (!prev.vendor && s.vendor) prev.vendor = s.vendor;
//         if (!prev.productType && s.productType) prev.productType = s.productType;
//         if (!prev.itemDesc && s.itemDesc) prev.itemDesc = s.itemDesc;
//       }
//     }

//     const mergedRows = Array.from(merged.values());
//     console.log(
//       "rows with stock > 0",
//       mergedRows.filter(r => Number(r.stock) > 0).length
//     );

//     setRows(mergedRows);
//     setIsWide(false);
//     setWideMonthHeaders([]);
//     setMapping({
//       month: "month",
//       itemCode: "itemCode",
//       productType: "productType",
//       vendor: "vendor",
//       vehicle: "vehicle",
//       itemDesc: "itemDesc",
//       procurementQty: "procurement",
//       stockQty: "stock",
//     });
//     setFilter({ itemCode: [], productType: [], vendor: [], vehicle: [] });
//     setDataVersion(v => v + 1);
//   } catch (e) {
//     console.error("reloadFromApi failed", e);
//     try {
//       await loadFromHistoryXlsx(
//         setRows, setIsWide, setWideMonthHeaders, setMapping, setFilter, setToast,
//         `/data/History.xlsx?t=${Date.now()}`
//       );
//       setDataVersion(v => v + 1);
//     } catch {
//       setRows([]);
//       setMapping(null as any);
//     }
//   }
// }, []);
//   /* ---------------------------
//      Discrepancies UI state
//   --------------------------- */
//   const [discFocusKey, setDiscFocusKey] = useState<string>("");
//   const [discMinMissing, setDiscMinMissing] = useState<1 | 6 | 12>(1);
//   const [discMissingFilter, setDiscMissingFilter] = useState<number | undefined>(undefined);

//   /* ---------------------------
//      Upload finished callback
//   --------------------------- */
//   const handleHistoryUpdated = useCallback(async (meta?: any) => {
//     if (meta?.span?.last) setToast(`✅ Data refreshed till ${meta.span.last}`);

//     await reloadFromApi();

//     // Reset all filters & discrepancies UI
//     setFilter({ itemCode: [], productType: [], vendor: [], vehicle: [] });
//     setDiscMissingFilter(undefined);
//     setDiscFocusKey("");

//     // Optionally auto-adjust month range from meta
//     if (meta?.span?.first && meta?.span?.last) {
//       try {
//         const allMonths: string[] = [];
//         let [y1, m1] = meta.span.first.split("-").map(Number);
//         let [y2, m2] = meta.span.last.split("-").map(Number);
//         const d1 = new Date(y1, m1 - 1, 1);
//         const d2 = new Date(y2, m2 - 1, 1);
//         while (d1 <= d2) {
//           allMonths.push(`${d1.getFullYear()}-${String(d1.getMonth() + 1).padStart(2, "0")}`);
//           d1.setMonth(d1.getMonth() + 1);
//         }
//         setMonthRange([0, Math.max(0, allMonths.length - 1)]);
//       } catch (err) {
//         console.warn("failed to reset month range", err);
//       }
//     }
//   }, [reloadFromApi]);

  

// useEffect(() => {
//   setMetaErr("");
//   apiMeta()
//     .then((j) => {
//       const span = j?.span || {};
//       const first = /^\d{4}-\d{2}$/.test(span.first) ? span.first : undefined;
//       const last  = /^\d{4}-\d{2}$/.test(span.last)  ? span.last  : undefined;
//       if (first && last) setMetaSpan({ first, last });
//     })
//     .catch((e: any) => setMetaErr(e?.message || "Failed to load meta"));
// }, []);

//   useEffect(() => {
//     reloadFromApi();
//   }, [reloadFromApi]);

//   /* ---------------------------
//      Normalize rows (wide OR long)
//   --------------------------- */
//   const data = useMemo(() => {
//     if (!mapping) return [] as any[];

//     if (isWide && wideMonthHeaders.length) {
//       const out: any[] = [];
//       for (const r of rows) {
//         for (const mh of wideMonthHeaders) {
//           const qty = toNumber((r as any)[mh as any]);
//           const monthStr = coerceMonth(mh);
//           if (!monthStr) continue;
//           if (!qty && !String((r as any)[mh as any] ?? "").trim()) continue;

//           out.push({
//             month: monthStr,
//             itemCode: (r as any)[mapping.itemCode] ?? "",
//             productType: (r as any)[mapping.productType] ?? "",
//             vendor: (r as any)[mapping.vendor] ?? "",
//             vehicle: mapping.vehicle ? (r as any)[mapping.vehicle] ?? "" : "",
//             itemDesc: mapping.itemDesc ? (r as any)[mapping.itemDesc] ?? "" : "",
//             procurement: qty,
//             stock: 0,
//           });
//         }
//       }
//       return out;
//     }

//     let arr = (rows as any[])
//       .map((r) => {
//         const monthStr = coerceMonth((r as any)[mapping.month]);
//         //if (!monthStr || (monthStr.endsWith("-01") && monthStr !== "2024-01")) return null;
//         if (!monthStr) return null;
//         return {
//           month: monthStr,
//           itemCode: (r as any)[mapping.itemCode] ?? "",
//           productType: (r as any)[mapping.productType] ?? "",
//           vendor: (r as any)[mapping.vendor] ?? "",
//           vehicle: mapping.vehicle ? (r as any)[mapping.vehicle] ?? "" : "",
//           itemDesc: mapping.itemDesc ? (r as any)[mapping.itemDesc] ?? "" : "",
//           procurement: toNumber((r as any)[mapping.procurementQty]),
//           stock: mapping.stockQty ? toNumber((r as any)[mapping.stockQty]) : 0,
//         };
//       })
//       .filter(Boolean) as any[];

// const presentMonths = Array.from(new Set(arr.map(d => d.month)))
//   .filter(m => /^\d{4}-\d{2}$/.test(m))
//   .sort();

// if (!presentMonths.length) return [];

// const mergedFirst = presentMonths[0];
// const mergedLast  = presentMonths[presentMonths.length - 1];

// const clampFirst = metaSpan?.first && metaSpan.first < mergedFirst ? metaSpan.first : mergedFirst;
// const clampLast  = metaSpan?.last  && metaSpan.last  > mergedLast  ? metaSpan.last  : mergedLast;

// arr = arr.filter(d => inYmRange(d.month, clampFirst, clampLast));
// return arr;

//   }, [rows, mapping, isWide, wideMonthHeaders, metaSpan]);



//   /* ---------------------------
//      Month range & options
//   --------------------------- */
//   const [monthRange, setMonthRange] = useState<[number, number]>([0, 0]);

//   const monthsAll = useMemo(() => uniq(data.map((d) => d.month)).sort(monthSort), [data]);
//   const months = monthsAll;

//   useEffect(() => {
//     if (months.length) setMonthRange([0, months.length - 1]);
//   }, [months.length]);

//   const selectedMonths = useMemo(
//     () => months.slice(monthRange[0], monthRange[1] + 1),
//     [months, monthRange]
//   );

//   const baseForOpts = useMemo(
//     () => data.filter((d) => selectedMonths.includes(d.month)),
//     [data, selectedMonths]
//   );

//   const itemCodes = useMemo(
//     () =>
//       uniq(
//         baseForOpts
//           .filter(
//             (d) =>
//               matchSel(d.vendor, filter.vendor) &&
//               matchSel(d.vehicle, filter.vehicle) &&
//               matchSel(d.productType, filter.productType)
//           )
//           .map((d) => d.itemCode)
//       ).sort(),
//     [baseForOpts, filter.vendor, filter.vehicle, filter.productType]
//   );

//   const productTypes = useMemo(
//     () =>
//       uniq(
//         baseForOpts
//           .filter(
//             (d) =>
//               matchSel(d.itemCode, filter.itemCode) &&
//               matchSel(d.vendor, filter.vendor) &&
//               matchSel(d.vehicle, filter.vehicle)
//           )
//           .map((d) => d.productType)
//       ).sort(),
//     [baseForOpts, filter.itemCode, filter.vendor, filter.vehicle]
//   );

//   const vendors = useMemo(
//     () =>
//       uniq(
//         baseForOpts
//           .filter(
//             (d) =>
//               matchSel(d.itemCode, filter.itemCode) &&
//               matchSel(d.vehicle, filter.vehicle) &&
//               matchSel(d.productType, filter.productType)
//           )
//           .map((d) => d.vendor)
//       ).sort(),
//     [baseForOpts, filter.itemCode, filter.vehicle, filter.productType]
//   );

//   const vehicles = useMemo(
//     () =>
//       uniq(
//         baseForOpts
//           .filter(
//             (d) =>
//               matchSel(d.itemCode, filter.itemCode) &&
//               matchSel(d.vendor, filter.vendor) &&
//               matchSel(d.productType, filter.productType)
//           )
//           .map((d) => d.vehicle)
//       ).sort(),
//     [baseForOpts, filter.itemCode, filter.vendor, filter.productType]
//   );

//   const uniItemCodes = useMemo(() => uniq(baseForOpts.map(d => d.itemCode)).sort(), [baseForOpts]);
//   const uniProdTypes = useMemo(() => uniq(baseForOpts.map(d => d.productType)).sort(), [baseForOpts]);
//   const uniVendors   = useMemo(() => uniq(baseForOpts.map(d => d.vendor)).sort(), [baseForOpts]);
//   const uniVehicles  = useMemo(() => uniq(baseForOpts.map(d => d.vehicle)).sort(), [baseForOpts]);

//   const disabledOpts = {
//     itemCode:   uniItemCodes.filter(v => !itemCodes.includes(v)),
//     productType:uniProdTypes.filter(v => !productTypes.includes(v)),
//     vendor:     uniVendors.filter(v => !vendors.includes(v)),
//     vehicle:    uniVehicles.filter(v => !vehicles.includes(v)),
//   };

//   const effective = {
//     itemCode:    filter.itemCode.filter(v => itemCodes.includes(v)),
//     productType: filter.productType.filter(v => productTypes.includes(v)),
//     vendor:      filter.vendor.filter(v => vendors.includes(v)),
//     vehicle:     filter.vehicle.filter(v => vehicles.includes(v)),
//   };

//   const filterKey = useMemo(
//     () =>
//       [
//         effective.itemCode.join("|"),
//         effective.productType.join("|"),
//         effective.vendor.join("|"),
//         effective.vehicle.join("|"),
//       ].join("||"),
//     [effective.itemCode, effective.productType, effective.vendor, effective.vehicle]
//   );

//   const fdata = useMemo(
//     () =>
//       data.filter(
//         (d) =>
//           selectedMonths.includes(d.month) &&
//           matchSel(d.itemCode,    effective.itemCode) &&
//           matchSel(d.productType, effective.productType) &&
//           matchSel(d.vendor,      effective.vendor) &&
//           matchSel(d.vehicle,     effective.vehicle)
//       ),
//     [data, selectedMonths, effective.itemCode, effective.productType, effective.vendor, effective.vehicle]
//   );

  
//   /* ---------------------------
//      KPIs / derived
//   --------------------------- */
//   const kpi = useMemo(
//     () => ({
//       uniqItems: uniq(fdata.map((d) => d.itemCode)).length,
//       uniqProdTypes: uniq(fdata.map((d) => d.productType)).length,
//       uniqVendors: uniq(fdata.map((d) => d.vendor)).length,
//     }),
//     [fdata]
//   );

//   const totals = useMemo(
//     () => ({
//       proc: fdata.reduce((s, d) => s + d.procurement, 0),
//       stock: fdata.reduce((s, d) => s + d.stock, 0),
//     }),
//     [fdata]
//   );

//   function dedupeRows(rowsForMonth: any[]) {
//     if (dupMode === "RAW") return rowsForMonth;
//     const bySKU = new Map<string, { procurement: number; stock: number; any: any }>();
//     rowsForMonth.forEach((r) => {
//       const key = skuKey(r);
//       const prev = bySKU.get(key);
//       if (!prev) bySKU.set(key, { procurement: r.procurement, stock: r.stock, any: r });
//       else {
//         if (dupRule === "SUM") {
//           prev.procurement += r.procurement;
//           prev.stock += r.stock;
//         } else {
//           prev.procurement = Math.max(prev.procurement, r.procurement);
//           prev.stock = Math.max(prev.stock, r.stock);
//         }
//       }
//     });
//     return Array.from(bySKU.values()).map((v) => ({
//       ...v.any,
//       procurement: v.procurement,
//       stock: v.stock,
//     }));
//   }

//   const trend = useMemo(() => {
//     const byMonth = new Map<string, any[]>();
//     fdata.forEach((d) => byMonth.get(d.month)?.push(d) ?? byMonth.set(d.month, [d]));
//     const series = Array.from(byMonth.entries()).map(([month, arr]) => {
//       const rows = dedupeRows(arr);
//       const sum = rows.reduce((s, r) => s + r.procurement, 0);
//       return { month, value: sum };
//     });
//     return series.sort((a, b) => monthSort(a.month, b.month));
//   }, [fdata]);

//   const effectiveMonth =
//     selectedMonths[selectedMonths.length - 1] || months[months.length - 1] || "";

//   const vendorTable = useMemo(() => {
//     const group = new Map<string, number>();
//     fdata.forEach((d) => {
//       const v = d.vendor || "(Unknown)";
//       group.set(v, (group.get(v) || 0) + (d.procurement || 0));
//     });
//     return Array.from(group.entries())
//       .map(([vendor, procurement]) => ({ vendor, procurement }))
//       .sort((a, b) => b.procurement - a.procurement)
//       .slice(0, 200);
//   }, [fdata]);

//   const vendorAgg = useMemo(() => {
//     const m: Map<string, { proc: number; stock: number; items: Set<string> }> = new Map();
//     fdata.forEach((d) => {
//       if (d.month === effectiveMonth) {
//         const o = m.get(d.vendor) ?? { proc: 0, stock: 0, items: new Set<string>() };
//         o.proc += d.procurement;
//         o.stock += d.stock;
//         o.items.add(d.itemDesc || d.itemCode);
//         m.set(d.vendor, o);
//       }
//     });
//     return Array.from(m.entries())
//       .map(([vendor, o]) => {
//         const items = o.items.size;
//         const delta = o.stock - o.proc;
//         const rate = o.proc ? delta / o.proc : 0;
//         return { vendor: vendor || "(Unknown)", procurement: o.proc, items, deltaRate: rate };
//       })
//       .sort((a, b) => b.procurement - a.procurement);
//   }, [fdata, effectiveMonth]);

//   const treemapChildren = useMemo(
//     () =>
//       vendorAgg.map((v) => ({
//         name: v.vendor,
//         size: treemapMeasure === "proc" ? Math.max(v.procurement, 0.0001) : Math.max(v.items, 0.0001),
//         procurement: v.procurement,
//         items: v.items,
//         fill: colorByDeltaRate(v.deltaRate),
//       })),
//     [vendorAgg, treemapMeasure]
//   );

//   const hasData = rows.length > 0 && !!mapping;

//   const detailRows = useMemo(() => {
//     const monthRows = fdata.filter((d) => d.month === effectiveMonth);
//     return monthRows.map((r) => ({
//       item: r.itemDesc || r.itemCode,
//       productType: r.productType || "-",
//       vendor: r.vendor || "-",
//       vehicle: r.vehicle || "-",
//       volume: r.procurement || 0,
//     }));
//   }, [fdata, effectiveMonth]);

//   const maxVolume = Math.max(1, ...detailRows.map((d) => d.volume));
//   const [page, setPage] = useState(1);
//   const pageSize = 15;
//   const totalPages = Math.max(1, Math.ceil(detailRows.length / pageSize));
//   useEffect(() => {
//     setPage(1);
//   }, [effectiveMonth, filter, rows.length]);
//   const pageRows = useMemo(
//     () => detailRows.slice((page - 1) * pageSize, page * pageSize),
//     [detailRows, page]
//   );

//   /* ---------------------------
//      Discrepancies calc
//   --------------------------- */
//   const disc = useMemo(() => {
//     const windowMonths = selectedMonths;
//     if (!windowMonths.length) {
//       return {
//         stats: { skus: 0, missingCells: 0, blanks: 0, months: windowMonths, completes: 0 },
//         issues: [] as DiscRow[],
//         completes: [] as DiscRow[],
//         dist: [] as { missing: number; groups: number }[],
//       };
//     }

//     const byKey = new Map<string, DiscRow>();
//     const histMap = new Map<number, number>();

//     for (const d of fdata) {
//       if (!windowMonths.includes(d.month)) continue;

//       const key = `${d.itemCode}|||${d.vendor}|||${d.vehicle}`;
//       let o = byKey.get(key);
//       if (!o) {
//         o = {
//           key,
//           itemCode: d.itemCode || "",
//           vendor: d.vendor || "",
//           vehicle: d.vehicle || "",
//           productType: d.productType || "",
//           itemDesc: d.itemDesc || "",
//           missing: 0,
//           blanks: 0,
//           total: 0,
//           monthsSeen: new Set<string>(),
//           monthQty: {},
//         };
//         byKey.set(key, o);
//       }

//       const qty = Number.isFinite(d.procurement) ? d.procurement : 0;

//       if (qty > 0) {
//         o.monthsSeen.add(d.month);
//         o.monthQty[d.month] = (o.monthQty[d.month] || 0) + qty;
//         o.total += qty;
//       } else {
//         o.blanks++;
//       }

//       if (!d.itemCode) o.blanks++;
//       if (!d.vendor) o.blanks++;
//       if (!d.vehicle) o.blanks++;
//     }

//     const issues: DiscRow[] = [];
//     const completes: DiscRow[] = [];

//     for (const o of byKey.values()) {
//       o.missing = Math.max(0, windowMonths.length - o.monthsSeen.size);
//       histMap.set(o.missing, (histMap.get(o.missing) ?? 0) + 1);

//       if (o.missing === 0 && o.blanks === 0) {
//         completes.push(o);
//       } else if (o.missing >= discMinMissing || o.blanks > 0) {
//         issues.push(o);
//       }
//     }

//     issues.sort((a, b) =>
//       b.missing !== a.missing ? b.missing - a.missing : b.total - a.total
//     );
//     completes.sort((a, b) => (b.total - a.total) || a.itemCode.localeCompare(b.itemCode));

//     const stats = {
//       skus: issues.length,
//       missingCells: issues.reduce((s, r) => s + r.missing, 0),
//       blanks: issues.reduce((s, r) => s + r.blanks, 0),
//       months: windowMonths,
//       completes: completes.length,
//     };

//     const dist = Array.from(histMap.entries())
//       .sort((a, b) => a[0] - b[0])
//       .map(([missing, groups]) => ({ missing, groups }));

//     return { stats, issues, completes, dist };
//   // eslint-disable-next-line react-hooks/exhaustive-deps
//   }, [fdata, selectedMonths.join("|"), discMinMissing, filterKey]);

//   const tableRows = useMemo(() => {
//     if (discMissingFilter === 0) return disc.completes;
//     if (discMissingFilter === undefined) return disc.issues;
//     return disc.issues.filter((r) => r.missing === discMissingFilter);
//   }, [discMissingFilter, disc.issues, disc.completes]);

//   const derivedDiscFocusKey = useMemo(() => {
//     if (tableRows.some((x) => x.key === discFocusKey)) return discFocusKey;
//     return tableRows[0]?.key ?? "";
//   }, [tableRows, discFocusKey]);

//   /* ---------------------------
//      Single-selection strings
//   --------------------------- */
//   const pickFirst = (arr: string[]) => (arr.length ? arr[0] : "");
//   const selectedVendor = pickFirst(filter.vendor);
//   const selectedKit = pickFirst(filter.vehicle);
//   const selectedItemCode = pickFirst(filter.itemCode);

  
//   /* ---------------------------
//      UI
//   --------------------------- */
//   return (
//     <div className="p-6 space-y-6">
//       {/* Header / Upload */}
//       <div className="flex items-center justify-between">
//         <div>
//           <h1 className="text-[24px] font-black uppercase text-gray-900 tracking-wide px-5 py-3 bg-gradient-to-r from-gray-200 to-gray-50 rounded-lg shadow-md border border-gray-300">
//             Historical Procurement Summary Dashboard
//           </h1>
//           {metaErr && <div className="text-xs text-amber-700 mt-1">{metaErr}</div>}
//           {toast && <div className="text-xs text-green-700 mt-1">{toast}</div>}
//           <p className="text-sm text-gray-600 mt-2 text-center font-medium tracking-wide">
//             Data-driven insights for procurement trends and stock efficiency
//           </p>
//         </div>
//       </div>

//       {/* Filters & Month Range (keyed to remount on new data) */}
//       {hasData && (
//         <div key={`filters-${dataVersion}`}>
//           <div className="filter-panel space-y-3">
//             <div className="text-sm font-medium">Month Range</div>
//             <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
//               <div className="col-span-2">
//                 <input
//                   type="range"
//                   className="w-full accent-blue-600"
//                   min={0}
//                   max={Math.max(0, months.length - 1)}
//                   value={monthRange[0]}
//                   onChange={(e) => setMonthRange([Math.min(+e.target.value, monthRange[1]), monthRange[1]])}
//                 />
//                 <input
//                   type="range"
//                   className="w-full accent-blue-600 mt-2"
//                   min={0}
//                   max={Math.max(0, months.length - 1)}
//                   value={monthRange[1]}
//                   onChange={(e) => setMonthRange([monthRange[0], Math.max(+e.target.value, monthRange[0])])}
//                 />
//               </div>
//               <div className="text-sm text-gray-700">
//                 Selected: <b>{selectedMonths[0] || "—"}</b> →{" "}
//                 <b>{selectedMonths[selectedMonths.length - 1] || "—"}</b>
//                 <div className="text-xs text-gray-500 mt-1">
//                   Data span:{" "}
//                   {months.length ? `${months[0]} – ${months[months.length - 1]} (${months.length} mo)` : "–"}
//                 </div>
//               </div>
//             </div>
//           </div>

//           {/* Dependent filters */}
//           <div className="grid grid-cols-1 md:grid-cols-5 gap-3 mt-3">
//             <MultiSelect
//               key={`item-${dataVersion}`}
//               label="Item Code"
//               options={uniItemCodes}
//               values={filter.itemCode}
//               disabledValues={disabledOpts.itemCode}
//               onChange={(vals) => setFilter((f) => ({ ...f, itemCode: vals }))}
//               placeholder="Select..."
//             />
//             <MultiSelect
//               key={`ptype-${dataVersion}`}
//               label="Product Type"
//               options={uniProdTypes}
//               values={filter.productType}
//               disabledValues={disabledOpts.productType}
//               onChange={(vals) => setFilter((f) => ({ ...f, productType: vals }))}
//               placeholder="Select..."
//             />
//             <MultiSelect
//               key={`vendor-${dataVersion}`}
//               label="Vendor (OEM)"
//               options={uniVendors}
//               values={filter.vendor}
//               disabledValues={disabledOpts.vendor}
//               onChange={(vals) => setFilter((f) => ({ ...f, vendor: vals }))}
//               placeholder="Select..."
//             />
//             <MultiSelect
//               key={`veh-${dataVersion}`}
//               label="KIT Item"
//               options={uniVehicles}
//               values={filter.vehicle}
//               disabledValues={disabledOpts.vehicle}
//               onChange={(vals) => setFilter((f) => ({ ...f, vehicle: vals }))}
//               placeholder="Select..."
//             />
//             <div className="text-xs text-gray-600 flex items-end justify-end">
//               <div className="px-3 py-2 rounded-lg border bg-white">
//                 Selected Month:{" "}
//                 <b>
//                   {selectedMonths[0] || "—"} → {selectedMonths[selectedMonths.length - 1] || "—"}
//                 </b>
//               </div>
//             </div>
//           </div>
//         </div>
//       )}

//       {/* KPIs */}
//       {hasData && (
//         <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
//           <div className="rounded-2xl border shadow-sm p-5 bg-white">
//             <div className="text-xs uppercase text-gray-600">Unique Item Codes</div>
//             <div className="text-3xl font-bold">{kpi.uniqItems}</div>
//           </div>
//           <div className="rounded-2xl border shadow-sm p-5 bg-white">
//             <div className="text-xs uppercase text-gray-600"># Product Types</div>
//             <div className="text-3xl font-bold">{kpi.uniqProdTypes}</div>
//           </div>
//           <div className="rounded-2xl border shadow-sm p-5 bg-white">
//             <div className="text-xs uppercase text-gray-600"># Vendors</div>
//             <div className="text-3xl font-bold">{kpi.uniqVendors}</div>
//           </div>
//           <div className="rounded-2xl border shadow-sm p-5 bg-white">
//             <div className="text-xs uppercase text-gray-600">Selected Month</div>
//             <div className="text-2xl font-semibold">
//               {selectedMonths[0] || "—"} → {selectedMonths[selectedMonths.length - 1] || "—"}
//             </div>
//           </div>
//           <div className="rounded-2xl border shadow-sm p-5 bg-white">
//             <div className="text-xs uppercase text-gray-600">Totals (current filters)</div>
//             <div className="text-sm">
//               Proc: {formatK(totals.proc)} ({Math.round(totals.proc).toLocaleString()})
//             </div>
//           </div>
//         </div>
//       )}

//       {/* Tabs (keyed to dataVersion so content re-syncs) */}
//       {hasData && (
//         <div className="rounded-2xl border shadow-sm bg-white" key={`tabs-${dataVersion}`}>
//           <div role="tablist" className="flex gap-1 border-b bg-gray-50 px-2 rounded-t-2xl">
//             {(
//               [
//                 { key: "summary", label: "Summary" },
//                 { key: "stockDetail", label: "Stock Detail" },
//                 { key: "discrepancies", label: "Discrepancies" },
//                 { key: "forecasts", label: "Forecasts" },
//                 { key: "detail", label: "Procurement Detail" },
//                 { key: "Procurement", label: "Procurement" },
//                 { key: "chat", label: "Chat (Agent)" },
//               ] as { key: TabKey; label: string }[]
//             ).map((t) => (
//               <button
//                 key={t.key}
//                 role="tab"
//                 aria-selected={activeTab === t.key}
//                 className={`px-4 py-2 text-sm font-medium rounded-t-xl ${
//                   activeTab === t.key ? "bg-white border-x border-t -mb-px" : "text-gray-600 hover:text-gray-900"
//                 }`}
//                 onClick={() => setActiveTab(t.key)}
//               >
//                 {t.label}
//               </button>
//             ))}
//           </div>

//           <div className="p-6">
//             {/* SUMMARY */}
//             {activeTab === "summary" && (
//               <div className="space-y-6">
//                 <div className="rounded-xl border">
//                   <div className="text-lg font-medium p-4 pb-0">
//                     Historical Monthly Procurement Trend
//                   </div>
//                   <div className="h-96 p-4">
//                     <ResponsiveContainer width="100%" height="100%">
//                       <LineChart data={trend} margin={{ top: 20, right: 30, left: 10, bottom: 60 }}>
//                         <CartesianGrid stroke="#e5e7eb" />
//                         <XAxis
//                           dataKey="month"
//                           angle={-60}
//                           textAnchor="end"
//                           interval="preserveStartEnd"
//                           tickMargin={14}
//                         />
//                         <YAxis tickFormatter={formatK} />
//                         <Tooltip
//                           formatter={(v: any) => Number(v).toLocaleString()}
//                           labelFormatter={(lab) => `Month: ${lab}`}
//                         />
//                         <Line type="monotone" dataKey="value" stroke="#2563eb" strokeWidth={3} dot={{ r: 3, fill: "#2563eb" }} activeDot={{ r: 6, fill: "#60a5fa" }}>
//                           <LabelList dataKey="value" position="top" formatter={(v: any) => formatK(Number(v))} />
//                         </Line>
//                       </LineChart>
//                     </ResponsiveContainer>
//                   </div>
//                 </div>

//                 <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
//                   {/* Top Products */}
//                   <div className="rounded-xl border p-6">
//                     <div className="text-lg font-medium mb-3">
//                       Top 10 Procurement Products (by Product Type)
//                     </div>
//                     <div className="h-80">
//                       <ResponsiveContainer width="100%" height="100%">
//                         <BarChart
//                           data={(() => {
//                             const monthRows = dedupeRows(
//                               fdata.filter(
//                                 (d) => d.month === (selectedMonths[selectedMonths.length - 1] || months[months.length - 1] || "")
//                               )
//                             );
//                             const acc = new Map<string, number>();
//                             monthRows.forEach((r) => {
//                               const k = r.productType || "(Unknown)";
//                               acc.set(k, (acc.get(k) || 0) + r.procurement);
//                             });
//                             return Array.from(acc.entries())
//                               .map(([name, value]) => ({ name, value }))
//                               .sort((a, b) => b.value - a.value)
//                               .slice(0, 10);
//                           })()}
//                           layout="vertical"
//                           margin={{ left: 40, right: 20 }}
//                         >
//                           <CartesianGrid strokeDasharray="3 3" />
//                           <XAxis type="number" tickFormatter={formatK} />
//                           <YAxis dataKey="name" type="category" width={180} />
//                           <Tooltip formatter={(v: any) => Number(v).toLocaleString()} />
//                           <Bar dataKey="value">
//                             <LabelList dataKey="value" position="right" formatter={(v: any) => formatK(Number(v))} />
//                           </Bar>
//                         </BarChart>
//                       </ResponsiveContainer>
//                     </div>
//                   </div>

//                   {/* Table: Procurement by Vendor */}
//                   <div className="rounded-xl border p-6">
//                     <div className="text-lg font-medium mb-3">
//                       Procurement by Vendor (sum of selected months)
//                     </div>
//                     <div className="h-80 overflow-auto rounded-lg border">
//                       <table className="min-w-full text-sm">
//                         <thead className="sticky top-0 bg-white">
//                           <tr>
//                             <th className="p-2 text-left w-[70%]">Vendor (OEM)</th>
//                             <th className="p-2 text-right">Procurement</th>
//                           </tr>
//                         </thead>
//                         <tbody>
//                           {vendorTable.map((r, i) => (
//                             <tr key={i} className={i % 2 ? "bg-gray-50" : ""}>
//                               <td className="p-2">{r.vendor}</td>
//                               <td className="p-2 text-right">{Math.round(r.procurement).toLocaleString()}</td>
//                             </tr>
//                           ))}
//                         </tbody>
//                       </table>
//                     </div>
//                   </div>

//                   {/* Treemap */}
//                   <div className="rounded-xl border p-6">
//                     <div className="flex items-center justify-between mb-3">
//                       <div className="text-lg font-medium">Vendors - Size &amp; Health</div>
//                       <div className="flex items-center gap-2 text-sm">
//                         <label className="text-gray-600">Metric:</label>
//                         <select
//                           className="select"
//                           value={treemapMeasure}
//                           onChange={(e) => setTreemapMeasure(e.target.value as "proc" | "items")}
//                         >
//                           <option value="proc">Procurement</option>
//                           <option value="items"># Items</option>
//                         </select>
//                       </div>
//                     </div>
//                     <div className="text-xs text-gray-600 mb-2">
//                       <span
//                         className="inline-block w-3 h-3 rounded-sm align-middle mr-1"
//                         style={{ backgroundColor: "hsl(145,55%,40%)" }}
//                       />
//                       Surplus
//                       <span className="mx-2">|</span>
//                       <span
//                         className="inline-block w-3 h-3 rounded-sm align-middle mr-1"
//                         style={{ backgroundColor: "hsl(0,65%,60%)" }}
//                       />
//                       Deficit
//                     </div>
//                     <div className="h-80">
//                       <ResponsiveContainer width="100%" height="100%">
//                         <Treemap
//                           data={treemapChildren}
//                           dataKey="size"
//                           nameKey="name"
//                           aspectRatio={4 / 3}
//                           content={<TreemapNode />}
//                           isAnimationActive={false}
//                         />
//                       </ResponsiveContainer>
//                     </div>
//                   </div>
//                 </div>
//               </div>
//             )}

//             {/* PROCUREMENT DETAIL */}
//             {activeTab === "detail" && (
//               <div className="space-y-4">
//                 <div className="flex items-center justify-between">
//                   <h2 className="text-lg font-semibold">Procurement Detail — {effectiveMonth || "—"}</h2>
//                   <div className="text-sm text-gray-600">Rows: {detailRows.length.toLocaleString()}</div>
//                 </div>
//                 <div className="rounded-xl border overflow-hidden">
//                   <table className="min-w-full text-sm">
//                     <thead className="bg-gray-50">
//                       <tr>
//                         <th className="p-2 text-left w-[28%]">Item</th>
//                         <th className="p-2 text-left w-[14%]">Product type</th>
//                         <th className="p-2 text-left w-[28%]">Vendor</th>
//                         <th className="p-2 text-left w-[10%]">KIT Item</th>
//                         <th className="p-2 text-left">Procurement</th>
//                       </tr>
//                     </thead>
//                     <tbody>
//                       {pageRows.map((r, i) => (
//                         <tr key={i} className={i % 2 ? "bg-gray-50" : ""}>
//                           <td className="p-2">{r.item || "-"}</td>
//                           <td className="p-2">{r.productType}</td>
//                           <td className="p-2">{r.vendor}</td>
//                           <td className="p-2">{r.vehicle}</td>
//                           <td className="p-2">
//                             <div className="flex items-center gap-3">
//                               <div className="relative w-full h-2 bg-gray-200 rounded">
//                                 <div
//                                   className="absolute left-0 top-0 h-2 rounded bg-blue-600"
//                                   style={{ width: `${Math.max(2, (r.volume / Math.max(1, maxVolume)) * 100)}%` }}
//                                 />
//                               </div>
//                               <span className="whitespace-nowrap text-gray-700">
//                                 {r.volume.toLocaleString()}
//                               </span>
//                             </div>
//                           </td>
//                         </tr>
//                       ))}
//                     </tbody>
//                   </table>
//                 </div>
//                 <div className="flex items-center justify-end gap-2">
//                   <button
//                     className="px-3 py-1 border rounded disabled:opacity-50"
//                     disabled={page <= 1}
//                     onClick={() => setPage((p) => Math.max(1, p - 1))}
//                   >
//                     Prev
//                   </button>
//                   <span className="text-sm text-gray-600">
//                     Page {page} / {totalPages}
//                   </span>
//                   <button
//                     className="px-3 py-1 border rounded disabled:opacity-50"
//                     disabled={page >= totalPages}
//                     onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
//                   >
//                     Next
//                   </button>
//                 </div>
//               </div>
//             )}

//             {/* STOCK DETAIL */}
//             {activeTab === "stockDetail" && (
//               <StockDetailTab
//                 key={`stock-${dataVersion}`}
//                 data={fdata}
//                 selectedMonths={selectedMonths}
//                 filters={{
//                   itemCode: effective.itemCode,
//                   productType: effective.productType,
//                   vehicle: effective.vehicle,
//                 }}
//                 // 👇 ADD THIS LINE
//                 onStockFileUploaded={reloadFromApi}
//               />
//             )}


//             {/* DISCREPANCIES */}
//             {activeTab === "discrepancies" && (
//               <div className="space-y-6">
//                 <div className="flex items-center justify-between">
//                   <h2 className="text-lg font-semibold">Data Discrepancies - Missing Months</h2>
//                   <div className="text-sm text-gray-600">
//                     In window: <b>{selectedMonths[0] || "—"}</b> →{" "}
//                     <b>{selectedMonths[selectedMonths.length - 1] || "—"}</b>{" "}
//                     ({selectedMonths.length} mo)
//                   </div>
//                 </div>

//                 {/* Distribution */}
//                 <div className="rounded-xl border p-4">
//                   <div className="flex items-center justify-between mb-2">
//                     <div className="text-lg font-medium">Distribution of Missing Months per SKU</div>
//                     <div className="flex items-center gap-2 text-xs">
//                       {discMissingFilter !== undefined && (
//                         <>
//                           <span>
//                             Filtering: exactly <b>{discMissingFilter}</b> missing month(s)
//                           </span>
//                           <button
//                             className="px-2 py-1 border rounded bg-white hover:bg-gray-50"
//                             onClick={() => setDiscMissingFilter(undefined)}
//                           >
//                             Clear filter
//                           </button>
//                         </>
//                       )}
//                     </div>
//                   </div>
//                   <div className="h-64">
//                     <ResponsiveContainer width="100%" height="100%">
//                       <BarChart data={disc.dist} margin={{ top: 16, right: 24, left: 8, bottom: 32 }}>
//                         <CartesianGrid strokeDasharray="3 3" />
//                         <XAxis
//                           dataKey="missing"
//                           tickMargin={8}
//                           label={{ value: "Number of Missing Months", position: "insideBottom", offset: -6 }}
//                         />
//                         <YAxis
//                           tickMargin={8}
//                           label={{ value: "Number of Item Groups", angle: -90, position: "insideLeft" }}
//                         />
//                         <Tooltip
//                           formatter={(v: any, n: string) =>
//                             n === "groups" ? [`${v} item group(s)`, "Groups"] : [v, "Missing"]
//                           }
//                           labelFormatter={(lab) => `Missing: ${lab} month(s)`}
//                         />
//                         <Bar
//                           dataKey="groups"
//                           cursor="pointer"
//                           onClick={(d) => setDiscMissingFilter((d as any).missing as number)}
//                         >
//                           <LabelList dataKey="groups" position="top" />
//                         </Bar>
//                       </BarChart>
//                     </ResponsiveContainer>
//                   </div>
//                   <div className="text-xs text-gray-600 mt-2">
//                     Click a bar to filter the table to SKUs with exactly that many missing months.
//                   </div>
//                 </div>

//                 {/* Issues table */}
//                 <div className="rounded-xl border overflow-hidden">
//                   <table className="min-w-full text-sm">
//                     <thead className="bg-gray-50">
//                       <tr>
//                         <th className="p-2 text-left w-[14%]">Kit Item</th>
//                         <th className="p-2 text-left w-[28%]">Vendor (OEM)</th>
//                         <th className="p-2 text-left w-[14%]">Item Code</th>
//                         <th className="p-2 text-left">Item</th>
//                         <th className="p-2 text-right w-[12%]">
//                           {discMissingFilter === 0
//                             ? "Missing Months (0)"
//                             : discMissingFilter === undefined
//                             ? "Missing Months"
//                             : `Missing Months (${discMissingFilter})`}
//                         </th>
//                       </tr>
//                     </thead>
//                     <tbody>
//                       {tableRows.map((r, i) => (
//                         <tr
//                           key={r.key}
//                           className={`${i % 2 ? "bg-gray-50" : ""} hover:bg-blue-50 cursor-pointer ${
//                             derivedDiscFocusKey === r.key ? "outline outline-2 outline-blue-300" : ""
//                           }`}
//                           onClick={() => setDiscFocusKey(r.key)}
//                         >
//                           <td className="p-2">{r.vehicle || "-"}</td>
//                           <td className="p-2">{r.vendor || "-"}</td>
//                           <td className="p-2">{r.itemCode || "-"}</td>
//                           <td className="p-2">{r.itemDesc || "-"}</td>
//                           <td className="p-2 text-right font-medium">{r.missing}</td>
//                         </tr>
//                       ))}

//                       {!tableRows.length && (
//                         <tr>
//                           <td className="p-4 text-center text-gray-500" colSpan={5}>
//                             <span className="inline-flex items-center gap-2">
//                               <span className="text-green-600">✅</span>
//                               {discMissingFilter === 0
//                                 ? "No complete SKUs (0 missing months) for the current filters."
//                                 : discMissingFilter === undefined
//                                 ? "No issues found for the current filters."
//                                 : `No SKUs with exactly ${discMissingFilter} missing months.`}
//                             </span>
//                           </td>
//                         </tr>
//                       )}
//                     </tbody>
//                   </table>
//                 </div>

//                 {/* Detail matrix */}
//                 {tableRows.length > 0 && derivedDiscFocusKey && (() => {
//                   const row = tableRows.find((x) => x.key === derivedDiscFocusKey);
//                   if (!row) return null;
//                   const monthsList = disc.stats.months as string[];
//                   return (
//                     <div className="space-y-3">
//                       <div className="text-lg font-medium">Detail</div>

//                       <div className="rounded-xl border p-4 bg-white text-sm grid md:grid-cols-2 gap-3">
//                         <div>
//                           <div><b>Kit Item:</b> {row.vehicle || "-"}</div>
//                           <div><b>Vendor (OEM):</b> {row.vendor || "-"}</div>
//                         </div>
//                         <div>
//                           <div><b>Item Code:</b> {row.itemCode || "-"}</div>
//                           <div><b>Item:</b> {row.itemDesc || "-"}</div>
//                           <div><b>Missing Months:</b> {row.missing}</div>
//                         </div>
//                       </div>

//                       <div className="rounded-xl border overflow-auto">
//                         <table className="min-w-full text-sm">
//                           <thead className="bg-gray-50">
//                             <tr>
//                               <th className="p-2 text-left w-[26%]">Item</th>
//                               {monthsList.map((m) => (
//                                 <th key={m} className="p-2 text-center whitespace-nowrap">{niceM(m)}</th>
//                               ))}
//                             </tr>
//                           </thead>
//                           <tbody>
//                             <tr>
//                               <td className="p-2">{row.itemDesc || row.itemCode || "-"}</td>
//                               {monthsList.map((m) => {
//                                 const present = row.monthsSeen.has(m);
//                                 const val = row.monthQty[m] ?? 0;
//                                 return (
//                                   <td
//                                     key={m}
//                                     className={`p-2 text-center ${present ? "" : "bg-amber-50 text-amber-700"}`}
//                                     title={present ? (val || 0).toLocaleString() : "Missing"}
//                                   >
//                                     {present ? (val || 0).toLocaleString() : "—"}
//                                   </td>
//                                 );
//                               })}
//                             </tr>
//                           </tbody>
//                         </table>
//                       </div>
//                     </div>
//                   );
//                 })()}
//               </div>
//             )}

//             {/* FORECASTS */}
//             {activeTab === "forecasts" && (
//               <ForecastsTab
//                 key={`forecast-${dataVersion}`}
//                 combo={{
//                   vendor:  effective.vendor[0]  || "",
//                   vehicle: effective.vehicle[0] || "",
//                   itemCode:effective.itemCode[0]|| "",
//                 }}
//                 multi={{
//                   itemCodes: effective.itemCode,
//                   vendors:   effective.vendor,
//                   vehicles:  effective.vehicle,
//                 }}
//                 onHistoryUpdated={handleHistoryUpdated}
//               />
//             )}

//             {/* CHAT */}
//             {activeTab === "chat" && (
//               <InsightsChatTab
//                 key={`chat-${dataVersion}`}
//                 data={fdata}
//                 combo={{
//                   vendor: selectedVendor,
//                   vehicle: selectedKit,
//                   itemCode: selectedItemCode,
//                 }}
//                 forecastFileUrl="/forecasts_next3_wide_20251009_1503.csv"
//               />
//             )}
//             {/* Procurement */}
//             {activeTab === "Procurement" && (
//               <ProcurementOperationTab
//                 key={`Procurement-${dataVersion}`}
//                 data={fdata}
//                 combo={{
//                   vendor: selectedVendor,
//                   vehicle: selectedKit,
//                   itemCode: selectedItemCode,
//                 }}
//                 forecastFileUrl="/forecasts_next3_wide_20251009_1503.csv"
//               />
//             )}
            

//           </div>
//         </div>
//       )}

//       {!hasData && (
//         <div className="text-sm text-gray-600">
//           Loading existing data…
//         </div>
//       )}
//     </div>
//   );
// }
// // // // // // // // // // // // ///////////

"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import * as XLSX from "xlsx";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
  Treemap,
  LabelList,
} from "recharts";

import MultiSelect from "./MultiSelect";
import StockDetailTab from "./StockDetailTab";
import ForecastsTab from "./ForecastsTab";
import InsightsChatTab from "./InsightsChatTab";
import ProcurementOperationTab from "./ProcurementOperationTab";
import Sidebar, { type TabKey } from "./Sidebar";
  

// import { apiHistoryLong } from "../Backend/api";
import { apiHistoryLong, apiMeta } from "../Backend/api";

/* ================= TYPES ================= */
type ColMap = {
  month: string;
  itemCode: string;
  productType: string;
  vendor: string;    // OEM
  vehicle: string;   // KIT ITEM (code)
  itemDesc: string;
  procurementQty: string;
  stockQty?: string;
};
type StockRow = {
  month: string;
  itemCode: string;
  vendor?: string;
  vehicle?: string;
  productType?: string;
  itemDesc?: string;
  stock: number;
};
type DupMode = "RAW" | "SKU";
type DupRule = "SUM" | "MAX";
const inYmRange = (ym: string, a: string, b: string) =>  /^\d{4}-\d{2}$/.test(ym) && ym >= a && ym <= b;

type FilterState = {
  itemCode: string[];
  productType: string[];
  vendor: string[];
  vehicle: string[];
};

type DiscRow = {
  key: string;
  itemCode: string;
  vendor: string;
  vehicle: string;
  productType: string;
  itemDesc: string;
  missing: number;
  blanks: number;
  total: number;
  monthsSeen: Set<string>;
  monthQty: Record<string, number>;
};

/* ================= HELPERS ================= */

const uniq = (arr: any[]) => Array.from(new Set(arr.filter(Boolean)));
const matchSel = (val: string, sel: string[]) =>
  !sel || sel.length === 0 ? true : sel.includes(val ?? "");


const toNumber = (x: any) => {
  if (x == null) return 0;
  if (typeof x === "number" && Number.isFinite(x)) return x;
  const s = String(x).trim();
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, "")) || 0;
  const m = s.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) || 0 : 0;
};

const formatK = (n: number) => {
  const v = Math.abs(n);
  if (v >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${Math.round(n)}`;
};

function coerceMonth(value: any): string {
  if (value == null) return "";

  if (value instanceof Date && !isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
  }

  const s = String(value).trim();
  if (!s) return "";

  let m = s.match(/\b(20\d{2})[-\/_ ]?([01]?\d)\b/);
  if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, "0")}`;

  const monthMap: Record<string, number> = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
  };

  m = s.match(/\b([A-Za-z]{3,9})[-\/_ ]?(20\d{2}|\d{2})\b/i);
  if (m) {
    const mm = monthMap[m[1].toLowerCase()];
    if (mm) {
      let year = m[2];
      if (year.length === 2) year = Number(year) < 50 ? `20${year}` : `19${year}`;
      return `${year}-${String(mm).padStart(2, "0")}`;
    }
  }

  m = s.match(/\b(20\d{2})[-\/_ ]?([A-Za-z]{3,9})\b/i);
  if (m) {
    const mm = monthMap[m[2].toLowerCase()];
    if (mm) return `${m[1]}-${String(mm).padStart(2, "0")}`;
  }

  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }

  return "";
}

const monthSort = (a: string, b: string) => {
  const ta = Date.parse(`${a}-01`);
  const tb = Date.parse(`${b}-01`);
  if (isNaN(ta) || isNaN(tb)) return String(a).localeCompare(String(b));
  return ta - tb;
};

const skuKey = (d: any) => `${d.itemCode}|||${d.itemDesc}|||${d.productType}`;

function colorByDeltaRate(rate: number) {
  const r = Math.max(-1, Math.min(1, rate || 0));
  if (r >= 0) return `hsl(160, 65%, ${55 - Math.round(r * 25)}%)`;
  return `hsl(10, 70%, ${60 + Math.round(Math.abs(r) * 10)}%)`;
}

function TreemapNode(props: any) {
  const { x, y, width, height, payload, fill } = props;
  const name = payload?.name || "";
  const procurement = payload?.procurement || 0;
  const items = payload?.items || 0;
  
  // Show labels if cell is large enough
  const showLabel = width > 80 && height > 30;
  const showFullInfo = width > 120 && height > 50;
  
  return (
    <g>
      <rect 
        x={x} 
        y={y} 
        width={width} 
        height={height} 
        fill={fill} 
        stroke="#fff" 
        strokeWidth={1}
      />
      {showLabel && (
        <>
          <text 
            x={x + 6} 
            y={y + 16} 
            fontWeight={600} 
            fontSize={showFullInfo ? 11 : 10}
            fill="#1f2937"
            style={{ pointerEvents: 'none' }}
          >
            {name.length > (showFullInfo ? 25 : 15) 
              ? `${name.substring(0, showFullInfo ? 25 : 15)}...` 
              : name}
          </text>
          {showFullInfo && (
            <text 
              x={x + 6} 
              y={y + 30} 
              fontSize={9}
              fill="#6b7280"
              style={{ pointerEvents: 'none' }}
            >
              {formatK(procurement)} proc · {items} items
            </text>
          )}
        </>
      )}
    </g>
  );
}

const niceM = (ym: string) => {
  if (!ym) return "";
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleString("en-US", { month: "short", year: "2-digit" });
};

const findSheetLoose = (names: string[], needle: string) => {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  const want = norm(needle);
  return names.find((n) => norm(n).includes(want));
};

const isMonthHeader = (h: string) => !!coerceMonth(h);

type WideToLongMap = {
  kit?: string;
  itemDesc?: string;
  prodType?: string;
  vehicle?: string;
  code?: string;
  vendor?: string;
};

// Converts wide (month columns) to long rows.
const wideToLong = (
  rows: any[],
  valueField: "procurement" | "stock",
  colMap: WideToLongMap
) => {
  if (!rows?.length) return [];
  const headers = Object.keys(rows[0] ?? {});
  const monthHeaders = headers.filter(isMonthHeader);

  const out: any[] = [];
  for (const r of rows) {
    const base = {
      itemCode:    r[colMap.code || "Item Code"] ?? "",
      itemDesc:    r[colMap.itemDesc || "Item Description"] ?? "",
      productType: r[colMap.prodType || "Product type"] ?? "",
      vehicle:     r[colMap.kit || "KIT ITEM"] ?? "",
      platform:    colMap.vehicle ? (r[colMap.vehicle] ?? "") : "",
      vendor:      colMap.vendor ? (r[colMap.vendor] ?? "") : "",
    };
    for (const mh of monthHeaders) {
      const m = coerceMonth(mh);
      if (!m) continue;
      const v = toNumber(r[mh]); // keep zeros
      out.push({
        ...base,
        month: m,
        procurement: valueField === "procurement" ? v : 0,
        stock:       valueField === "stock" ? v : 0,
      });
    }
  }
  return out;
};

const mergeProcAndStock = (procLong: any[], stockLong: any[]) => {
  const key5 = (d: any) => [d.month, d.itemCode, d.itemDesc, d.productType, d.vehicle].join("|||");
  const merged = new Map<string, any>();

  for (const r of procLong) {
    const k = key5(r);
    const prev = merged.get(k);
    if (!prev) merged.set(k, { ...r });
    else {
      prev.procurement = Math.max(prev.procurement, r.procurement);
      if (!prev.vendor && r.vendor) prev.vendor = r.vendor;
    }
  }
  for (const s of stockLong) {
    const k = key5(s);
    const prev = merged.get(k);
    if (!prev) merged.set(k, { ...s });
    else {
      prev.stock = Math.max(prev.stock, s.stock);
      if (!prev.vendor && s.vendor) prev.vendor = s.vendor;
    }
  }
  return Array.from(merged.values());
};

// Load /public/data/History.xlsx and push merged rows into state
async function loadFromHistoryXlsx(
  setRows: (r: any[]) => void,
  setIsWide: (b: boolean) => void,
  setWideMonthHeaders: (h: string[]) => void,
  setMapping: (m: ColMap) => void,
  setFilter: (f: FilterState) => void,
  _setToast: (s: string) => void,
  path = "/data/History.xlsx"
) {
  const res = await fetch(path, { cache: "no-store" });
  const buf = await res.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array", cellDates: true, cellNF: false, cellText: false });
  console.log("Sheet names:", wb.SheetNames);
  console.log("Selected stock sheet:", findSheetLoose(wb.SheetNames, "stock"));

  const sheetNames = wb.SheetNames;
  const shProc  = wb.Sheets[
    findSheetLoose(sheetNames, "procurementdata")
    ?? findSheetLoose(sheetNames, "procurement")
    ?? sheetNames[0]
  ];
  const shStock = wb.Sheets[
    findSheetLoose(sheetNames, "stock")
    ?? findSheetLoose(sheetNames, "stockData")
    ?? findSheetLoose(sheetNames, "stock Data")
    ?? ""
  ];

  const procRaw  = XLSX.utils.sheet_to_json(shProc,  { defval: null, raw: true });
  const stockRaw = shStock ? XLSX.utils.sheet_to_json(shStock, { defval: null, raw: true }) : [];

  const procLong  = wideToLong(procRaw,  "procurement", {
    kit: "KIT ITEM", itemDesc: "Item Description", prodType: "Product type",
    vehicle: "Vehicle 1", code: "Item Code", vendor: "OEM"
  });
  const stockLong = wideToLong(stockRaw, "stock", {
    kit: "KIT ITEM", itemDesc: "Item Description", prodType: "Product type",
    vehicle: "Vehicle 1", code: "Item Code"
  });

  const mergedRows = mergeProcAndStock(procLong, stockLong);
  setRows(mergedRows);
  setIsWide(false);
  setWideMonthHeaders([]);
  setMapping({
  month: "month",
  itemCode: "itemCode",
  productType: "productType",
  vendor: "vendor",
  vehicle: "vehicle",
  itemDesc: "itemDesc",
  procurementQty: "procurement",
  stockQty: "stock",    // ✅ changed this key
});


  setFilter({ itemCode: [], productType: [], vendor: [], vehicle: [] });
}

/* ----------------------------------------------------------
   Component
---------------------------------------------------------- */
export default function ProcurementDashboard() {
  // Upload + inferred mapping
  const [rows, setRows] = useState<any[]>([]);
  const [mapping, setMapping] = useState<ColMap | null>(null);

  // Meta, toast
  const [_metaErr, setMetaErr] = useState("");
  const [_toast, setToast] = useState("");
  const [metaSpan, setMetaSpan] = useState<{first:string; last:string} | null>(null);

  // Wide mode (kept for future flexibility; unused by default)
  const [isWide, setIsWide] = useState(false);
  const [wideMonthHeaders, setWideMonthHeaders] = useState<string[]>([]);

  // Dedup choices – fixed
  const dupMode: DupMode = "SKU";
  const dupRule: DupRule = "MAX";

  const [treemapMeasure, setTreemapMeasure] = useState<"proc" | "items">("proc");
  const [activeTab, setActiveTab] = useState<TabKey>("summary");
  const [hasVisitedProcurement, setHasVisitedProcurement] = useState(false);

  // When user switches to Procurement, mark as visited so we keep the tab mounted when they switch away (approval keeps running)
  useEffect(() => {
    if (activeTab === "Procurement") setHasVisitedProcurement(true);
  }, [activeTab]);

  // Filters
  const [filter, setFilter] = useState<FilterState>({
    itemCode: [],
    productType: [],
    vendor: [],
    vehicle: [],
  });

  // 🔁 version bump to force remount of filter/tabs on new data
  const [dataVersion, setDataVersion] = useState(0);

  // central reload
const reloadFromApi = useCallback(async () => {
  try {
    const histResp = await apiHistoryLong();
    const histRows: any[] = Array.isArray(histResp?.rows) ? histResp.rows : [];

    // Fallback to static if history is empty
    if (!histRows.length) {
      await loadFromHistoryXlsx(
        setRows, setIsWide, setWideMonthHeaders, setMapping, setFilter, setToast,
        `/data/History.xlsx?t=${Date.now()}`
      );
      setDataVersion(v => v + 1);
      return;
    }

    // ✅ Fetch stock, then log
    // const stockResp = await apiStock().catch(() => ({ rows: [] as StockRow[] }));
    const stockResp = await fetch(`/api/stock?t=${Date.now()}`, { cache: "no-store" })
    .then(r => r.json())
    .catch(() => ({ rows: [] as StockRow[] }));
    const stockRows: StockRow[] = Array.isArray(stockResp?.rows) ? stockResp.rows : [];

    console.log("histRows", histRows.length);
    console.log("stockRows", stockRows.length);
    console.log("sampleStockRow", stockRows[0]);

    // Normalize: API returns "Customer Name" / "CustomerName" but frontend expects itemCode
    const toItemCode = (r: any) =>
      (r?.itemCode ?? r?.["Customer Name"] ?? r?.CustomerName ?? "").toString().trim();

    // Merge (month, itemCode, vendor, vehicle)
    const key4 = (d: any) =>
      [d.month ?? "", toItemCode(d), d.vendor ?? "", d.vehicle ?? ""].join("|||");

    const merged = new Map<string, any>();
    for (const r of histRows) {
      const row = { ...r, itemCode: toItemCode(r) };
      merged.set(key4(row), row);
    }

    for (const s of stockRows) {
      const itemCode = toItemCode(s);
      const k = [s.month ?? "", itemCode, s.vendor ?? "", s.vehicle ?? ""].join("|||");
      const prev = merged.get(k);
      if (!prev) {
        merged.set(k, {
          month: s.month,
          itemCode,
          vendor: s.vendor ?? "",
          vehicle: s.vehicle ?? "",
          productType: s.productType ?? "",
          itemDesc: s.itemDesc ?? "",
          procurement: 0,
          stock: Number(s.stock || 0),
        });
      } else {
        prev.stock = Math.max(Number(prev.stock || 0), Number(s.stock || 0));
        if (!prev.vendor && s.vendor) prev.vendor = s.vendor;
        if (!prev.productType && s.productType) prev.productType = s.productType;
        if (!prev.itemDesc && s.itemDesc) prev.itemDesc = s.itemDesc;
      }
    }

    const mergedRows = Array.from(merged.values());
    console.log(
      "rows with stock > 0",
      mergedRows.filter(r => Number(r.stock) > 0).length
    );

    setRows(mergedRows);
    setIsWide(false);
    setWideMonthHeaders([]);
    setMapping({
      month: "month",
      itemCode: "itemCode",
      productType: "productType",
      vendor: "vendor",
      vehicle: "vehicle",
      itemDesc: "itemDesc",
      procurementQty: "procurement",
      stockQty: "stock",
    });
    setFilter({ itemCode: [], productType: [], vendor: [], vehicle: [] });
    setDataVersion(v => v + 1);
  } catch (e) {
    console.error("reloadFromApi failed", e);
    try {
      await loadFromHistoryXlsx(
        setRows, setIsWide, setWideMonthHeaders, setMapping, setFilter, setToast,
        `/data/History.xlsx?t=${Date.now()}`
      );
      setDataVersion(v => v + 1);
    } catch {
      setRows([]);
      setMapping(null as any);
    }
  }
}, []);
  /* ---------------------------
     Discrepancies UI state
  --------------------------- */
  const [discFocusKey, setDiscFocusKey] = useState<string>("");
  const [discMinMissing, _setDiscMinMissing] = useState<1 | 6 | 12>(1);
  const [discMissingFilter, setDiscMissingFilter] = useState<number | undefined>(undefined);
  const [discPage, setDiscPage] = useState(1);
  const [discPageSize, setDiscPageSize] = useState(10);

  /* ---------------------------
     Upload finished callback
  --------------------------- */
  const handleHistoryUpdated = useCallback(async (meta?: any) => {
    if (meta?.span?.last) setToast(`✅ Data refreshed till ${meta.span.last}`);

    await reloadFromApi();

    // Reset all filters & discrepancies UI
    setFilter({ itemCode: [], productType: [], vendor: [], vehicle: [] });
    setDiscMissingFilter(undefined);
    setDiscFocusKey("");

    // Optionally auto-adjust month range from meta
    if (meta?.span?.first && meta?.span?.last) {
      try {
        const allMonths: string[] = [];
        let [y1, m1] = meta.span.first.split("-").map(Number);
        let [y2, m2] = meta.span.last.split("-").map(Number);
        const d1 = new Date(y1, m1 - 1, 1);
        const d2 = new Date(y2, m2 - 1, 1);
        while (d1 <= d2) {
          allMonths.push(`${d1.getFullYear()}-${String(d1.getMonth() + 1).padStart(2, "0")}`);
          d1.setMonth(d1.getMonth() + 1);
        }
        setMonthRange([0, Math.max(0, allMonths.length - 1)]);
      } catch (err) {
        console.warn("failed to reset month range", err);
      }
    }
  }, [reloadFromApi]);

  

useEffect(() => {
  setMetaErr("");
  apiMeta()
    .then((j) => {
      const span = j?.span || {};
      const first = /^\d{4}-\d{2}$/.test(span.first) ? span.first : undefined;
      const last  = /^\d{4}-\d{2}$/.test(span.last)  ? span.last  : undefined;
      if (first && last) setMetaSpan({ first, last });
    })
    .catch((e: any) => setMetaErr(e?.message || "Failed to load meta"));
}, []);

  useEffect(() => {
    reloadFromApi();
  }, [reloadFromApi]);

  /* ---------------------------
     Normalize rows (wide OR long)
  --------------------------- */
  const data = useMemo(() => {
    if (!mapping) return [] as any[];

    if (isWide && wideMonthHeaders.length) {
      const out: any[] = [];
      for (const r of rows) {
        for (const mh of wideMonthHeaders) {
          const qty = toNumber((r as any)[mh as any]);
          const monthStr = coerceMonth(mh);
          if (!monthStr) continue;
          if (!qty && !String((r as any)[mh as any] ?? "").trim()) continue;

          out.push({
            month: monthStr,
            itemCode: (r as any)[mapping.itemCode] ?? "",
            productType: (r as any)[mapping.productType] ?? "",
            vendor: (r as any)[mapping.vendor] ?? "",
            vehicle: mapping.vehicle ? (r as any)[mapping.vehicle] ?? "" : "",
            itemDesc: mapping.itemDesc ? (r as any)[mapping.itemDesc] ?? "" : "",
            procurement: qty,
            stock: 0,
          });
        }
      }
      return out;
    }

    let arr = (rows as any[])
      .map((r) => {
        const monthStr = coerceMonth((r as any)[mapping.month]);
        //if (!monthStr || (monthStr.endsWith("-01") && monthStr !== "2024-01")) return null;
        if (!monthStr) return null;
        return {
          month: monthStr,
          itemCode: (r as any)[mapping.itemCode] ?? "",
          productType: (r as any)[mapping.productType] ?? "",
          vendor: (r as any)[mapping.vendor] ?? "",
          vehicle: mapping.vehicle ? (r as any)[mapping.vehicle] ?? "" : "",
          itemDesc: mapping.itemDesc ? (r as any)[mapping.itemDesc] ?? "" : "",
          procurement: toNumber((r as any)[mapping.procurementQty]),
          stock: mapping.stockQty ? toNumber((r as any)[mapping.stockQty]) : 0,
        };
      })
      .filter(Boolean) as any[];

const presentMonths = Array.from(new Set(arr.map(d => d.month)))
  .filter(m => /^\d{4}-\d{2}$/.test(m))
  .sort();

if (!presentMonths.length) return [];

const mergedFirst = presentMonths[0];
const mergedLast  = presentMonths[presentMonths.length - 1];

const clampFirst = metaSpan?.first && metaSpan.first < mergedFirst ? metaSpan.first : mergedFirst;
const clampLast  = metaSpan?.last  && metaSpan.last  > mergedLast  ? metaSpan.last  : mergedLast;

arr = arr.filter(d => inYmRange(d.month, clampFirst, clampLast));
return arr;

  }, [rows, mapping, isWide, wideMonthHeaders, metaSpan]);



  /* ---------------------------
     Month range & options
  --------------------------- */
  const [monthRange, setMonthRange] = useState<[number, number]>([0, 0]);

  const monthsAll = useMemo(() => uniq(data.map((d) => d.month)).sort(monthSort), [data]);
  const months = monthsAll;

  useEffect(() => {
    if (months.length) setMonthRange([0, months.length - 1]);
  }, [months.length]);

  const selectedMonths = useMemo(
    () => months.slice(monthRange[0], monthRange[1] + 1),
    [months, monthRange]
  );

  const baseForOpts = useMemo(
    () => data.filter((d) => selectedMonths.includes(d.month)),
    [data, selectedMonths]
  );

  const itemCodes = useMemo(
    () =>
      uniq(
        baseForOpts
          .filter(
            (d) =>
              matchSel(d.vendor, filter.vendor) &&
              matchSel(d.vehicle, filter.vehicle) &&
              matchSel(d.productType, filter.productType)
          )
          .map((d) => d.itemCode)
      ).sort(),
    [baseForOpts, filter.vendor, filter.vehicle, filter.productType]
  );

  const productTypes = useMemo(
    () =>
      uniq(
        baseForOpts
          .filter(
            (d) =>
              matchSel(d.itemCode, filter.itemCode) &&
              matchSel(d.vendor, filter.vendor) &&
              matchSel(d.vehicle, filter.vehicle)
          )
          .map((d) => d.productType)
      ).sort(),
    [baseForOpts, filter.itemCode, filter.vendor, filter.vehicle]
  );

  const vendors = useMemo(
    () =>
      uniq(
        baseForOpts
          .filter(
            (d) =>
              matchSel(d.itemCode, filter.itemCode) &&
              matchSel(d.vehicle, filter.vehicle) &&
              matchSel(d.productType, filter.productType)
          )
          .map((d) => d.vendor)
      ).sort(),
    [baseForOpts, filter.itemCode, filter.vehicle, filter.productType]
  );

  const vehicles = useMemo(
    () =>
      uniq(
        baseForOpts
          .filter(
            (d) =>
              matchSel(d.itemCode, filter.itemCode) &&
              matchSel(d.vendor, filter.vendor) &&
              matchSel(d.productType, filter.productType)
          )
          .map((d) => d.vehicle)
      ).sort(),
    [baseForOpts, filter.itemCode, filter.vendor, filter.productType]
  );

  const uniItemCodes = useMemo(() => uniq(baseForOpts.map(d => d.itemCode)).sort(), [baseForOpts]);
  const uniProdTypes = useMemo(() => uniq(baseForOpts.map(d => d.productType)).sort(), [baseForOpts]);
  const uniVendors   = useMemo(() => uniq(baseForOpts.map(d => d.vendor)).sort(), [baseForOpts]);
  const uniVehicles  = useMemo(() => uniq(baseForOpts.map(d => d.vehicle)).sort(), [baseForOpts]);

  // Effective filters: keep selections that exist in base options
  // The cascading filter logic is handled by the dropdown options (itemCodes, productTypes, etc.)
  // which are computed based on other filters
  const effective = useMemo(() => {
    return {
      itemCode:    filter.itemCode.filter(v => uniItemCodes.includes(v)),
      productType: filter.productType.filter(v => uniProdTypes.includes(v)),
      vendor:      filter.vendor.filter(v => uniVendors.includes(v)),
      vehicle:     filter.vehicle.filter(v => uniVehicles.includes(v)),
    };
  }, [filter.itemCode, filter.productType, filter.vendor, filter.vehicle, uniItemCodes, uniProdTypes, uniVendors, uniVehicles]);

  const filterKey = useMemo(
    () =>
      [
        effective.itemCode.join("|"),
        effective.productType.join("|"),
        effective.vendor.join("|"),
        effective.vehicle.join("|"),
      ].join("||"),
    [effective.itemCode, effective.productType, effective.vendor, effective.vehicle]
  );

  const fdata = useMemo(
    () =>
      data.filter(
        (d) =>
          selectedMonths.includes(d.month) &&
          matchSel(d.itemCode,    effective.itemCode) &&
          matchSel(d.productType, effective.productType) &&
          matchSel(d.vendor,      effective.vendor) &&
          matchSel(d.vehicle,     effective.vehicle)
      ),
    [data, selectedMonths, effective.itemCode, effective.productType, effective.vendor, effective.vehicle]
  );

  
  /* ---------------------------
     KPIs / derived
  --------------------------- */
  const kpi = useMemo(
    () => ({
      uniqItems: uniq(fdata.map((d) => d.itemCode)).length,
      uniqProdTypes: uniq(fdata.map((d) => d.productType)).length,
      uniqVendors: uniq(fdata.map((d) => d.vendor)).length,
    }),
    [fdata]
  );

  const totals = useMemo(
    () => ({
      proc: fdata.reduce((s, d) => s + d.procurement, 0),
      stock: fdata.reduce((s, d) => s + d.stock, 0),
    }),
    [fdata]
  );

  function dedupeRows(rowsForMonth: any[]) {
    if (dupMode === "RAW") return rowsForMonth;
    const bySKU = new Map<string, { procurement: number; stock: number; any: any }>();
    rowsForMonth.forEach((r) => {
      const key = skuKey(r);
      const prev = bySKU.get(key);
      if (!prev) bySKU.set(key, { procurement: r.procurement, stock: r.stock, any: r });
      else {
        if (dupRule === "SUM") {
          prev.procurement += r.procurement;
          prev.stock += r.stock;
        } else {
          prev.procurement = Math.max(prev.procurement, r.procurement);
          prev.stock = Math.max(prev.stock, r.stock);
        }
      }
    });
    return Array.from(bySKU.values()).map((v) => ({
      ...v.any,
      procurement: v.procurement,
      stock: v.stock,
    }));
  }

  const trend = useMemo(() => {
  const byMonth = new Map<string, any[]>();
  fdata.forEach((d) => byMonth.get(d.month)?.push(d) ?? byMonth.set(d.month, [d]));
  const series = Array.from(byMonth.entries()).map(([month, arr]) => {
    const rows = dedupeRows(arr);
    const sum = rows.reduce((s, r) => s + r.procurement, 0);
    return { month, value: sum };
  });
  return series.sort((a, b) => monthSort(a.month, b.month));
  }, [fdata]);

/* ✅ MOVE THIS HERE */
  const effectiveMonth =
  selectedMonths[selectedMonths.length - 1] || months[months.length - 1] || "";

/* ✅ NOW THIS IS SAFE */
  const topProducts = useMemo(() => {
  if (!effectiveMonth) return [];

  const rowsForMonth = fdata.filter(d => d.month === effectiveMonth);

  const byProduct = new Map<string, number>();
  rowsForMonth.forEach(r => {
    const k = (r.productType || "").trim();
    // Skip empty, dash, or invalid product types
    if (k && k !== "—" && k !== "-" && k !== "0" && k.length > 0) {
      byProduct.set(k, (byProduct.get(k) || 0) + (r.procurement || 0));
    }
  });

  return Array.from(byProduct.entries())
    .map(([name, value]) => ({ name: name.trim(), value: Number(value) || 0 }))
    .filter(item => item.value > 0 && item.name && item.name.length > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);
  }, [fdata, effectiveMonth]);



   const vendorTable = useMemo(() => {
    const group = new Map<string, number>();
    fdata.forEach((d) => {
      const v = d.vendor || "(Unknown)";
      group.set(v, (group.get(v) || 0) + (d.procurement || 0));
    });
    return Array.from(group.entries())
      .map(([vendor, procurement]) => ({ vendor, procurement }))
      .sort((a, b) => b.procurement - a.procurement)
      .slice(0, 200);
  }, [fdata]);

  const vendorAgg = useMemo(() => {
    const m: Map<string, { proc: number; stock: number; items: Set<string> }> = new Map();
    fdata.forEach((d) => {
      if (d.month === effectiveMonth) {
        const o = m.get(d.vendor) ?? { proc: 0, stock: 0, items: new Set<string>() };
        o.proc += d.procurement;
        o.stock += d.stock;
        o.items.add(d.itemDesc || d.itemCode);
        m.set(d.vendor, o);
      }
    });
    return Array.from(m.entries())
      .map(([vendor, o]) => {
        const items = o.items.size;
        const delta = o.stock - o.proc;
        const rate = o.proc ? delta / o.proc : 0;
        return { vendor: vendor || "(Unknown)", procurement: o.proc, items, deltaRate: rate };
      })
      .sort((a, b) => b.procurement - a.procurement);
  }, [fdata, effectiveMonth]);

  const treemapChildren = useMemo(
    () =>
      vendorAgg.map((v) => ({
        name: v.vendor,
        size: treemapMeasure === "proc" ? Math.max(v.procurement, 0.0001) : Math.max(v.items, 0.0001),
        procurement: v.procurement,
        items: v.items,
        fill: colorByDeltaRate(v.deltaRate),
      })),
    [vendorAgg, treemapMeasure]
  );

  const hasData = rows.length > 0 && !!mapping;

  const detailRows = useMemo(() => {
    const monthRows = fdata.filter((d) => d.month === effectiveMonth);
    return monthRows.map((r) => ({
      item: r.itemDesc || r.itemCode,
      productType: r.productType || "-",
      vendor: r.vendor || "-",
      vehicle: r.vehicle || "-",
      volume: r.procurement || 0,
    }));
  }, [fdata, effectiveMonth]);

  const maxVolume = Math.max(1, ...detailRows.map((d) => d.volume));
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const totalPages = Math.max(1, Math.ceil(detailRows.length / pageSize));
  useEffect(() => {
    setPage(1);
  }, [effectiveMonth, filter, rows.length]);
  const pageRows = useMemo(
    () => detailRows.slice((page - 1) * pageSize, page * pageSize),
    [detailRows, page]
  );

  /* ---------------------------
     Discrepancies calc
  --------------------------- */
  const disc = useMemo(() => {
    const windowMonths = selectedMonths;
    if (!windowMonths.length) {
      return {
        stats: { skus: 0, missingCells: 0, blanks: 0, months: windowMonths, completes: 0 },
        issues: [] as DiscRow[],
        completes: [] as DiscRow[],
        dist: [] as { missing: number; groups: number }[],
      };
    }

    const byKey = new Map<string, DiscRow>();
    const histMap = new Map<number, number>();

    for (const d of fdata) {
      if (!windowMonths.includes(d.month)) continue;

      const key = `${d.itemCode}|||${d.vendor}|||${d.vehicle}`;
      let o = byKey.get(key);
      if (!o) {
        o = {
          key,
          itemCode: d.itemCode || "",
          vendor: d.vendor || "",
          vehicle: d.vehicle || "",
          productType: d.productType || "",
          itemDesc: d.itemDesc || "",
          missing: 0,
          blanks: 0,
          total: 0,
          monthsSeen: new Set<string>(),
          monthQty: {},
        };
        byKey.set(key, o);
      }

      const qty = Number.isFinite(d.procurement) ? d.procurement : 0;

      if (qty > 0) {
        o.monthsSeen.add(d.month);
        o.monthQty[d.month] = (o.monthQty[d.month] || 0) + qty;
        o.total += qty;
      } else {
        o.blanks++;
      }

      if (!d.itemCode) o.blanks++;
      if (!d.vendor) o.blanks++;
      if (!d.vehicle) o.blanks++;
    }

    const issues: DiscRow[] = [];
    const completes: DiscRow[] = [];

    for (const o of byKey.values()) {
      o.missing = Math.max(0, windowMonths.length - o.monthsSeen.size);
      histMap.set(o.missing, (histMap.get(o.missing) ?? 0) + 1);

      if (o.missing === 0 && o.blanks === 0) {
        completes.push(o);
      } else if (o.missing >= discMinMissing || o.blanks > 0) {
        issues.push(o);
      }
    }

    issues.sort((a, b) =>
      b.missing !== a.missing ? b.missing - a.missing : b.total - a.total
    );
    completes.sort((a, b) => (b.total - a.total) || a.itemCode.localeCompare(b.itemCode));

    const stats = {
      skus: issues.length,
      missingCells: issues.reduce((s, r) => s + r.missing, 0),
      blanks: issues.reduce((s, r) => s + r.blanks, 0),
      months: windowMonths,
      completes: completes.length,
    };

    const dist = Array.from(histMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([missing, groups]) => ({ missing, groups }));

    return { stats, issues, completes, dist };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fdata, selectedMonths.join("|"), discMinMissing, filterKey]);

  const tableRows = useMemo(() => {
    if (discMissingFilter === 0) return disc.completes;
    if (discMissingFilter === undefined) return disc.issues;
    return disc.issues.filter((r) => r.missing === discMissingFilter);
  }, [discMissingFilter, disc.issues, disc.completes]);

  // Reset to page 1 when filter changes
  useEffect(() => {
    setDiscPage(1);
  }, [discMissingFilter]);

  const discTotalPages = Math.ceil(tableRows.length / discPageSize);
  const paginatedTableRows = useMemo(() => {
    return tableRows.slice(
      (discPage - 1) * discPageSize,
      discPage * discPageSize
    );
  }, [tableRows, discPage, discPageSize]);

  const derivedDiscFocusKey = useMemo(() => {
    if (tableRows.some((x) => x.key === discFocusKey)) return discFocusKey;
    return tableRows[0]?.key ?? "";
  }, [tableRows, discFocusKey]);

  /* ---------------------------
     Single-selection strings
  --------------------------- */
  const pickFirst = (arr: string[]) => (arr.length ? arr[0] : "");
  const selectedVendor = pickFirst(filter.vendor);
  const selectedKit = pickFirst(filter.vehicle);
  const selectedItemCode = pickFirst(filter.itemCode);
      return (
  <div className="flex h-screen bg-gradient-to-br from-gray-50 via-white to-gray-50">
    {/* ===== SIDEBAR (FIXED) ===== */}
    <aside className="w-64 shrink-0 border-r border-gray-200 bg-white shadow-lg">
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} />
    </aside>

    {/* ===== MAIN SCROLL AREA ===== */}
    <main className="flex-1 overflow-y-auto">
      <div className="w-full px-8 py-6 space-y-6">
        {/* Title */}
            <div className="mb-2">
              <h1 className="text-2xl font-bold bg-gradient-to-r from-gray-900 via-gray-800 to-gray-900 bg-clip-text text-transparent">
                Historical Monthly Procurement Trend
              </h1>
              <p className="text-sm text-gray-500 mt-1">Track, Analyze and Act procurement patterns over time</p>
            </div>

            {/* Filters */}
            {hasData && (
              <div
                key={`filters-${dataVersion}`}
                className="bg-white border border-gray-200 rounded-2xl p-6 space-y-5 shadow-sm"
              >
                <div className="flex items-center gap-2">
                  <div className="w-1 h-5 bg-gradient-to-b from-blue-500 to-indigo-500 rounded-full"></div>
                  <div className="text-base font-semibold text-gray-800">Month Range</div>
                </div>

                <div className="space-y-3">
                  <input
                    type="range"
                    min={0}
                    max={months.length - 1}
                    value={monthRange[0]}
                    onChange={(e) =>
                      setMonthRange([+e.target.value, monthRange[1]])
                    }
                    className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  />
                  <input
                    type="range"
                    min={0}
                    max={months.length - 1}
                    value={monthRange[1]}
                    onChange={(e) =>
                      setMonthRange([monthRange[0], +e.target.value])
                    }
                    className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <MultiSelect
                    label="Customer Name"
                    options={itemCodes}
                    values={filter.itemCode}
                    onChange={(v) =>
                      setFilter((f) => ({ ...f, itemCode: v }))
                    }
                  />
                  <MultiSelect
                    label="KIT ITEM"
                    options={vehicles}
                    values={filter.vehicle}
                    onChange={(v) =>
                      setFilter((f) => ({ ...f, vehicle: v }))
                    }
                  />
                  <MultiSelect
                    label="Product Type"
                    options={productTypes}
                    values={filter.productType}
                    onChange={(v) =>
                      setFilter((f) => ({ ...f, productType: v }))
                    }
                  />
                  <MultiSelect
                    label="Vendor(OEM)"
                    options={vendors}
                    values={filter.vendor}
                    onChange={(v) =>
                      setFilter((f) => ({ ...f, vendor: v }))
                    }
                  />
                </div>

                {/* Clear Filters Button */}
                {(filter.itemCode.length > 0 || filter.productType.length > 0 || filter.vendor.length > 0 || filter.vehicle.length > 0) && (
                  <div className="flex justify-end mt-2">
                    <button
                      onClick={() => {
                        setFilter({ itemCode: [], productType: [], vendor: [], vehicle: [] });
                      }}
                      className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors flex items-center gap-2"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                      Clear Filters
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* KPIs */}
            {hasData && (
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-100 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow">
                  <div className="text-xs uppercase text-gray-600 font-semibold tracking-wider mb-2">
                    Unique Customer Name
                  </div>
                  <div className="text-3xl font-bold text-gray-900">
                    {kpi.uniqItems.toLocaleString()}
                  </div>
                </div>

                <div className="bg-gradient-to-br from-purple-50 to-pink-50 border border-purple-100 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow">
                  <div className="text-xs uppercase text-gray-600 font-semibold tracking-wider mb-2">
                    Product Types
                  </div>
                  <div className="text-3xl font-bold text-gray-900">
                    {kpi.uniqProdTypes.toLocaleString()}
                  </div>
                </div>

                <div className="bg-gradient-to-br from-green-50 to-emerald-50 border border-green-100 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow">
                  <div className="text-xs uppercase text-gray-600 font-semibold tracking-wider mb-2">
                    Vendors
                  </div>
                  <div className="text-3xl font-bold text-gray-900">
                    {kpi.uniqVendors.toLocaleString()}
                  </div>
                </div>

                <div className="bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-100 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow">
                  <div className="text-xs uppercase text-gray-600 font-semibold tracking-wider mb-2">
                    Selected Month
                  </div>
                  <div className="text-sm font-semibold text-gray-800">
                    {selectedMonths[0] || "—"} →{" "}
                    {selectedMonths[selectedMonths.length - 1] || "—"}
                  </div>
                </div>

                <div className="bg-gradient-to-br from-cyan-50 to-blue-50 border border-cyan-100 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow">
                  <div className="text-xs uppercase text-gray-600 font-semibold tracking-wider mb-2">
                    Totals
                  </div>
                  <div className="text-lg font-bold text-gray-900">
                    {formatK(totals.proc)}
                  </div>
                </div>
              </div>
            )}
        {/* ================= SUMMARY ================= */}
        {activeTab === "summary" && (
          <div className="space-y-6">
            
            {/* Trend */}
            <div className="bg-white border border-gray-200 rounded-2xl p-6 h-96 shadow-sm overflow-hidden flex flex-col">
              <div className="mb-4 flex-shrink-0">
                <h3 className="text-lg font-semibold text-gray-800">Procurement Trend</h3>
                <p className="text-sm text-gray-500">Monthly procurement volume over time</p>
              </div>
              <div className="flex-1 min-h-0">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                    <XAxis dataKey="month" stroke="#6b7280" />
                    <YAxis tickFormatter={formatK} stroke="#6b7280" />
                    <Tooltip 
                      contentStyle={{
                        backgroundColor: 'white',
                        border: '1px solid #e5e7eb',
                        borderRadius: '8px',
                        boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="value"
                      stroke="#3b82f6"
                      strokeWidth={3}
                      dot={{ fill: '#3b82f6', r: 4 }}
                      activeDot={{ r: 6 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Bottom Section */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Top Products */}
              <div className="bg-white border border-gray-200 rounded-2xl p-5 h-80 shadow-sm overflow-hidden flex flex-col">
                <div className="mb-3 flex-shrink-0">
                  <h3 className="text-base font-semibold text-gray-800">Top 10 Procurement Products</h3>
                </div>
                <div className="flex-1 min-h-0 -mx-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart 
                      data={topProducts} 
                      layout="vertical" 
                      margin={{ left: 5, right: 16, top: 5, bottom: 5 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                      <XAxis 
                        type="number" 
                        tickFormatter={formatK} 
                        stroke="#6b7280"
                        tick={{ fontSize: 11 }}
                        axisLine={false}
                      />
                      <YAxis 
                        dataKey="name" 
                        type="category" 
                        width={0} 
                        stroke="transparent"
                        tick={false}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip 
                        contentStyle={{
                          backgroundColor: 'white',
                          border: '1px solid #e5e7eb',
                          borderRadius: '8px',
                          boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
                          padding: '8px 12px'
                        }}
                        formatter={(value: any, _name: any, props: any) => {
                          const productName = props.payload?.name || 'Unknown';
                          return [
                            `${formatK(Number(value))}`,
                            productName
                          ];
                        }}
                        labelFormatter={() => ''}
                        cursor={{ fill: 'rgba(59, 130, 246, 0.1)' }}
                      />
                      <Bar 
                        dataKey="value" 
                        fill="#3b82f6" 
                        radius={[0, 8, 8, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Vendor Table */}
              <div className="bg-white border border-gray-200 rounded-2xl p-6 h-80 shadow-sm overflow-hidden flex flex-col">
                <div className="mb-4 flex-shrink-0">
                  <h3 className="text-base font-semibold text-gray-800">Procurement by Vendor</h3>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto">
                  <table className="min-w-full text-sm">
                    <thead className="sticky top-0 bg-gradient-to-r from-gray-50 to-gray-100 z-10">
                      <tr>
                        <th className="text-left py-2 px-3 text-xs font-semibold text-gray-600 uppercase tracking-wider">Vendor</th>
                        <th className="text-right py-2 px-3 text-xs font-semibold text-gray-600 uppercase tracking-wider">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {vendorTable.map((r, i) => (
                        <tr key={i} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                          <td className="py-3 px-3 text-gray-700">{r.vendor}</td>
                          <td className="py-3 px-3 text-right font-semibold text-gray-900">
                            {Math.round(r.procurement).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Treemap */}
              <div className="bg-white border border-gray-200 rounded-2xl p-6 h-80 shadow-sm overflow-hidden flex flex-col">
                <div className="flex justify-between items-center mb-4 flex-shrink-0">
                  <h3 className="text-base font-semibold text-gray-800">Vendors – Size & Health</h3>
                  <select
                    value={treemapMeasure}
                    onChange={(e) =>
                      setTreemapMeasure(e.target.value as any)
                    }
                    className="border border-gray-300 rounded-lg text-sm px-3 py-1.5 bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  >
                    <option value="proc">Procurement</option>
                    <option value="items"># Items</option>
                  </select>
                </div>
                <div className="flex-1 min-h-0 -mx-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <Treemap
                      data={treemapChildren}
                      dataKey="size"
                      content={<TreemapNode />}
                      isAnimationActive={false}
                      aspectRatio={4/3}
                    >
                      <Tooltip
                        content={({ active, payload }) => {
                          if (active && payload && payload[0]) {
                            const data = payload[0].payload;
                            return (
                              <div className="bg-white border border-gray-200 rounded-lg p-3 shadow-lg">
                                <p className="font-semibold text-gray-900 mb-1">{data.name || "Unknown"}</p>
                                <p className="text-sm text-gray-600">
                                  Procurement: <span className="font-medium">{formatK(data.procurement || 0)}</span>
                                </p>
                                <p className="text-sm text-gray-600">
                                  Items: <span className="font-medium">{data.items || 0}</span>
                                </p>
                              </div>
                            );
                          }
                          return null;
                        }}
                      />
                    </Treemap>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>
        )}

      {/* ================= OTHER TABS ================= */}
      {activeTab === "stockDetail" && (
        <StockDetailTab
          key={`stock-${dataVersion}`}
          data={fdata}
          selectedMonths={selectedMonths}
          filters={{
            itemCode: effective.itemCode,
            productType: effective.productType,
            vehicle: effective.vehicle,
          }}
          // 👇 ADD THIS LINE
          onStockFileUploaded={reloadFromApi}
          />
        )}
      {/* FORECASTS */}
            {activeTab === "forecasts" && (
              <ForecastsTab
                key={`forecast-${dataVersion}`}
                combo={{
                  vendor:  effective.vendor[0]  || "",
                  vehicle: effective.vehicle[0] || "",
                  itemCode:effective.itemCode[0]|| "",
                }}
                multi={{
                  itemCodes: effective.itemCode,
                  vendors:   effective.vendor,
                  vehicles:  effective.vehicle,
                }}
                onHistoryUpdated={handleHistoryUpdated}
              />
            )}
            {/* PROCUREMENT DETAIL */}
            {activeTab === "detail" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
                  <h2 className="text-xl font-bold text-gray-800">Procurement Detail — {effectiveMonth || "—"}</h2>
                  <div className="text-sm font-medium text-gray-600 bg-gray-100 px-3 py-1.5 rounded-lg">Rows: {detailRows.length.toLocaleString()}</div>
                </div>
                <div className="rounded-2xl border border-gray-200 overflow-hidden shadow-sm bg-white">
                  <table className="min-w-full text-sm">
                    <thead className="bg-gradient-to-r from-gray-50 to-gray-100">
                      <tr>
                        <th className="p-3 text-left w-[28%] font-semibold text-gray-700">Item</th>
                        <th className="p-3 text-left w-[14%] font-semibold text-gray-700">Product type</th>
                        <th className="p-3 text-left w-[28%] font-semibold text-gray-700">Vendor</th>
                        <th className="p-3 text-left w-[10%] font-semibold text-gray-700">KIT Item</th>
                        <th className="p-3 text-left font-semibold text-gray-700">Procurement</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((r, i) => (
                        <tr key={i} className={`${i % 2 ? "bg-gray-50" : "bg-white"} hover:bg-blue-50 transition-colors`}>
                          <td className="p-3 text-gray-800">{r.item || "-"}</td>
                          <td className="p-3 text-gray-700">{r.productType}</td>
                          <td className="p-3 text-gray-700">{r.vendor}</td>
                          <td className="p-3 text-gray-700">{r.vehicle}</td>
                          <td className="p-3">
                            <div className="flex items-center gap-3">
                              <div className="relative w-full h-2.5 bg-gray-200 rounded-full overflow-hidden">
                                <div
                                  className="absolute left-0 top-0 h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500"
                                  style={{ width: `${Math.max(2, (r.volume / Math.max(1, maxVolume)) * 100)}%` }}
                                />
                              </div>
                              <span className="whitespace-nowrap text-gray-900 font-semibold min-w-[80px] text-right">
                                {r.volume.toLocaleString()}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-end gap-3 bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
                  <button
                    className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <span className="text-sm font-medium text-gray-700 bg-gray-100 px-4 py-2 rounded-lg">
                    Page {page} / {totalPages}
                  </span>
                  <button
                    className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
            {/* DISCREPANCIES */}
            {activeTab === "discrepancies" && (
              <div className="space-y-6">
                <div className="flex items-center justify-between bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                  <div>
                    <h2 className="text-xl font-bold text-gray-800">Data Patterns - Missing Months</h2>
                    <p className="text-sm text-gray-500 mt-1">Identify SKUs with incomplete monthly data</p>
                  </div>
                  <div className="text-sm font-medium text-gray-700 bg-amber-50 border border-amber-200 px-4 py-2 rounded-lg">
                    Window: <b>{selectedMonths[0] || "—"}</b> →{" "}
                    <b>{selectedMonths[selectedMonths.length - 1] || "—"}</b>{" "}
                    ({selectedMonths.length} mo)
                  </div>
                </div>

                {/* Distribution */}
                <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h3 className="text-lg font-semibold text-gray-800">Distribution of Missing Months per SKU</h3>
                      <p className="text-sm text-gray-500 mt-1">Click a bar to filter by missing month count</p>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      {discMissingFilter !== undefined && (
                        <>
                          <span>
                            Filtering: exactly <b>{discMissingFilter}</b> missing month(s)
                          </span>
                          <button
                            className="px-2 py-1 border rounded bg-white hover:bg-gray-50"
                            onClick={() => setDiscMissingFilter(undefined)}
                          >
                            Clear filter
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={disc.dist} margin={{ top: 16, right: 24, left: 8, bottom: 32 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                        <XAxis
                          dataKey="missing"
                          tickMargin={8}
                          stroke="#6b7280"
                          label={{ value: "Number of Missing Months", position: "insideBottom", offset: -6 }}
                        />
                        <YAxis
                          tickMargin={8}
                          stroke="#6b7280"
                          label={{ value: "Number of Item Groups", angle: -90, position: "insideLeft" }}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'white',
                            border: '1px solid #e5e7eb',
                            borderRadius: '8px',
                            boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
                          }}
                          formatter={(v: any, n: string) =>
                            n === "groups" ? [`${v} item group(s)`, "Groups"] : [v, "Missing"]
                          }
                          labelFormatter={(lab) => `Missing: ${lab} month(s)`}
                        />
                        <Bar
                          dataKey="groups"
                          cursor="pointer"
                          onClick={(d) => setDiscMissingFilter((d as any).missing as number)}
                          fill="#3b82f6"
                          radius={[8, 8, 0, 0]}
                        >
                          <LabelList dataKey="groups" position="top" />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="text-xs text-gray-500 mt-3 bg-blue-50 border border-blue-100 rounded-lg p-2">
                    💡 Click a bar to filter the table to SKUs with exactly that many missing months.
                  </div>
                </div>

                {/* Issues table */}
                <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-sm">
                  <table className="min-w-full text-sm">
                    <thead className="bg-gradient-to-r from-gray-50 to-gray-100">
                      <tr>
                        <th className="p-3 text-left w-[14%] font-semibold text-gray-700">Kit Item</th>
                        <th className="p-3 text-left w-[28%] font-semibold text-gray-700">Vendor (OEM)</th>
                        <th className="p-3 text-left w-[14%] font-semibold text-gray-700">Item Code</th>
                        <th className="p-3 text-left font-semibold text-gray-700">Item</th>
                        <th className="p-3 text-right w-[12%] font-semibold text-gray-700">
                          {discMissingFilter === 0
                            ? "Missing Months (0)"
                            : discMissingFilter === undefined
                            ? "Missing Months"
                            : `Missing Months (${discMissingFilter})`}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedTableRows.map((r, i) => (
                        <tr
                          key={r.key}
                          className={`${i % 2 ? "bg-gray-50" : "bg-white"} hover:bg-blue-50 cursor-pointer transition-colors ${
                            derivedDiscFocusKey === r.key ? "ring-2 ring-blue-400 bg-blue-50" : ""
                          }`}
                          onClick={() => setDiscFocusKey(r.key)}
                        >
                          <td className="p-3 text-gray-800">{r.vehicle || "-"}</td>
                          <td className="p-3 text-gray-700">{r.vendor || "-"}</td>
                          <td className="p-3 text-gray-700">{r.itemCode || "-"}</td>
                          <td className="p-3 text-gray-700">{r.itemDesc || "-"}</td>
                          <td className="p-3 text-right font-semibold text-gray-900">{r.missing}</td>
                        </tr>
                      ))}

                      {!paginatedTableRows.length && (
                        <tr>
                          <td className="p-4 text-center text-gray-500" colSpan={5}>
                            <span className="inline-flex items-center gap-2">
                              <span className="text-green-600">✅</span>
                              {discMissingFilter === 0
                                ? "No complete SKUs (0 missing months) for the current filters."
                                : discMissingFilter === undefined
                                ? "No issues found for the current filters."
                                : `No SKUs with exactly ${discMissingFilter} missing months.`}
                            </span>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Controls */}
                {tableRows.length > 0 && (
                  <div className="flex items-center justify-end gap-4">
                    <button
                      className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-gray-50 transition-colors"
                      disabled={discPage === 1}
                      onClick={() => setDiscPage(p => Math.max(1, p - 1))}
                    >
                      Prev
                    </button>

                    <span className="text-sm text-gray-600">
                      Page <b>{discPage}</b> / <b>{discTotalPages}</b>
                    </span>

                    <button
                      className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-gray-50 transition-colors"
                      disabled={discPage === discTotalPages}
                      onClick={() => setDiscPage(p => Math.min(discTotalPages, p + 1))}
                    >
                      Next
                    </button>
                  </div>
                )}

                {/* Detail matrix */}
                {paginatedTableRows.length > 0 && derivedDiscFocusKey && (() => {
                  const row = tableRows.find((x) => x.key === derivedDiscFocusKey);
                  if (!row) return null;
                  const monthsList = disc.stats.months as string[];
                  return (
                    <div className="space-y-4">
                      <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                        <h3 className="text-lg font-bold text-gray-800 mb-4">Detail View</h3>

                        <div className="rounded-xl border border-gray-200 p-5 bg-gradient-to-br from-gray-50 to-white text-sm grid md:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-gray-600">Kit Item:</span>
                              <span className="text-gray-900">{row.vehicle || "-"}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-gray-600">Vendor (OEM):</span>
                              <span className="text-gray-900">{row.vendor || "-"}</span>
                            </div>
                          </div>
                          <div className="space-y-2">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-gray-600">Item Code:</span>
                              <span className="text-gray-900">{row.itemCode || "-"}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-gray-600">Item:</span>
                              <span className="text-gray-900">{row.itemDesc || "-"}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-gray-600">Missing Months:</span>
                              <span className="text-red-600 font-bold">{row.missing}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="bg-white border border-gray-200 rounded-2xl overflow-auto shadow-sm">
                        <table className="min-w-full text-sm">
                          <thead className="bg-gradient-to-r from-gray-50 to-gray-100 sticky top-0">
                            <tr>
                              <th className="p-3 text-left w-[26%] font-semibold text-gray-700">Item</th>
                              {monthsList.map((m) => (
                                <th key={m} className="p-3 text-center whitespace-nowrap font-semibold text-gray-700">{niceM(m)}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            <tr className="hover:bg-gray-50">
                              <td className="p-3 font-medium text-gray-800">{row.itemDesc || row.itemCode || "-"}</td>
                              {monthsList.map((m) => {
                                const present = row.monthsSeen.has(m);
                                const val = row.monthQty[m] ?? 0;
                                return (
                                  <td
                                    key={m}
                                    className={`p-3 text-center font-medium ${present ? "text-gray-900 bg-white" : "bg-amber-50 text-amber-700 border-2 border-amber-200"}`}
                                    title={present ? (val || 0).toLocaleString() : "Missing"}
                                  >
                                    {present ? (val || 0).toLocaleString() : "—"}
                                  </td>
                                );
                              })}
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
      {/* Keep Procurement tab mounted after first visit so approval/operations keep running when user switches tabs */}
      {hasVisitedProcurement && (
        <div className={activeTab === "Procurement" ? "block" : "hidden"}>
          <ProcurementOperationTab />
        </div>
      )}

      {/* CHAT */}
            {activeTab === "chat" && (
              <InsightsChatTab
                key={`chat-${dataVersion}`}
                data={fdata}
                combo={{
                  vendor: selectedVendor,
                  vehicle: selectedKit,
                  itemCode: selectedItemCode,
                }}
                forecastFileUrl="/forecasts_next3_wide_20251009_1503.csv"
              />
            )}

    </div>
    </main>
    </div>
  );
}
