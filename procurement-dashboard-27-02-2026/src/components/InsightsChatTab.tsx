// components/InsightsChatTab.tsx
import React, { useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";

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

/* ---------------- Types ---------------- */
export type Row = {
  month: string; // "YYYY-MM"
  itemCode: string;
  productType: string;
  vendor: string;
  vehicle: string;
  itemDesc: string;
  procurement: number;
  stock?: number;
  reorderLevel?: number;
};

type TablePayload = { columns: string[]; rows: Record<string, unknown>[] };

type Msg =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      text: string;
      table?: TablePayload;
      chart?: { series: { month: string; value: number }[] };
    };

export type InsightsChatTabProps = {
  data: Row[]; 
  combo?: { vendor?: string; vehicle?: string; itemCode?: string };
  forecastFileUrl?: string;
};

/* ---------------- Utils ---------------- */
const formatK = (n: number) => {
  const v = Math.abs(n);
  if (v >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${Math.round(n)}`;
};

const monthSort = (a: string, b: string) => {
  const ta = Date.parse(`${a}-01`);
  const tb = Date.parse(`${b}-01`);
  if (isNaN(ta) || isNaN(tb)) return String(a).localeCompare(String(b));
  return ta - tb;
};

const uniq = <T,>(arr: T[]) => Array.from(new Set(arr));

function sliceByTime(q: string, rows: Row[]) {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = now.getMonth() + 1;
  const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

  const lastMonthDate = new Date(yyyy, mm - 2, 1);
  const lastMonth = ym(lastMonthDate.getFullYear(), lastMonthDate.getMonth() + 1);

  const last12 = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const d = new Date(yyyy, mm - 1 - i, 1);
    last12.add(ym(d.getFullYear(), d.getMonth() + 1));
  }

  const ql = q.toLowerCase();
  if (["last 12 months", "trailing 12 months", "ttm", "l12m", "past year", "previous year"].some((k) => ql.includes(k)))
    return rows.filter((r) => last12.has(r.month));
  if (["this year", "ytd", "year to date"].some((k) => ql.includes(k)))
    return rows.filter((r) => r.month.startsWith(`${yyyy}-`));
  if (ql.includes("last month")) return rows.filter((r) => r.month === lastMonth);

  return rows;
}

/* ------------- Deterministic Q&A -------------- */
type QAResult =
  | { kind: "text"; text: string }
  | { kind: "table"; text: string; columns: string[]; rows: any[] }
  | { kind: "chart"; text: string; series: { month: string; value: number }[] };

function groupSum<T extends Record<string, any>>(rows: T[], key: keyof T, measure: keyof T) {
  const acc = new Map<string, number>();
  rows.forEach((r) => {
    const k = String(r[key] ?? "(Unknown)");
    const v = Number(r[measure] ?? 0);
    acc.set(k, (acc.get(k) || 0) + (Number.isFinite(v) ? v : 0));
  });
  return Array.from(acc.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
}

function answerQuestion(q: string, data: Row[]): QAResult {
  const ql = q.toLowerCase().trim();
  if (!data.length) return { kind: "text", text: "No rows in current scope." };

  const scoped = sliceByTime(ql, data);

  // total
  if (
    ql.includes("total spend") ||
    ql.includes("overall spend") ||
    ql.includes("total procurement") ||
    ql === "total" ||
    ql === "total procurement"
  ) {
    const total = scoped.reduce((s, r) => s + (r.procurement || 0), 0);
    return { kind: "text", text: `Total procurement = ${total.toLocaleString()} (${formatK(total)}).` };
  }

  // top vendors
  if (ql.includes("top vendors") || (ql.includes("vendors") && ql.includes("top"))) {
    const rows = groupSum(scoped, "vendor", "procurement").slice(0, 15);
    return {
      kind: "table",
      text: "Top vendors by procurement:",
      columns: ["Vendor", "Procurement"],
      rows: rows.map((r) => ({ Vendor: r.name, Procurement: Math.round(r.value) })),
    };
  }

  // top items
  if (ql.includes("top items") || (ql.includes("items") && ql.includes("top"))) {
    const keyOf = (r: Row) => r.itemDesc || r.itemCode || "(Unknown)";
    const acc = new Map<string, number>();
    scoped.forEach((r) => acc.set(keyOf(r), (acc.get(keyOf(r)) || 0) + (r.procurement || 0)));
    const rows = Array.from(acc.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 15);
    return {
      kind: "table",
      text: "Top items by procurement:",
      columns: ["Item", "Procurement"],
      rows: rows.map((r) => ({ Item: r.name, Procurement: Math.round(r.value) })),
    };
  }

  // spend/procurement by <dim>
  if (ql.includes("spend by") || ql.includes("procurement by") || ql.includes("by month")) {
    const dim = ql.match(/by ([a-z ]+)\??$/)?.[1]?.trim() || (ql.includes("by month") ? "month" : "");
    const dimNorm = (dim || "").toLowerCase();

    if (!dimNorm || dimNorm === "month") {
      const byM = new Map<string, number>();
      scoped.forEach((r) => byM.set(r.month, (byM.get(r.month) || 0) + (r.procurement || 0)));
      const series = Array.from(byM.entries())
        .map(([month, value]) => ({ month, value }))
        .sort((a, b) => monthSort(a.month, b.month));
      return { kind: "chart", text: "Procurement by month:", series };
    }

    const cand: Array<keyof Row> = ["vendor", "productType", "vehicle", "itemCode"];
    const key = cand.find(
      (c) => c.toLowerCase() === dimNorm || c.toLowerCase().includes(dimNorm) || dimNorm.includes(c.toLowerCase())
    );
    if (!key) {
      return { kind: "text", text: "Unknown dimension. Try: month, vendor, product type, or vehicle." };
    }
    const rows = groupSum(scoped, key, "procurement").slice(0, 50);
    const nice = key === "productType" ? "Product Type" : key === "itemCode" ? "Customer Name" : key === "vehicle" ? "KIT Item" : "Vendor";
    return {
      kind: "table",
      text: `Procurement by ${nice}:`,
      columns: [nice, "Procurement"],
      rows: rows.map((r) => ({ [nice]: r.name, Procurement: Math.round(r.value) })),
    };
  }

  // low stock
  if (ql.includes("low stock") || ql.includes("stockout") || ql.includes("below reorder")) {
    const haveStock = scoped.some((r) => typeof r.stock === "number");
    if (!haveStock) return { kind: "text", text: "No stock columns found to assess low stock." };
    const rows = scoped
      .filter((r) => {
        const stk = Number(r.stock || 0);
        const rop = Number(r.reorderLevel || 0);
        return rop ? stk < rop : stk <= 0;
      })
      .map((r) => ({
        Item: r.itemDesc || r.itemCode || "(Unknown)",
        Vendor: r.vendor || "-",
        Stock: Math.round(Number(r.stock || 0)),
        ReorderLevel: Number(r.reorderLevel || 0) || null,
      }));
    if (!rows.length) return { kind: "text", text: "No low-stock risks in the current scope." };
    return { kind: "table", text: "Potential low-stock items:", columns: ["Item", "Vendor", "Stock", "ReorderLevel"], rows };
  }

  // help
  if (ql === "help" || ql === "?" || ql.includes("what can i ask")) {
    return {
      kind: "text",
      text:
        "Try:\n• total spend\n• top vendors / top items\n• spend by month | vendor | product type | vehicle\n• low stock / below reorder\n• add 'last 12 months', 'this year', or 'last month'",
    };
  }

  // default
  const total = scoped.reduce((s, r) => s + (r.procurement || 0), 0);
  const months = uniq(scoped.map((r) => r.month)).sort(monthSort);
  return {
    kind: "text",
    text:
      `\nQuick scope:\n` +
      `• Months: ${months[0] ?? "—"} → ${months[months.length - 1] ?? "—"} (${months.length})\n` +
      `• Total procurement: ${total.toLocaleString()} (${formatK(total)})\n\n`,
  };
}

/* ---------- Detect "forecast" intent (only months 1–3) ---------- */
type ForecastIntent = { kind: "forecast"; months: 1 | 2 | 3 } | { kind: "other" };

function parseIntent(q: string): ForecastIntent {
  const s = q.toLowerCase();
  let months: 1 | 2 | 3 = 3;
  const m = s.match(/(\d+)\s*(month|months|mon|m)\b/);
  if (m) {
    const n = Math.max(1, Math.min(3, Number(m[1]) || 3)) as 1 | 2 | 3;
    months = n;
  }
  if (/\b(forecast|predict|next)\b/.test(s)) return { kind: "forecast", months };
  return { kind: "other" };
}

/* ---------- Call your FastAPI /api/forecasts (reads outputs/forecasts_latest.csv) ---------- */
async function fetchForecastFromServer(params: {
  months: 1 | 2 | 3;
  vendor?: string;
  vehicle?: string;
  itemCode?: string;
  overallByItemCode?: boolean;
}) {
  const qs = new URLSearchParams();
  qs.set("months", String(params.months));
  if (params.vendor) qs.set("oem", params.vendor);
  if (params.vehicle) qs.set("kit", params.vehicle);
  if (params.itemCode) qs.set("item_code", params.itemCode);
  if (params.overallByItemCode) qs.set("overall_by_item_code", "true");

  const res = await fetch(`/api/forecasts?${qs.toString()}`);
  if (!res.ok) throw new Error(`Forecast API ${res.status}`);
  return res.json() as Promise<
    | { mode: "normal"; data: Record<string, any>[] }
    | { mode: "overall_item_code"; data: Record<string, any>[] }
  >;
}

/* ---------- Turn forecast API response into a chat message (table + chart) ---------- */
function formatForecastResponse(
  api: { mode: string; data: Record<string, any>[] },
  months: 1 | 2 | 3
): Msg {
  if (api.mode === "normal") {
    if (!api.data.length) {
      return { role: "assistant", text: "No matching entries found in the forecast file for this selection." };
    }
    const monthCols = Object.keys(api.data[0]).filter(c => /^\d{4}-\d{2}$/.test(c)).slice(0, months);
    const monthSums = new Map<string, number>();
    api.data.forEach(r => {
      monthCols.forEach(m => {
        monthSums.set(m, (monthSums.get(m) || 0) + (Number(r[m]) || 0));
      });
    });
    const series = Array.from(monthSums.entries())
      .map(([month, value]) => ({ month, value }))
      .sort((a,b) => (a.month < b.month ? -1 : 1));
    const table = series.map(s => ({ Month: s.month, Forecast: Math.round(s.value) }));
    return {
      role: "assistant",
      text: `Forecast (sum across ${api.data.length} row(s)) for ${months} month(s):`,
      table: { columns: ["Month", "Forecast"], rows: table },
      chart: { series }
    };
  }

  if (api.mode === "overall_item_code") {
    if (!api.data.length) {
      return { role: "assistant", text: "No matching item was found in the forecast file." };
    }
    const row = api.data[0];
    const monthCols = Object.keys(row).filter(c => /^\d{4}-\d{2}$/.test(c)).slice(0, months);
    const series = monthCols
      .map(m => ({ month: m, value: Number(row[m]) || 0 }))
      .sort((a,b) => (a.month < b.month ? -1 : 1));
    const table = series.map(s => ({ Month: s.month, Forecast: Math.round(s.value) }));
    return {
      role: "assistant",
      text: `Forecast for item ${String(row["Customer Name"] ?? row["Item Code"] ?? "")} (${months} month(s)):`,
      table: { columns: ["Month", "Forecast"], rows: table },
      chart: { series }
    };
  }

  return { role: "assistant", text: "Unexpected forecast API response." };
}


/* ----------- Compact context for LLM ---------- */
function buildLLMContext(question: string, data: Row[]) {
  const total = data.reduce((s, r) => s + (r.procurement || 0), 0);

  const byM = new Map<string, number>();
  data.forEach((r) => byM.set(r.month, (byM.get(r.month) || 0) + (r.procurement || 0)));
  const spendByMonth = Array.from(byM.entries())
    .map(([month, value]) => ({ month, value }))
    .sort((a, b) => monthSort(a.month, b.month))
    .slice(-24);

  const vMap = new Map<string, number>();
  const iMap = new Map<string, number>();
  data.forEach((r) => {
    vMap.set(r.vendor || "(Unknown)", (vMap.get(r.vendor || "(Unknown)") || 0) + (r.procurement || 0));
    const item = r.itemDesc || r.itemCode || "(Unknown)";
    iMap.set(item, (iMap.get(item) || 0) + (r.procurement || 0));
  });
  const topVendors = Array.from(vMap.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 15);
  const topItems = Array.from(iMap.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 15);

  const stockRisks = data
    .filter((r) => typeof r.stock === "number")
    .filter((r) => (r.reorderLevel ? (r.stock || 0) < r.reorderLevel : (r.stock || 0) <= 0))
    .slice(0, 50)
    .map((r) => ({
      item: r.itemDesc || r.itemCode || "(Unknown)",
      vendor: r.vendor || "-",
      stock: Number(r.stock || 0),
      reorderLevel: Number(r.reorderLevel || 0) || null,
    }));

  const scope = {
    months: uniq(data.map((d) => d.month)).sort(monthSort),
    vendors: uniq(data.map((d) => d.vendor)).slice(0, 50),
    productTypes: uniq(data.map((d) => d.productType)).slice(0, 50),
    vehicles: uniq(data.map((d) => d.vehicle)).slice(0, 50),
  };

  return {
  question,
  totals: {
    procurement: total,
    uniqueVendors: new Set(data.map(d => d.vendor)).size,
  },
  monthlyTrend: spendByMonth,
  topVendors,
  topItems,
  stockRisks,
  scope: {
    months: uniq(data.map(d => d.month)).sort(monthSort),
    vendors: uniq(data.map(d => d.vendor)),
    productTypes: uniq(data.map(d => d.productType)),
    vehicles: uniq(data.map(d => d.vehicle)),
  },
};

}

/* ---------------- Component ---------------- */
const starter = [
  "total spend",
  "top vendors",
  "spend by month",
  "spend by vendor",
  "low stock",
  "top items last 12 months",
];

export default function InsightsChatTab({ data, combo, forecastFileUrl }: InsightsChatTabProps) {
  const [messages, setMessages] = useState<Msg[]>([
    {
      role: "assistant",
      text:
        "Hi! Ask me about your procurement data (e.g., total spend, top vendors, spend by month, low stock). Add 'last 12 months' to time-slice.",
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const monthsWindow = useMemo(() => uniq(data.map((d) => d.month)).sort(monthSort), [data]);

async function onSend(query?: string) {
  const q = (query ?? input).trim();
  if (!q) return;

  setInput("");
  setBusy(true);
  setMessages((m) => [...m, { role: "user", text: q }]);


const local = answerQuestion(q, data);

// Build a Msg in a way TS can narrow correctly
let baseMsg: Msg;
if (local.kind === "text") {
  baseMsg = { role: "assistant", text: local.text };
} else if (local.kind === "table") {
  baseMsg = {
    role: "assistant",
    text: local.text,
    table: { columns: local.columns, rows: local.rows },
  };
} else {
  baseMsg = {
    role: "assistant",
    text: local.text,
    chart: { series: local.series },
  };
}

// Append it (type-safe)
setMessages((prev: Msg[]) => [...prev, baseMsg]);

  try {
    const resp = await fetch("/api/ai/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: q, context: buildLLMContext(q, data) }),
    });
    const j = await resp.json();

    if (resp.ok && j?.text) {
      setMessages((m) => [...m, { role: "assistant", text: j.text }]);
    } else {
      setMessages((m) => [
        ...m,
        { role: "assistant", text: `LLM error: ${j?.error || "unknown"}${j?.detail ? `\n\nDetail: ${JSON.stringify(j.detail).slice(0, 800)}` : ""}` },
      ]);
    }
  } catch (e: any) {
    setMessages((m) => [...m, { role: "assistant", text: `LLM call failed: ${e?.message || e}` }]);
  } finally {
    setBusy(false);
    requestAnimationFrame(() =>
      scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" })
    );
  }
}


  return (
    <div className="flex flex-col h-[70vh]">
      {/* Header */}
      <div className="mb-3 flex items-center justify-between text-sm text-gray-600">
        <div>
          <span className="font-medium">Scope:</span>{" "}
          <span className="text-gray-700">
            {monthsWindow[0] || "—"} → {monthsWindow[monthsWindow.length - 1] || "—"} ({monthsWindow.length} mo)
          </span>
          {combo?.vendor && (
            <span className="ml-2">
              • Vendor: <b>{combo.vendor}</b>
            </span>
          )}
          {combo?.vehicle && (
            <span className="ml-2">
              • KIT: <b>{combo.vehicle}</b>
            </span>
          )}
          {combo?.itemCode && (
            <span className="ml-2">
              • Item: <b>{combo.itemCode}</b>
            </span>
          )}
        </div>
        {forecastFileUrl && (
          <a href={forecastFileUrl} className="underline hover:no-underline" target="_blank" rel="noreferrer">
            Download next-3 forecast CSV
          </a>
        )}
      </div>

      {/* Suggestions */}
      <div className="flex flex-wrap gap-2 mb-3">
        {starter.map((s) => (
          <button key={s} onClick={() => onSend(s)} className="px-2.5 py-1.5 text-xs rounded-full border bg-white hover:bg-gray-50">
            {s}
          </button>
        ))}
      </div>

      {/* Thread */}
<div
  ref={scrollerRef}
  className="flex-1 overflow-auto rounded-xl border bg-white p-4 space-y-4"
  aria-live="polite"
>
  {messages.map((m, idx) => (
    <div key={idx} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
      {(() => {
        // WIDE bubble when the assistant shows a table or a chart
        const isWide = m.role === "assistant" && (m as any).table || (m as any).chart;

        return (
          <div
            className={`${isWide ? "w-full max-w-5xl" : "max-w-[80%]"} rounded-2xl px-4 py-2 text-sm shadow-sm ${
              m.role === "user" ? "bg-blue-600 text-white" : "bg-gray-50 border"
            }`}
          >
            {/* text */}
            <div className="whitespace-pre-wrap">{m.text}</div>

            {/* optional table */}
            {m.role === "assistant" && (m as any).table ? (
              (() => {
                const t = (m as any).table as { columns: string[]; rows: Record<string, unknown>[] };
                return (
                  <div className="mt-3 overflow-auto rounded-lg bg-white min-w-[48rem]">
                    <table className="min-w-full text-xs">
                      <thead className="sticky top-0 bg-gray-100">
                        <tr>
                          {t.columns.map((c) => (
                            <th key={c} className="p-2 text-left whitespace-nowrap border-b border-gray-200">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {t.rows.map((r, i) => (
                          <tr key={i} className={i % 2 ? "bg-gray-50" : ""}>
                            {t.columns.map((c) => (
                              <td key={c} className="p-2 whitespace-nowrap border-b border-gray-100">
                                {String((r as Record<string, unknown>)[c] ?? "")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()
            ) : null}

            {/* optional chart */}
            {m.role === "assistant" && (m as any).chart && (m as any).chart.series?.length ? (
              (() => {
                const c = (m as any).chart as { series: { month: string; value: number }[] };
                return (
                  <div className="mt-3 h-80 w-full max-w-5xl">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={c.series} margin={{ top: 12, right: 20, left: 6, bottom: 40 }}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis
                          dataKey="month"
                          angle={-60}
                          textAnchor="end"
                          interval="preserveStartEnd"
                          tickMargin={14}
                        />
                        <YAxis tickFormatter={(v: any) => formatK(Number(v))} />
                        <Tooltip
                          formatter={(v: any) => Number(v).toLocaleString()}
                          labelFormatter={(lab) => `Month: ${lab}`}
                        />
                        <Line type="monotone" dataKey="value" strokeWidth={3} dot={{ r: 2 }} activeDot={{ r: 4 }}>
                          <LabelList dataKey="value" position="top" formatter={(v: any) => formatK(Number(v))} />
                        </Line>
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                );
              })()
            ) : null}
          </div>
        );
      })()}
    </div>
  ))}

  {/* busy indicator */}
  {busy && (
    <div className="flex justify-start">
      <div className="max-w-[80%] rounded-2xl px-4 py-2 text-sm bg-gray-50 border shadow-sm">
        <span className="inline-flex items-center gap-2">
          <span className="animate-pulse inline-block w-2 h-2 rounded-full bg-gray-400" />
          Thinking…
        </span>
      </div>
    </div>
  )}
</div>


      {/* Input */}
      <form
        className="mt-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        <textarea
          className="flex-1 resize-none rounded-xl border bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          rows={2}
          placeholder="Ask: total spend, top vendors, spend by month, low stock…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium disabled:opacity-50" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
