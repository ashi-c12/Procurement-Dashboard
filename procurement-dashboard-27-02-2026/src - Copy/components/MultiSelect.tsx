"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";

type MultiSelectProps = {
  label?: string;
  options: string[];           // full list to show
  values: string[];            // currently selected values
  onChange: (values: string[]) => void;
  placeholder?: string;
  className?: string;
  maxHeightPx?: number;
  /** NEW: values that should be shown but disabled (grey/frozen) */
  disabledValues?: string[];
};

export default function MultiSelect({
  label,
  options,
  values,
  onChange,
  placeholder = "Select...",
  className = "",
  maxHeightPx = 280,
  disabledValues = [],
}: MultiSelectProps): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const boxRef = useRef<HTMLDivElement | null>(null);

  // close when clicking outside
  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!boxRef.current) return;
      if (!boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const filteredAll = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((o) => (o || "").toLowerCase().includes(needle));
  }, [options, q]);

  // Split the filtered list into enabled vs disabled
  const disabledSet = useMemo(() => new Set(disabledValues), [disabledValues]);
  const enabledFiltered = useMemo(
    () => filteredAll.filter((o) => !disabledSet.has(o)),
    [filteredAll, disabledSet]
  );
  const disabledFiltered = useMemo(
    () => filteredAll.filter((o) => disabledSet.has(o)),
    [filteredAll, disabledSet]
  );

  const toggle = (val: string) => {
    if (disabledSet.has(val)) return; // frozen
    if (values.includes(val)) onChange(values.filter((v) => v !== val));
    else onChange([...values, val]);
  };

  // "Select all" should consider only enabled+visible options
  const shownSelectedCount = enabledFiltered.filter((v) => values.includes(v)).length;
  const allShownChecked =
    enabledFiltered.length > 0 && enabledFiltered.every((o) => values.includes(o));
  const someShownChecked = !allShownChecked && shownSelectedCount > 0;

  const displayText =
    values.length === 0
      ? (placeholder || "Select...")
      : values.length === 1
      ? values[0] || "(Unknown)"
      : `${values.length} selected`;

  return (
    <div className={`relative ${className}`} ref={boxRef}>
      {label && <label className="text-xs uppercase text-gray-600 block mb-1">{label}</label>}

      <button
        type="button"
        className="w-full border rounded-lg px-3 py-2 bg-white text-left flex items-center justify-between"
        onClick={() => setOpen((o) => !o)}
      >
        <span className={values.length ? "text-gray-900" : "text-gray-500"}>{displayText}</span>
        <svg width="16" height="16" viewBox="0 0 20 20" className="opacity-70">
          <path d="M5 7l5 6 5-6H5z" fill="currentColor" />
        </svg>
      </button>

      {open && (
        <div className="absolute z-50 mt-1 w-full rounded-lg border bg-white shadow">
          <div className="p-2 border-b">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search…"
              className="w-full border rounded px-2 py-1"
            />
          </div>

          <div className="p-2 flex items-center gap-2 text-sm">
            <input
              id="ms-all"
              type="checkbox"
              ref={(el) => {
                if (el) el.indeterminate = someShownChecked;
              }}
              checked={allShownChecked}
              onChange={(e) => {
                if (e.target.checked) {
                  // select all enabled + visible
                  const union = Array.from(new Set<string>([...values, ...enabledFiltered]));
                  onChange(union);
                } else {
                  // deselect all enabled + visible
                  onChange(values.filter((v) => !enabledFiltered.includes(v)));
                }
              }}
            />
            <label htmlFor="ms-all">Select all</label>
          </div>

          <div className="max-h-72 overflow-auto" style={{ maxHeight: `${maxHeightPx}px` }}>
            {/* Enabled options first */}
            {enabledFiltered.map((opt) => (
              <label
                key={`en-${opt || "(Unknown)"}`}
                className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-gray-50 cursor-pointer"
              >
                <input
                  type="checkbox"
                  className="accent-blue-600"
                  checked={values.includes(opt)}
                  onChange={() => toggle(opt)}
                />
                <span className="truncate">{opt || "(Unknown)"}</span>
              </label>
            ))}

            {/* Disabled options, greyed/frozen */}
            {disabledFiltered.map((opt) => (
              <label
                key={`dis-${opt || "(Unknown)"}`}
                className="flex items-center gap-2 px-3 py-2 text-sm bg-gray-50 text-gray-400 cursor-not-allowed"
                title="Unavailable for the current selection"
              >
                <input type="checkbox" disabled className="accent-blue-600 opacity-40" />
                <span className="truncate">{opt || "(Unknown)"} </span>
              </label>
            ))}

            {filteredAll.length === 0 && (
              <div className="px-3 py-3 text-sm text-gray-500">No matches</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
