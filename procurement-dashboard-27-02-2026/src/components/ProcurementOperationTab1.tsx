import React, { useEffect, useState, useMemo, useRef } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as ReTooltip,
  CartesianGrid,
  ResponsiveContainer,
  LineChart,
  Line,
} from "recharts";

/* =======================
   Types
======================= */

interface AttachmentRow {
  id?: number | string;
  email_id?: string;
  sender?: string;
  filename?: string;
  timestamp?: string;
  created_at?: string;
  [key: string]: any;
}

interface TimeSeriesPoint {
  date: string;
  count: number;
}

interface WinnerSummary {
  vendor: string;
  wins: number;
}

interface QuotationsResponse {
  rows: Record<string, any>[];
  columns: string[];
}

/* =======================
   Config
======================= */

const BACKEND_BASE = "http://localhost:8000";

/* =======================
   Component
======================= */

const ProcurementOperationTab: React.FC = () => {
  const [popupMessage, setPopupMessage] = useState<string | null>(null);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);

  /* ---------- State ---------- */

  const [rows, setRows] = useState<AttachmentRow[]>([]);
  const [loadingRows, setLoadingRows] = useState<boolean>(true);
  const [errorRows, setErrorRows] = useState<string | null>(null);

  const [timeData, setTimeData] = useState<TimeSeriesPoint[]>([]);
  const [period, setPeriod] = useState<"day" | "week" | "month">("day");
  const [loadingTime, setLoadingTime] = useState<boolean>(true);
  const [errorTime, setErrorTime] = useState<string | null>(null);

  const [quotRows, setQuotRows] = useState<Record<string, any>[]>([]);
  const [quotCols, setQuotCols] = useState<string[]>([]);
  const [loadingQuot, setLoadingQuot] = useState<boolean>(true);
  const [errorQuot, setErrorQuot] = useState<string | null>(null);

  const [winnersSummary, setWinnersSummary] = useState<WinnerSummary[]>([]);
  const [loadingWinners, setLoadingWinners] = useState<boolean>(true);
  const [errorWinners, setErrorWinners] = useState<string | null>(null);

  const [showPoApprovals, setShowPoApprovals] = useState<boolean>(false);
  const [poApprovals, setPoApprovals] = useState<Record<string, any>[]>([]);
  const [approvedPos, setApprovedPos] = useState<Record<string, any>[]>([]);
  const [poApprovalCols, setPoApprovalCols] = useState<string[]>([]);
  const [loadingPoApprovals, setLoadingPoApprovals] = useState<boolean>(false);
  const [poApprovalTab, setPoApprovalTab] = useState<"pending" | "approved">("pending");
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [poFilterRfqId, setPoFilterRfqId] = useState<string>("");
  const [poFilterDescription, setPoFilterDescription] = useState<string>("");
  const [poFilterVendor, setPoFilterVendor] = useState<string>("");
  const [poApprovalPage, setPoApprovalPage] = useState<number>(1);
  const [poApprovalPageSize] = useState<number>(10);
  const [showRfqDropdown, setShowRfqDropdown] = useState<boolean>(false);
  const [showDescriptionDropdown, setShowDescriptionDropdown] = useState<boolean>(false);
  const [showVendorDropdown, setShowVendorDropdown] = useState<boolean>(false);
  const [rfqSearchTerm, setRfqSearchTerm] = useState<string>("");
  const [descriptionSearchTerm, setDescriptionSearchTerm] = useState<string>("");
  const [vendorSearchTerm, setVendorSearchTerm] = useState<string>("");

  const [showInvoiceTables, setShowInvoiceTables] = useState<boolean>(false);
  const [invoiceCombinedRows, setInvoiceCombinedRows] = useState<Record<string, any>[]>([]);
  const [invoiceCombinedCols, setInvoiceCombinedCols] = useState<string[]>([]);
  const [rfqRequirementsRows, setRfqRequirementsRows] = useState<Record<string, any>[]>([]);
  const [rfqRequirementsCols, setRfqRequirementsCols] = useState<string[]>([]);
  const [loadingInvoiceTables, setLoadingInvoiceTables] = useState<boolean>(false);
  const [invoiceTableError, setInvoiceTableError] = useState<string | null>(null);
  const [invoiceFilterRfqId, setInvoiceFilterRfqId] = useState<string>("");
  const [invoiceFilterDescription, setInvoiceFilterDescription] = useState<string>("");
  
  // Refs for dropdown containers to detect outside clicks
  const rfqDropdownRef = useRef<HTMLDivElement>(null);
  const descriptionDropdownRef = useRef<HTMLDivElement>(null);
  const vendorDropdownRef = useRef<HTMLDivElement>(null);
  
  // Click outside handler for dropdowns
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      
      // Check RFQ dropdown
      if (showRfqDropdown && rfqDropdownRef.current && !rfqDropdownRef.current.contains(target)) {
        setShowRfqDropdown(false);
      }
      
      // Check Description dropdown
      if (showDescriptionDropdown && descriptionDropdownRef.current && !descriptionDropdownRef.current.contains(target)) {
        setShowDescriptionDropdown(false);
      }
      
      // Check Vendor dropdown
      if (showVendorDropdown && vendorDropdownRef.current && !vendorDropdownRef.current.contains(target)) {
        setShowVendorDropdown(false);
      }
    };

    // Use a small delay to allow click events to complete before checking
    const timeoutId = setTimeout(() => {
      if (showRfqDropdown || showDescriptionDropdown || showVendorDropdown) {
        document.addEventListener('mousedown', handleClickOutside);
      }
    }, 10);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showRfqDropdown, showDescriptionDropdown, showVendorDropdown]);

  // Get current PO list based on selected tab
  const currentPoList = useMemo(() => {
    return poApprovalTab === "pending" ? poApprovals : approvedPos;
  }, [poApprovalTab, poApprovals, approvedPos]);

  // Filter PO approvals based on filters (AND logic - all filters must match)
  const filteredPoApprovals = useMemo(() => {
    if (!currentPoList.length) return [];
    
    return currentPoList.filter((po: Record<string, any>) => {
      // RFQ ID filter - partial match (case-insensitive)
      const rfqValue = po["RFQ ID"] ? String(po["RFQ ID"]).trim() : "";
      const rfqFilter = poFilterRfqId.trim();
      const rfqMatch = !rfqFilter || (rfqValue && rfqValue.toLowerCase().includes(rfqFilter.toLowerCase()));
      
      // Description filter - partial match (case-insensitive)
      const descValue = po["Description"] ? String(po["Description"]).trim() : "";
      const descFilter = poFilterDescription.trim();
      const descMatch = !descFilter || (descValue && descValue.toLowerCase().includes(descFilter.toLowerCase()));
      
      // Vendor Name filter - partial match (case-insensitive)
      const vendorValue = po["Vendor Name"] ? String(po["Vendor Name"]).trim() : "";
      const vendorFilter = poFilterVendor.trim();
      const vendorMatch = !vendorFilter || (vendorValue && vendorValue.toLowerCase().includes(vendorFilter.toLowerCase()));
      
      // All filters must match (AND logic)
      return rfqMatch && descMatch && vendorMatch;
    });
  }, [currentPoList, poFilterRfqId, poFilterDescription, poFilterVendor]);

  // Get unique values for dropdown filters - filtered based on other selections
  const uniqueRfqIds = useMemo(() => {
    let filtered = currentPoList;
    
    // If Description is selected, only show RFQ IDs that have that Description
    if (poFilterDescription) {
      filtered = filtered.filter((po: Record<string, any>) => 
        po["Description"] && String(po["Description"]).trim().toLowerCase().includes(poFilterDescription.trim().toLowerCase())
      );
    }
    
    // If Vendor is selected, only show RFQ IDs that have that vendor
    if (poFilterVendor) {
      filtered = filtered.filter((po: Record<string, any>) => 
        po["Vendor Name"] && String(po["Vendor Name"]).trim().toLowerCase() === poFilterVendor.trim().toLowerCase()
      );
    }
    
    return Array.from(new Set(filtered.map((po: Record<string, any>) => po["RFQ ID"]).filter(Boolean))).sort();
  }, [currentPoList, poFilterDescription, poFilterVendor]);

  const uniqueDescriptions = useMemo(() => {
    let filtered = currentPoList;
    
    // If RFQ ID is selected, only show Descriptions that have that RFQ ID
    if (poFilterRfqId) {
      filtered = filtered.filter((po: Record<string, any>) => 
        po["RFQ ID"] && String(po["RFQ ID"]).trim().toLowerCase() === poFilterRfqId.trim().toLowerCase()
      );
    }
    
    // If Vendor is selected, only show Descriptions that have that vendor
    if (poFilterVendor) {
      filtered = filtered.filter((po: Record<string, any>) => 
        po["Vendor Name"] && String(po["Vendor Name"]).trim().toLowerCase() === poFilterVendor.trim().toLowerCase()
      );
    }
    
    return Array.from(new Set(filtered.map((po: Record<string, any>) => po["Description"]).filter(Boolean))).sort();
  }, [currentPoList, poFilterRfqId, poFilterVendor]);

  const uniqueVendors = useMemo(() => {
    let filtered = currentPoList;
    
    // If RFQ ID is selected, only show vendors that have that RFQ ID
    if (poFilterRfqId) {
      filtered = filtered.filter((po: Record<string, any>) => 
        po["RFQ ID"] && String(po["RFQ ID"]).trim().toLowerCase() === poFilterRfqId.trim().toLowerCase()
      );
    }
    
    // If Description is selected, only show vendors that have that Description
    if (poFilterDescription) {
      filtered = filtered.filter((po: Record<string, any>) => 
        po["Description"] && String(po["Description"]).trim().toLowerCase().includes(poFilterDescription.trim().toLowerCase())
      );
    }
    
    return Array.from(new Set(filtered.map((po: Record<string, any>) => po["Vendor Name"]).filter(Boolean))).sort();
  }, [currentPoList, poFilterRfqId, poFilterDescription]);

  // Pagination for filtered PO approvals
  const poApprovalTotalPages = Math.ceil(filteredPoApprovals.length / poApprovalPageSize);
  const paginatedPoApprovals = useMemo(() => {
    return filteredPoApprovals.slice(
      (poApprovalPage - 1) * poApprovalPageSize,
      poApprovalPage * poApprovalPageSize
    );
  }, [filteredPoApprovals, poApprovalPage, poApprovalPageSize]);

  // Reset page and selection when filters change only (keep selection when switching Pending/Approved tab)
  useEffect(() => {
    setPoApprovalPage(1);
    setSelectedRowIds(new Set());
  }, [poFilterRfqId, poFilterDescription, poFilterVendor]);

  // Reset to page 1 when switching between Pending and Approved (do not clear selection)
  useEffect(() => {
    setPoApprovalPage(1);
  }, [poApprovalTab]);

  // Invoice Matching Results: single combined table filtered by RFQ ID and Description
  const filteredInvoiceCombinedRows = useMemo(() => {
    if (!invoiceCombinedRows.length) return [];
    const rfq = invoiceFilterRfqId.trim().toLowerCase();
    const desc = invoiceFilterDescription.trim().toLowerCase();
    return invoiceCombinedRows.filter((row: Record<string, any>) => {
      const rowRfq = String(row["RFQ ID"] ?? "").toLowerCase();
      const rowDesc = String(row["Description"] ?? "").toLowerCase();
      return (!rfq || rowRfq.includes(rfq)) && (!desc || rowDesc.includes(desc));
    });
  }, [invoiceCombinedRows, invoiceFilterRfqId, invoiceFilterDescription]);

  // Ensure Quantity (PO) and Quantity (invoice) are always side by side (PO first, then invoice)
  const invoiceCombinedColsOrdered = useMemo(() => {
    const cols = invoiceCombinedCols;
    const iPo = cols.indexOf("Quantity (PO)");
    const iInv = cols.indexOf("Quantity (invoice)");
    if (iPo === -1 || iInv === -1) return cols;
    const rest = cols.filter((c) => c !== "Quantity (PO)" && c !== "Quantity (invoice)");
    const descIdx = rest.indexOf("Description");
    const insertAt = descIdx >= 0 ? descIdx + 1 : 0;
    rest.splice(insertAt, 0, "Quantity (PO)", "Quantity (invoice)");
    return rest;
  }, [invoiceCombinedCols]);

  // Normalize RFQ ID like backend (8-char hex or first 8 chars) so we match combined_table rows
  const normRfqId = (s: string): string => {
    const raw = String(s ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    const hexMatch = raw.match(/[A-F0-9]{8}/);
    if (hexMatch) return hexMatch[0];
    if (raw.length >= 8) return raw.slice(0, 8);
    return raw;
  };

  // Helper: description overlap (exact, contains, or shared word 4+ chars) so more RFQ rows match
  const descOverlap = (a: string, b: string): boolean => {
    const x = (a || "").toLowerCase().trim();
    const y = (b || "").toLowerCase().trim();
    if (!x || !y) return x === y;
    if (x === y || y.includes(x) || x.includes(y)) return true;
    const words = x.split(/\s+/).filter((w) => w.length >= 4);
    return words.some((w) => y.includes(w));
  };

  // Both Quantity (PO) and Quantity (invoice) from the same invoice line; match more rows (RFQ ID + description, or description only, or quantity)
  const rfqRequirementsEnriched = useMemo(() => {
    const getQtyPo = (inv: Record<string, any>) => Number(inv["Quantity (PO)"] ?? inv["Quantity(PO)"] ?? 0) || 0;
    const getQtyInv = (inv: Record<string, any>) => Number(inv["Quantity (invoice)"] ?? inv["Quantity(invoice)"] ?? 0) || 0;
    const pickBest = (list: Record<string, any>[], rfqDescLower: string, qtyRequired: number): Record<string, any> | null => {
      if (!list.length) return null;
      const qtyReq = Number(qtyRequired) || 0;
      const exactDesc = list.filter((inv) => String(inv["Description"] ?? "").trim().toLowerCase() === rfqDescLower);
      const withQtyMatch = (arr: Record<string, any>[]) =>
        arr.find((inv) => qtyReq > 0 && (getQtyPo(inv) === qtyReq || getQtyInv(inv) === qtyReq));
      if (exactDesc.length) return withQtyMatch(exactDesc) ?? exactDesc[0];
      return withQtyMatch(list) ?? list[0];
    };
    return rfqRequirementsRows.map((row: Record<string, any>) => {
      const rfqId = String(row["RFQ ID"] ?? "").trim();
      const rfqDesc = String(row["Description"] ?? "").trim();
      const qtyRequired = Number(row["Qty Required"]) || 0;
      const rfqIdNorm = normRfqId(rfqId);
      const rfqDescLower = rfqDesc.toLowerCase();
      let qtyPo: number | "" = "";
      let qtyInv: number | "" = "";
      if (invoiceCombinedRows.length) {
        const invIdMatch = (inv: Record<string, any>) => {
          const invId = String(inv["RFQ ID"] ?? "").trim();
          const invIdNorm = normRfqId(invId);
          if (!rfqIdNorm || !invIdNorm) return true;
          return invIdNorm === rfqIdNorm ||
            invId.toUpperCase().includes(rfqId.toUpperCase()) || rfqId.toUpperCase().includes(invId.toUpperCase());
        };
        const invDescMatch = (inv: Record<string, any>) => {
          const invDesc = String(inv["Description"] ?? "").trim();
          if (!rfqDescLower && !invDesc) return true;
          if (!rfqDescLower || !invDesc) return rfqDescLower === invDesc.toLowerCase();
          return descOverlap(rfqDesc, invDesc);
        };
        let matching = invoiceCombinedRows.filter((inv) => invIdMatch(inv) && invDescMatch(inv));
        let chosen: Record<string, any> | null = null;
        if (matching.length) {
          chosen = pickBest(matching, rfqDescLower, qtyRequired);
        }
        if (!chosen && rfqIdNorm) {
          const byRfqOnly = invoiceCombinedRows.filter((inv) => normRfqId(String(inv["RFQ ID"] ?? "")) === rfqIdNorm);
          if (byRfqOnly.length) chosen = pickBest(byRfqOnly, rfqDescLower, qtyRequired);
        }
        if (!chosen && rfqDescLower) {
          const byDescOnly = invoiceCombinedRows.filter((inv) => invDescMatch(inv));
          if (byDescOnly.length) chosen = pickBest(byDescOnly, rfqDescLower, qtyRequired);
        }
        if (!chosen && qtyRequired > 0) {
          const byQty = invoiceCombinedRows.filter(
            (inv) => getQtyPo(inv) === qtyRequired || getQtyInv(inv) === qtyRequired
          );
          if (byQty.length) {
            chosen = rfqDescLower
              ? byQty.find((inv) => descOverlap(rfqDesc, String(inv["Description"] ?? ""))) ?? byQty[0]
              : byQty[0];
          }
        }
        if (chosen) {
          qtyPo = getQtyPo(chosen);
          qtyInv = getQtyInv(chosen);
        }
      }
      return {
        ...row,
        "Quantity (PO)": qtyPo,
        "Quantity (invoice)": qtyInv,
      };
    });
  }, [rfqRequirementsRows, invoiceCombinedRows]);

  const rfqRequirementsDisplayCols = useMemo(
    () => [...(rfqRequirementsCols || []), "Quantity (PO)", "Quantity (invoice)"],
    [rfqRequirementsCols]
  );

  const filteredRfqRequirementsRows = useMemo(() => {
    if (!rfqRequirementsEnriched.length) return [];
    const rfq = invoiceFilterRfqId.trim().toLowerCase();
    const desc = invoiceFilterDescription.trim().toLowerCase();
    return rfqRequirementsEnriched.filter((row: Record<string, any>) => {
      const rowRfq = String(row["RFQ ID"] ?? "").toLowerCase();
      const rowDesc = String(row["Description"] ?? "").toLowerCase();
      return (!rfq || rowRfq.includes(rfq)) && (!desc || rowDesc.includes(desc));
    });
  }, [rfqRequirementsEnriched, invoiceFilterRfqId, invoiceFilterDescription]);

  const invoiceUniqueRfqIds = useMemo(() => {
    const fromInvoice = invoiceCombinedRows.map((r: Record<string, any>) => String(r["RFQ ID"] ?? "").trim()).filter(Boolean);
    const fromRfq = rfqRequirementsRows.map((r: Record<string, any>) => String(r["RFQ ID"] ?? "").trim()).filter(Boolean);
    const combined = [...fromInvoice, ...fromRfq].filter((id) => id && id !== "All RFQ IDs");
    const seenLower = new Set<string>();
    return combined.filter((id) => {
      const key = id.toLowerCase();
      if (seenLower.has(key)) return false;
      seenLower.add(key);
      return true;
    }).sort();
  }, [invoiceCombinedRows, rfqRequirementsRows]);
  const invoiceUniqueDescriptions = useMemo(() => {
    const fromInvoice = invoiceCombinedRows.map((r: Record<string, any>) => String(r["Description"] ?? "").trim()).filter(Boolean);
    const fromRfq = rfqRequirementsRows.map((r: Record<string, any>) => String(r["Description"] ?? "").trim()).filter(Boolean);
    const combined = [...fromInvoice, ...fromRfq].filter((d) => d && d !== "All Descriptions");
    const seenLower = new Set<string>();
    return combined.filter((d) => {
      const key = d.toLowerCase();
      if (seenLower.has(key)) return false;
      seenLower.add(key);
      return true;
    }).sort();
  }, [invoiceCombinedRows, rfqRequirementsRows]);

  /* ---------- Button Actions ---------- */

    const sendrfs = async (): Promise<void> => {
    setLoadingAction("sendrfs");
    setShowPoApprovals(false);
    setShowInvoiceTables(false);
    try {
      const res = await fetch(`${BACKEND_BASE}/api/sendrfq`, {
        method: "POST",
      });
      if (!res.ok) {
        alert("Failed to send RFQ mail");
      } else {
        setPopupMessage("RFQ's sent to vendors successfully!");
      }
    } finally {
      setLoadingAction(null);
    }
  };


  const connectMailbox = async (): Promise<void> => {
    setLoadingAction("connectMailbox");
    setShowPoApprovals(false);
    setShowInvoiceTables(false);
    try {
      const res = await fetch(`${BACKEND_BASE}/api/connectmailbox`, {
        method: "POST",
      });
      if (!res.ok) {
        alert("Failed to connect mailbox");
      } else {
        setPopupMessage("Mailbox connected successfully!");
      }
    } finally {
      setLoadingAction(null);
    }
  };

  const parseQuotations = async (): Promise<void> => {
    setLoadingAction("parseQuotations");
    setShowPoApprovals(false);
    setShowInvoiceTables(false);
    try {
      const res = await fetch(`${BACKEND_BASE}/api/parse_quotations`, {
        method: "POST",
      });
      if (!res.ok) {
        alert("Failed to parse quotations");
      } else {
        setPopupMessage("Quotations parsed successfully!");
      }
    } finally {
      setLoadingAction(null);
    }
  };

  const vendorSelection = async (): Promise<void> => {
    setLoadingAction("vendorSelection");
    setShowPoApprovals(false);
    setShowInvoiceTables(false);
    try {
      const res = await fetch(`${BACKEND_BASE}/api/vendor_selection`, {
        method: "POST",
      });
      if (!res.ok) {
        alert("Failed vendor selection");
      } else {
        setPopupMessage("Vendor selection completed successfully!");
      }
    } finally {
      setLoadingAction(null);
    }
  };

  const generatePO = async (): Promise<void> => {
    setLoadingAction("generatePO");
    setShowPoApprovals(false);
    setShowInvoiceTables(false);
    try {
      const res = await fetch(`${BACKEND_BASE}/api/generate_pos`, {
        method: "POST",
      });
      if (!res.ok) {
        alert("Failed to generate PO");
      } else {
        setPopupMessage("PO generated successfully!");
      }
    } finally {
      setLoadingAction(null);
    }
  };

  const invoiceMatching = async (): Promise<void> => {
    setLoadingAction("invoiceMatching");
    setShowPoApprovals(false); // Close PO Approvals when opening Invoice Matching
    try {
      const res = await fetch(`${BACKEND_BASE}/api/invoice_matching`, {
        method: "POST",
      });
      if (!res.ok) {
        alert("Failed invoice matching");
        return;
      }
      setPopupMessage("Invoice matching completed successfully!");
      setLoadingInvoiceTables(true);
      setShowInvoiceTables(true);
      setInvoiceTableError(null);
      try {
        const [combinedRes, rfqRes] = await Promise.all([
          fetch(`${BACKEND_BASE}/api/invoice_matching/combined_table`),
          fetch(`${BACKEND_BASE}/api/invoice_matching/rfq_requirements_table`),
        ]);
        const combinedData = combinedRes.ok ? await combinedRes.json() : { rows: [], columns: [] };
        const rfqData = rfqRes.ok ? await rfqRes.json() : { rows: [], columns: [] };
        setInvoiceCombinedRows(combinedData.rows || []);
        setInvoiceCombinedCols(combinedData.columns || []);
        setRfqRequirementsRows(rfqData.rows || []);
        setRfqRequirementsCols(rfqData.columns || []);
        if (!combinedRes.ok) {
          setInvoiceTableError("Failed to load results. Check that the backend is running and that PO/Invoice logs exist (e.g. app/log_folder/po_log.xlsx, Invoice_log.xlsx).");
        } else if (!(combinedData.rows || []).length) {
          setInvoiceTableError("No data in logs. Run the steps that create PO and Invoice logs (e.g. Generate PO, then process invoices), then run Invoice Matching again.");
        } else {
          setInvoiceTableError(null);
        }
      } catch (e) {
        console.error("Error loading invoice combined table:", e);
        setInvoiceTableError("Could not load results. Check network and backend.");
      } finally {
        setLoadingInvoiceTables(false);
      }
    } finally {
      setLoadingAction(null);
    }
  };

  const loadPoApprovals = async (): Promise<void> => {
    setShowInvoiceTables(false); // Close Invoice Matching when opening PO Approvals
    setLoadingPoApprovals(true);
    try {
      // Load both pending and approved POs
      const [pendingRes, approvedRes] = await Promise.all([
        fetch(`${BACKEND_BASE}/api/po_approvals?status=pending`),
        fetch(`${BACKEND_BASE}/api/po_approvals?status=approved`)
      ]);
      
      if (!pendingRes.ok) throw new Error("Failed to load pending PO approvals");
      if (!approvedRes.ok) throw new Error("Failed to load approved PO approvals");
      
      const pendingData = await pendingRes.json();
      const approvedData = await approvedRes.json();
      
      setPoApprovals(pendingData.rows || []);
      setApprovedPos(approvedData.rows || []);
      setPoApprovalCols(pendingData.columns || approvedData.columns || []);
      setShowPoApprovals(true);
    } catch (err) {
      console.error("Error loading PO approvals:", err);
      alert("Failed to load PO approvals");
    } finally {
      setLoadingPoApprovals(false);
    }
  };

  const approvePos = async (approveAll: boolean = false): Promise<void> => {
    setLoadingAction("approvePos");
    try {
      const res = await fetch(`${BACKEND_BASE}/api/po_approvals/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approve_all: approveAll,
          row_ids: approveAll ? [] : Array.from(selectedRowIds),
        }),
      });
      if (!res.ok) {
        alert("Failed to approve POs");
        return;
      }
      
      const data = await res.json();
      setPopupMessage(data.message || "POs approved successfully!");
      setSelectedRowIds(new Set());
      
      // Reload both pending and approved lists
      await loadPoApprovals();
      
      // If approve all was clicked, trigger generate PO function
      if (approveAll) {
        await generatePO();
      }
    } catch (err) {
      console.error("Error approving POs:", err);
      alert("Failed to approve POs");
    } finally {
      setLoadingAction(null);
    }
  };

  /* ---------- Fetch: Email Attachments ---------- */

  useEffect(() => {
    setLoadingRows(true);
    setErrorRows(null);

    fetch(`${BACKEND_BASE}/api/email_attachments`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load email_attachments");
        return res.json();
      })
      .then((data: AttachmentRow[]) => {
        setRows(data || []);
        setLoadingRows(false);
      })
      .catch((err: Error) => {
        setErrorRows(err.message);
        setLoadingRows(false);
      });
  }, []);

  /* ---------- Fetch: Attachments Over Time ---------- */

  useEffect(() => {
    setLoadingTime(true);
    setErrorTime(null);

    fetch(
      `${BACKEND_BASE}/api/metrics/attachments_over_time?period=${encodeURIComponent(
        period
      )}`
    )
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load attachments_over_time");
        return res.json();
      })
      .then((data: TimeSeriesPoint[]) => {
        const sorted = (data || []).slice().sort((a, b) =>
          a.date > b.date ? 1 : -1
        );
        setTimeData(sorted);
        setLoadingTime(false);
      })
      .catch((err: Error) => {
        setErrorTime(err.message);
        setLoadingTime(false);
      });
  }, [period]);

  /* ---------- Fetch: Quotations ---------- */

  useEffect(() => {
    setLoadingQuot(true);
    setErrorQuot(null);

    fetch(`${BACKEND_BASE}/api/quotations`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load quotations");
        return res.json();
      })
      .then((data: QuotationsResponse) => {
        setQuotRows(data.rows || []);
        setQuotCols(data.columns || []);
        setLoadingQuot(false);
      })
      .catch((err: Error) => {
        setErrorQuot(err.message);
        setLoadingQuot(false);
      });
  }, []);

  /* ---------- Fetch: Top Winners ---------- */

  useEffect(() => {
    setLoadingWinners(true);
    setErrorWinners(null);

    fetch(`${BACKEND_BASE}/api/metrics/top_winners`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load top_winners");
        return res.json();
      })
      .then((data: { top_summary: WinnerSummary[] }) => {
        setWinnersSummary(data.top_summary || []);
        setLoadingWinners(false);
      })
      .catch((err: Error) => {
        setErrorWinners(err.message);
        setLoadingWinners(false);
      });
  }, []);

  /* ---------- Helpers ---------- */

  const pickSenderFromRow = (r: AttachmentRow): string => {
    const candidates = [
      "sender",
      "from",
      "sender_canonical",
      "sender_email",
      "email",
      "from_address",
      "senderName",
      "sender_name",
    ];

    for (const k of candidates) {
      if (r[k]) return String(r[k]).trim();
    }

    for (const key of Object.keys(r)) {
      const match = String(r[key] || "").match(
        /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/
      );
      if (match) return match[1];
    }

    return "Unknown";
  };

  const prettySender = (s?: string | null): string => {
    if (!s) return "Unknown";
    const raw = String(s).trim().replace(/-+$/, "").trim();
    const m = raw.match(
      /^\s*(.+?)\s*<\s*([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\s*>$/
    );
    return (m ? m[1].trim() : raw) || "Unknown";
  };

  const senderCounts = Object.entries(
    rows.reduce<Record<string, number>>((acc, r) => {
      const key = prettySender(pickSenderFromRow(r));
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {})
  )
    .map(([sender, count]) => ({ sender: sender.trim().replace(/-+$/, "").trim() || "Unknown", count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  /* ---------- Actions ---------- */



  /* ---------- Render ---------- */

// -----------------------------
  // UI Rendering
  // -----------------------------
  return (
    <div className="p-6 bg-gray-50 min-h-screen">
    {popupMessage && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          onClick={() => setPopupMessage(null)}
        >
          <div
            className="bg-white rounded-[2.5rem] shadow-2xl p-8 min-w-[320px] max-w-md mx-4 transform transition-all"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-center mb-4">
              <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center">
                <svg className="w-6 h-6 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
            </div>
            <p className="text-gray-800 text-center mb-6 text-lg font-medium">{popupMessage}</p>
            <button 
              className="w-full bg-brand-500 hover:bg-brand-600 text-white font-medium py-2.5 px-4 rounded-[1.5rem] transition-colors duration-200"
              onClick={() => setPopupMessage(null)}
            >
              OK
            </button>
          </div>
        </div>
      )}

      <div className="mb-8">
        <h2 className="text-3xl font-bold text-gray-900 mb-2">Procurement Operations</h2>
        <p className="text-gray-600">
          Manage your procurement workflow with automated operations
        </p>
      </div>

      {/* Action Buttons */}
      <div className="bg-white rounded-[2rem] shadow-card p-6 mb-6">
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Quick Actions</h3>
        <div className="flex flex-wrap gap-3">
          <button 
            onClick={sendrfs} 
            disabled={loadingAction !== null}
            className="px-6 py-3 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-white font-medium rounded-[1.25rem] transition-all duration-200 shadow-sm hover:shadow-md transform hover:-translate-y-0.5 disabled:transform-none flex items-center gap-2"
          >
            {loadingAction === "sendrfs" && (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
            )}
            Send RFQ's to vendors
          </button>

          <button 
            onClick={connectMailbox} 
            disabled={loadingAction !== null}
            className="px-6 py-3 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-white font-medium rounded-[1.25rem] transition-all duration-200 shadow-sm hover:shadow-md transform hover:-translate-y-0.5 disabled:transform-none flex items-center gap-2"
          >
            {loadingAction === "connectMailbox" && (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
            )}
            Connect Mailbox
          </button>

          <button 
            onClick={parseQuotations} 
            disabled={loadingAction !== null}
            className="px-6 py-3 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-white font-medium rounded-[1.25rem] transition-all duration-200 shadow-sm hover:shadow-md transform hover:-translate-y-0.5 disabled:transform-none flex items-center gap-2"
          >
            {loadingAction === "parseQuotations" && (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
            )}
            Parse Quotations
          </button>

          <button 
            onClick={vendorSelection} 
            disabled={loadingAction !== null}
            className="px-6 py-3 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-white font-medium rounded-[1.25rem] transition-all duration-200 shadow-sm hover:shadow-md transform hover:-translate-y-0.5 disabled:transform-none flex items-center gap-2"
          >
            {loadingAction === "vendorSelection" && (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
            )}
            Vendor Selection
          </button>

          <button 
            onClick={generatePO} 
            disabled={loadingAction !== null}
            className="px-6 py-3 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-white font-medium rounded-[1.25rem] transition-all duration-200 shadow-sm hover:shadow-md transform hover:-translate-y-0.5 disabled:transform-none flex items-center gap-2"
          >
            {loadingAction === "generatePO" && (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
            )}
            Generate PO
          </button>

          <button 
            onClick={loadPoApprovals} 
            disabled={loadingAction !== null || loadingPoApprovals}
            className="px-6 py-3 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-white font-medium rounded-[1.25rem] transition-all duration-200 shadow-sm hover:shadow-md transform hover:-translate-y-0.5 disabled:transform-none flex items-center gap-2"
          >
            {loadingPoApprovals && (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
            )}
            Approve PO
          </button>

          <button 
            onClick={invoiceMatching} 
            disabled={loadingAction !== null}
            className="px-6 py-3 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-white font-medium rounded-[1.25rem] transition-all duration-200 shadow-sm hover:shadow-md transform hover:-translate-y-0.5 disabled:transform-none flex items-center gap-2"
          >
            {loadingAction === "invoiceMatching" && (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
            )}
            Invoice Matching
          </button>
        </div>
      </div>

      {/* PO Approvals Section */}
      {showPoApprovals && (
        <div className="bg-white rounded-[2rem] shadow-card p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-lg font-semibold text-gray-800 mb-1">PO Approvals</h3>
              <p className="text-sm text-gray-600">
                {poApprovalTab === "pending" 
                  ? "Review and approve pending Purchase Orders"
                  : "View previously approved Purchase Orders"}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {poApprovalTab === "pending" && filteredPoApprovals.length > 0 && (
                <>
                  <button
                    onClick={() => approvePos(false)}
                    disabled={loadingAction !== null || selectedRowIds.size === 0}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-medium rounded-xl transition-all duration-200 disabled:opacity-50"
                  >
                    Approve Selected ({selectedRowIds.size})
                  </button>
                  <button
                    onClick={() => approvePos(true)}
                    disabled={loadingAction !== null}
                    className="px-4 py-2 bg-green-600 hover:bg-green-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-medium rounded-xl transition-all duration-200 disabled:opacity-50"
                  >
                    Approve All ({filteredPoApprovals.length})
                  </button>
                </>
              )}
              <button
                onClick={() => setShowPoApprovals(false)}
                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium rounded-xl transition-all duration-200"
              >
                Close
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex gap-2 mb-4 border-b border-gray-200">
            <button
              onClick={() => setPoApprovalTab("pending")}
              className={`px-4 py-2 font-medium text-sm transition-colors border-b-2 ${
                poApprovalTab === "pending"
                  ? "border-blue-600 text-blue-600"
                  : "border-transparent text-gray-500 hover:text-gray-700"
              }`}
            >
              Pending ({poApprovals.length})
            </button>
            <button
              onClick={() => setPoApprovalTab("approved")}
              className={`px-4 py-2 font-medium text-sm transition-colors border-b-2 ${
                poApprovalTab === "approved"
                  ? "border-blue-600 text-blue-600"
                  : "border-transparent text-gray-500 hover:text-gray-700"
              }`}
            >
              Approved ({approvedPos.length})
            </button>
          </div>

          {/* Filters */}
          {currentPoList.length > 0 && (
            <div className="mb-4 p-4 bg-gray-50 rounded-xl border border-gray-200">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="relative" ref={rfqDropdownRef}>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Filter by RFQ ID</label>
                  <div className="relative">
                    <input
                      type="text"
                      value={poFilterRfqId}
                      onChange={(e) => {
                        setPoFilterRfqId(e.target.value);
                        setRfqSearchTerm(e.target.value);
                        setShowRfqDropdown(true);
                        // Clear Description and Vendor filters if they don't match the selected RFQ
                        if (e.target.value) {
                          const rfqPoList = currentPoList.filter((po: Record<string, any>) => 
                            po["RFQ ID"] && String(po["RFQ ID"]).trim().toLowerCase().includes(e.target.value.trim().toLowerCase())
                          );
                          const descriptionsForRfq = rfqPoList.map((po: Record<string, any>) => String(po["Description"] ?? "").toLowerCase());
                          const vendorsForRfq = rfqPoList.map((po: Record<string, any>) => String(po["Vendor Name"]).trim().toLowerCase());
                          if (poFilterDescription && !descriptionsForRfq.some((d: string) => d && d.includes(poFilterDescription.trim().toLowerCase()))) {
                            setPoFilterDescription("");
                          }
                          if (poFilterVendor && !vendorsForRfq.includes(poFilterVendor.trim().toLowerCase())) {
                            setPoFilterVendor("");
                          }
                        }
                        setSelectedRowIds(new Set());
                      }}
                      onFocus={() => setShowRfqDropdown(true)}
                      onClick={() => setShowRfqDropdown(true)}
                      placeholder="Search or select RFQ ID..."
                      className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-all text-sm"
                    />
                    <svg 
                      className="absolute right-3 top-2.5 w-4 h-4 text-gray-400 cursor-pointer" 
                      fill="none" 
                      stroke="currentColor" 
                      viewBox="0 0 24 24"
                      onClick={() => setShowRfqDropdown(!showRfqDropdown)}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                  {showRfqDropdown && uniqueRfqIds.length > 0 && (
                    <div 
                      className="dropdown-container absolute w-full mt-1 max-h-60 overflow-y-auto border border-gray-200 rounded-xl bg-white shadow-xl z-50"
                    >
                      <div className="p-2 border-b border-gray-200">
                        <input
                          type="text"
                          placeholder="Search RFQ ID..."
                          value={rfqSearchTerm}
                          onChange={(e) => {
                            setRfqSearchTerm(e.target.value);
                            setPoFilterRfqId(e.target.value);
                          }}
                          onFocus={() => setShowRfqDropdown(true)}
                          className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-1 focus:ring-brand-500 focus:border-brand-500 outline-none"
                          autoFocus
                        />
                      </div>
                      <div className="max-h-48 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => {
                            setPoFilterRfqId("");
                            setRfqSearchTerm("");
                            setSelectedRowIds(new Set());
                            setShowRfqDropdown(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-sm transition-colors ${
                            !poFilterRfqId ? "bg-blue-50 text-blue-700 font-medium" : "hover:bg-gray-50"
                          }`}
                        >
                          All RFQ IDs
                        </button>
                        {uniqueRfqIds
                          .filter((rfqId: string) => !rfqSearchTerm || String(rfqId).toLowerCase().includes(rfqSearchTerm.toLowerCase()))
                          .map((rfqId: string) => (
                            <button
                              key={rfqId}
                              type="button"
                              onClick={() => {
                                const newRfqId = String(rfqId);
                                setPoFilterRfqId(newRfqId);
                                setRfqSearchTerm("");
                                setShowRfqDropdown(false);
                                
                                // Clear Description and Vendor if they don't match the selected RFQ
                                if (newRfqId) {
                                  const rfqPoList = currentPoList.filter((po: Record<string, any>) => 
                                    po["RFQ ID"] && String(po["RFQ ID"]).trim().toLowerCase() === newRfqId.trim().toLowerCase()
                                  );
                                  const descriptionsForRfq = rfqPoList.map((po: Record<string, any>) => String(po["Description"] ?? "").toLowerCase());
                                  const vendorsForRfq = rfqPoList.map((po: Record<string, any>) => String(po["Vendor Name"]).trim().toLowerCase());
                                  if (poFilterDescription && !descriptionsForRfq.some((d: string) => d && d.includes(poFilterDescription.trim().toLowerCase()))) {
                                    setPoFilterDescription("");
                                  }
                                  if (poFilterVendor && !vendorsForRfq.includes(poFilterVendor.trim().toLowerCase())) {
                                    setPoFilterVendor("");
                                  }
                                }
                                
                                setSelectedRowIds(new Set());
                              }}
                              className={`w-full px-3 py-2 text-left text-sm transition-colors border-b border-gray-100 last:border-b-0 ${
                                poFilterRfqId === String(rfqId) ? "bg-blue-50 text-blue-700 font-medium" : "hover:bg-gray-50"
                              }`}
                            >
                              {rfqId}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
                <div className="relative" ref={descriptionDropdownRef}>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Filter by Description</label>
                  <div className="relative">
                    <input
                      type="text"
                      value={poFilterDescription}
                      onChange={(e) => {
                        setPoFilterDescription(e.target.value);
                        setDescriptionSearchTerm(e.target.value);
                        setShowDescriptionDropdown(true);
                        setSelectedRowIds(new Set());
                      }}
                      onFocus={() => setShowDescriptionDropdown(true)}
                      onClick={() => setShowDescriptionDropdown(true)}
                      placeholder="Search or select Description..."
                      className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-all text-sm"
                    />
                    <svg 
                      className="absolute right-3 top-2.5 w-4 h-4 text-gray-400 cursor-pointer" 
                      fill="none" 
                      stroke="currentColor" 
                      viewBox="0 0 24 24"
                      onClick={() => setShowDescriptionDropdown(!showDescriptionDropdown)}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                  {showDescriptionDropdown && uniqueDescriptions.length > 0 && (
                    <div 
                      className="dropdown-container absolute w-full mt-1 max-h-60 overflow-y-auto border border-gray-200 rounded-xl bg-white shadow-xl z-50"
                    >
                      <div className="p-2 border-b border-gray-200">
                        <input
                          type="text"
                          placeholder="Search Description..."
                          value={descriptionSearchTerm}
                          onChange={(e) => {
                            setDescriptionSearchTerm(e.target.value);
                            setPoFilterDescription(e.target.value);
                          }}
                          onFocus={() => setShowDescriptionDropdown(true)}
                          className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-1 focus:ring-brand-500 focus:border-brand-500 outline-none"
                          autoFocus
                        />
                      </div>
                      <div className="max-h-48 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => {
                            setPoFilterDescription("");
                            setDescriptionSearchTerm("");
                            setSelectedRowIds(new Set());
                            setShowDescriptionDropdown(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-sm transition-colors ${
                            !poFilterDescription ? "bg-blue-50 text-blue-700 font-medium" : "hover:bg-gray-50"
                          }`}
                        >
                          All Descriptions
                        </button>
                        {uniqueDescriptions
                          .filter((desc: string) => !descriptionSearchTerm || String(desc).toLowerCase().includes(descriptionSearchTerm.toLowerCase()))
                          .map((desc: string) => (
                            <button
                              key={desc}
                              type="button"
                              onClick={() => {
                                const newDesc = String(desc);
                                setPoFilterDescription(newDesc);
                                setDescriptionSearchTerm("");
                                setShowDescriptionDropdown(false);
                                
                                // Clear vendor if it doesn't match the selected Description
                                if (newDesc && poFilterVendor) {
                                  const vendorsForDesc = currentPoList
                                    .filter((po: Record<string, any>) => 
                                      po["Description"] && String(po["Description"]).trim().toLowerCase().includes(newDesc.trim().toLowerCase())
                                    )
                                    .map((po: Record<string, any>) => String(po["Vendor Name"]).trim().toLowerCase());
                                  if (!vendorsForDesc.includes(poFilterVendor.trim().toLowerCase())) {
                                    setPoFilterVendor("");
                                  }
                                }
                                
                                setSelectedRowIds(new Set());
                              }}
                              className={`w-full px-3 py-2 text-left text-sm transition-colors border-b border-gray-100 last:border-b-0 truncate ${
                                poFilterDescription === String(desc) ? "bg-blue-50 text-blue-700 font-medium" : "hover:bg-gray-50"
                              }`}
                            >
                              {desc}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
                <div className="relative" ref={vendorDropdownRef}>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Filter by Vendor Name</label>
                  <div className="relative">
                    <input
                      type="text"
                      value={poFilterVendor}
                      onChange={(e) => {
                        setPoFilterVendor(e.target.value);
                        setVendorSearchTerm(e.target.value);
                        setShowVendorDropdown(true);
                        // Clear RFQ and Description filters if they don't match the selected vendor
                        if (e.target.value) {
                          const vendorPoList = currentPoList.filter((po: Record<string, any>) => 
                            po["Vendor Name"] && String(po["Vendor Name"]).trim().toLowerCase().includes(e.target.value.trim().toLowerCase())
                          );
                          const rfqsForVendor = vendorPoList.map((po: Record<string, any>) => String(po["RFQ ID"]).trim().toLowerCase());
                          const descriptionsForVendor = vendorPoList.map((po: Record<string, any>) => String(po["Description"] ?? "").toLowerCase());
                          if (poFilterRfqId && !rfqsForVendor.includes(poFilterRfqId.trim().toLowerCase())) {
                            setPoFilterRfqId("");
                          }
                          if (poFilterDescription && !descriptionsForVendor.some((d: string) => d && d.includes(poFilterDescription.trim().toLowerCase()))) {
                            setPoFilterDescription("");
                          }
                        }
                        setSelectedRowIds(new Set());
                      }}
                      onFocus={() => setShowVendorDropdown(true)}
                      onClick={() => setShowVendorDropdown(true)}
                      placeholder="Search or select Vendor..."
                      className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-all text-sm"
                    />
                    <svg 
                      className="absolute right-3 top-2.5 w-4 h-4 text-gray-400 cursor-pointer" 
                      fill="none" 
                      stroke="currentColor" 
                      viewBox="0 0 24 24"
                      onClick={() => setShowVendorDropdown(!showVendorDropdown)}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                  {showVendorDropdown && uniqueVendors.length > 0 && (
                    <div 
                      className="dropdown-container absolute w-full mt-1 max-h-60 overflow-y-auto border border-gray-200 rounded-xl bg-white shadow-xl z-50"
                    >
                      <div className="p-2 border-b border-gray-200">
                        <input
                          type="text"
                          placeholder="Search Vendor..."
                          value={vendorSearchTerm}
                          onChange={(e) => {
                            setVendorSearchTerm(e.target.value);
                            setPoFilterVendor(e.target.value);
                          }}
                          onFocus={() => setShowVendorDropdown(true)}
                          className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-1 focus:ring-brand-500 focus:border-brand-500 outline-none"
                          autoFocus
                        />
                      </div>
                      <div className="max-h-48 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => {
                            setPoFilterVendor("");
                            setVendorSearchTerm("");
                            setSelectedRowIds(new Set());
                            setShowVendorDropdown(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-sm transition-colors ${
                            !poFilterVendor ? "bg-blue-50 text-blue-700 font-medium" : "hover:bg-gray-50"
                          }`}
                        >
                          All Vendors
                        </button>
                        {uniqueVendors
                          .filter((vendor: string) => !vendorSearchTerm || String(vendor).toLowerCase().includes(vendorSearchTerm.toLowerCase()))
                          .map((vendor: string) => (
                            <button
                              key={vendor}
                              type="button"
                              onClick={() => {
                                const newVendor = String(vendor);
                                setPoFilterVendor(newVendor);
                                setVendorSearchTerm("");
                                setShowVendorDropdown(false);
                                
                                // Clear RFQ and Description if they don't match the selected vendor
                                if (newVendor) {
                                  const vendorPoList = currentPoList.filter((po: Record<string, any>) => 
                                    po["Vendor Name"] && String(po["Vendor Name"]).trim().toLowerCase() === newVendor.trim().toLowerCase()
                                  );
                                  const rfqsForVendor = vendorPoList.map((po: Record<string, any>) => String(po["RFQ ID"]).trim().toLowerCase());
                                  const descriptionsForVendor = vendorPoList.map((po: Record<string, any>) => String(po["Description"] ?? "").toLowerCase());
                                  if (poFilterRfqId && !rfqsForVendor.includes(poFilterRfqId.trim().toLowerCase())) {
                                    setPoFilterRfqId("");
                                  }
                                  if (poFilterDescription && !descriptionsForVendor.some((d: string) => d && d.includes(poFilterDescription.trim().toLowerCase()))) {
                                    setPoFilterDescription("");
                                  }
                                }
                                
                                setSelectedRowIds(new Set());
                              }}
                              className={`w-full px-3 py-2 text-left text-sm transition-colors border-b border-gray-100 last:border-b-0 ${
                                poFilterVendor === String(vendor) ? "bg-blue-50 text-blue-700 font-medium" : "hover:bg-gray-50"
                              }`}
                            >
                              {vendor}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              {(poFilterRfqId || poFilterDescription || poFilterVendor) && (
                <div className="mt-3 flex items-center gap-2">
                  <button
                    onClick={() => {
                      setPoFilterRfqId("");
                      setPoFilterDescription("");
                      setPoFilterVendor("");
                      setRfqSearchTerm("");
                      setDescriptionSearchTerm("");
                      setVendorSearchTerm("");
                      setSelectedRowIds(new Set());
                    }}
                    className="px-3 py-1 text-sm text-gray-600 hover:text-gray-800 underline"
                  >
                    Clear Filters
                  </button>
                  <span className="text-sm text-gray-500">
                    Showing {filteredPoApprovals.length} of {currentPoList.length} POs
                  </span>
                </div>
              )}
            </div>
          )}

          {loadingPoApprovals ? (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500"></div>
            </div>
          ) : currentPoList.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              <p>
                {poApprovalTab === "pending" 
                  ? "No pending PO approvals" 
                  : "No approved POs found"}
              </p>
              <p className="text-sm mt-2">
                {poApprovalTab === "pending" 
                  ? "All Purchase Orders have been approved" 
                  : "Approved POs will appear here"}
              </p>
            </div>
          ) : filteredPoApprovals.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              <p>No POs match the selected filters</p>
              <p className="text-sm mt-2">Try adjusting your filter criteria</p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-gray-200 rounded-xl overflow-hidden">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 sticky top-0">
                  <tr>
                    {poApprovalTab === "pending" && (
                      <th className="px-4 py-3 text-left">
                        <input
                          type="checkbox"
                          checked={selectedRowIds.size === paginatedPoApprovals.length && paginatedPoApprovals.length > 0 && 
                                   paginatedPoApprovals.every((po: Record<string, any>) => selectedRowIds.has(String(po["_row_id"] ?? "")))}
                          onChange={(e) => {
                            if (e.target.checked) {
                              const newSet = new Set(selectedRowIds);
                              paginatedPoApprovals.forEach((po: Record<string, any>) => {
                                const rowId = String(po["_row_id"] ?? "");
                                if (rowId) newSet.add(rowId);
                              });
                              setSelectedRowIds(newSet);
                            } else {
                              const newSet = new Set(selectedRowIds);
                              paginatedPoApprovals.forEach((po: Record<string, any>) => {
                                const rowId = String(po["_row_id"] ?? "");
                                newSet.delete(rowId);
                              });
                              setSelectedRowIds(newSet);
                            }
                          }}
                          className="rounded border-gray-300"
                        />
                      </th>
                    )}
                    {poApprovalTab === "approved" && (
                      <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                        Status
                      </th>
                    )}
                    {["PO ID", "RFQ ID", "SKU", "Vendor Name", "Quantity", "Unit Cost", "Total Value", "Description", "Lead Time"].map((col) => (
                      poApprovalCols.includes(col) && (
                        <th key={col} className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                          {col}
                        </th>
                      )
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {paginatedPoApprovals.map((po: Record<string, any>, idx: number) => {
                    const rowId = String(po["_row_id"] ?? "");
                    return (
                      <tr
                        key={rowId || idx}
                        className={`hover:bg-gray-50 transition-colors ${
                          poApprovalTab === "approved" ? "bg-green-50/30" : ""
                        }`}
                      >
                        {poApprovalTab === "pending" && (
                          <td className="px-4 py-3">
                            <input
                              type="checkbox"
                              checked={selectedRowIds.has(rowId)}
                              onChange={(e) => {
                                const newSet = new Set(selectedRowIds);
                                if (e.target.checked) {
                                  newSet.add(rowId);
                                } else {
                                  newSet.delete(rowId);
                                }
                                setSelectedRowIds(newSet);
                              }}
                              className="rounded border-gray-300"
                            />
                          </td>
                        )}
                        {poApprovalTab === "approved" && (
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                              Approved
                            </span>
                          </td>
                        )}
                        {["PO ID", "RFQ ID", "SKU", "Vendor Name", "Quantity", "Unit Cost", "Total Value", "Description", "Lead Time"].map((col) => (
                          poApprovalCols.includes(col) && (
                            <td key={col} className="px-4 py-3 text-gray-700">
                              {po[col] || "-"}
                            </td>
                          )
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Controls */}
          {filteredPoApprovals.length > 0 && poApprovalTotalPages > 1 && (
            <div className="flex items-center justify-end gap-4 mt-4">
              <button
                className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-gray-50 transition-colors"
                disabled={poApprovalPage === 1}
                onClick={() => setPoApprovalPage(p => Math.max(1, p - 1))}
              >
                Prev
              </button>

              <span className="text-sm text-gray-600">
                Page <b>{poApprovalPage}</b> / <b>{poApprovalTotalPages}</b>
              </span>

              <button
                className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-gray-50 transition-colors"
                disabled={poApprovalPage === poApprovalTotalPages}
                onClick={() => setPoApprovalPage(p => Math.min(poApprovalTotalPages, p + 1))}
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}

      {/* Invoice Matching Tables (shown after clicking Invoice Matching) */}
      {showInvoiceTables && (
        <div className="bg-white rounded-[2rem] shadow-card p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-gray-800">Invoice Matching Results</h3>
            <button
              type="button"
              onClick={() => setShowInvoiceTables(false)}
              className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium rounded-xl transition-colors"
            >
              Close
            </button>
          </div>
          {loadingInvoiceTables ? (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500"></div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Filters: RFQ ID and Description (dropdowns) - apply to both tables */}
              {(invoiceCombinedRows.length > 0 || rfqRequirementsRows.length > 0) && (
                <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Filter by RFQ ID</label>
                    <select
                      value={invoiceFilterRfqId}
                      onChange={(e) => setInvoiceFilterRfqId(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none text-sm bg-white"
                    >
                      <option value="">All RFQ IDs</option>
                      {invoiceUniqueRfqIds.map((id) => (
                        <option key={id} value={id}>{id}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Filter by Description</label>
                    <select
                      value={invoiceFilterDescription}
                      onChange={(e) => setInvoiceFilterDescription(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none text-sm bg-white"
                    >
                      <option value="">All Descriptions</option>
                      {invoiceUniqueDescriptions.map((desc) => (
                        <option key={desc} value={desc}>{desc}</option>
                      ))}
                    </select>
                  </div>
                  {(invoiceFilterRfqId || invoiceFilterDescription) && (
                    <div className="md:col-span-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => { setInvoiceFilterRfqId(""); setInvoiceFilterDescription(""); }}
                        className="text-sm text-gray-600 hover:text-gray-800 underline"
                      >
                        Clear filters
                      </button>
                      <span className="text-sm text-gray-500">
                        Invoice: {filteredInvoiceCombinedRows.length} of {invoiceCombinedRows.length} · RFQ: {filteredRfqRequirementsRows.length} of {rfqRequirementsRows.length}
                      </span>
                    </div>
                  )}
                </div>
              )}
              {/* Two tables side by side: Invoice Matching (left) + RFQ Requirements (right) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left: Invoice Matching combined table */}
                <div>
                  <h4 className="text-base font-semibold text-gray-800 mb-3">Invoice Matching</h4>
                  <div className="overflow-x-auto border border-gray-200 rounded-xl max-h-[500px] overflow-y-auto">
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50 sticky top-0">
                        <tr>
                          {invoiceCombinedColsOrdered.map((col) => (
                            <th key={col} className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {filteredInvoiceCombinedRows.length === 0 ? (
                          <tr>
                            <td colSpan={invoiceCombinedColsOrdered.length || 1} className="px-4 py-6 text-center text-gray-500">
                              {invoiceCombinedRows.length === 0 ? (
                                <span className="block">
                                  {invoiceTableError || "No invoice matching data."}
                                </span>
                              ) : (
                                "No rows match the filter"
                              )}
                            </td>
                          </tr>
                        ) : (
                          filteredInvoiceCombinedRows.map((row: Record<string, any>, idx: number) => (
                            <tr key={idx} className="hover:bg-gray-50">
                              {invoiceCombinedColsOrdered.map((col) => (
                                <td key={col} className="px-4 py-3 text-gray-700">
                                  {row[col] ?? "-"}
                                </td>
                              ))}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
                {/* Right: RFQ requirements (Part Name, Qty Required, Quantity (PO), Quantity (invoice)) - same filters */}
                <div>
                  <h4 className="text-base font-semibold text-gray-800 mb-3">RFQ Requirements</h4>
                  <div className="overflow-x-auto border border-gray-200 rounded-xl max-h-[500px] overflow-y-auto">
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50 sticky top-0">
                        <tr>
                          {rfqRequirementsDisplayCols.map((col) => (
                            <th key={col} className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {filteredRfqRequirementsRows.length === 0 ? (
                          <tr>
                            <td colSpan={rfqRequirementsDisplayCols.length || 1} className="px-4 py-6 text-center text-gray-500">
                              {rfqRequirementsRows.length === 0 ? "No RFQ requirements data." : "No rows match the filter"}
                            </td>
                          </tr>
                        ) : (
                          filteredRfqRequirementsRows.map((row: Record<string, any>, idx: number) => (
                            <tr key={idx} className="hover:bg-gray-50">
                              {rfqRequirementsDisplayCols.map((col) => (
                                <td key={col} className="px-4 py-3 text-gray-700">
                                  {row[col] !== "" && row[col] !== undefined && row[col] !== null ? String(row[col]) : "-"}
                                </td>
                              ))}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Aggregation Dropdown */}
      <div className="bg-white rounded-[2rem] shadow-card p-6 mb-6">
        <div className="flex items-center gap-4">
          <label className="text-sm font-medium text-gray-700">Aggregation Period:</label>
          <select
            value={period}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
              setPeriod(e.target.value as "day" | "week" | "month")
            }
            className="px-4 py-2 border border-gray-300 rounded-[1.25rem] focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-all"
          >
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
          </select>
        </div>
      </div>

      {/* Charts - side by side, contained in boxes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        {/* Top Senders */}
        <div className="bg-white rounded-[2rem] shadow-card p-6 min-w-0 overflow-hidden">
          <h3 className="text-lg font-semibold text-gray-800 mb-4">Top Senders</h3>
          {loadingRows ? (
            <div className="flex items-center justify-center h-[300px]">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500"></div>
            </div>
          ) : errorRows ? (
            <div className="text-red-500 text-center py-8">{errorRows}</div>
          ) : (
            <div className="w-full h-[300px] min-h-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={senderCounts}
                  layout="vertical"
                  margin={{ top: 8, right: 16, left: 8, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis type="number" stroke="#6b7280" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="sender"
                    width={200}
                    stroke="#6b7280"
                    tick={{ fontSize: 11 }}
                    interval={0}
                    tickFormatter={(v: string) => (v && v.length > 28 ? `${v.slice(0, 25)}...` : v)}
                  />
                  <ReTooltip 
                    contentStyle={{ 
                      backgroundColor: 'white', 
                      border: '1px solid #e5e7eb', 
                      borderRadius: '12px',
                      boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
                    }}
                    formatter={(value: number) => [value, "Attachments"]}
                    labelFormatter={(label) => (label ? `Sender: ${label}` : "")}
                  />
                  <Bar dataKey="count" fill="#4f86ff" radius={[0, 8, 8, 0]} name="Count" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Top Winners */}
        <div className="bg-white rounded-[2rem] shadow-card p-6 min-w-0 overflow-hidden">
          <h3 className="text-lg font-semibold text-gray-800 mb-4">Top Winners</h3>
          {loadingWinners ? (
            <div className="flex items-center justify-center h-[300px]">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500"></div>
            </div>
          ) : errorWinners ? (
            <div className="text-red-500 text-center py-8">{errorWinners}</div>
          ) : (
            <div className="w-full h-[300px] min-h-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={winnersSummary}
                  layout="vertical"
                  margin={{ top: 8, right: 16, left: 8, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis type="number" stroke="#6b7280" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="vendor"
                    width={200}
                    stroke="#6b7280"
                    tick={{ fontSize: 11 }}
                    interval={0}
                    tickFormatter={(v: string) => (v && v.length > 28 ? `${v.slice(0, 25)}...` : v)}
                  />
                  <ReTooltip 
                    contentStyle={{ 
                      backgroundColor: 'white', 
                      border: '1px solid #e5e7eb', 
                      borderRadius: '12px',
                      boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
                    }}
                    formatter={(value: number) => [value, "Wins"]}
                    labelFormatter={(label) => (label ? `Vendor: ${label}` : "")}
                  />
                  <Bar dataKey="wins" fill="#10b981" radius={[0, 8, 8, 0]} name="Wins" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Line Chart */}
      <div className="bg-white rounded-[2rem] shadow-card p-6 mb-6">
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Attachments Over Time</h3>
        {loadingTime ? (
          <div className="flex items-center justify-center h-[300px]">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500"></div>
          </div>
        ) : errorTime ? (
          <div className="text-red-500 text-center py-8">{errorTime}</div>
        ) : (
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={timeData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="date" stroke="#6b7280" />
              <YAxis stroke="#6b7280" />
              <ReTooltip 
                contentStyle={{ 
                  backgroundColor: 'white', 
                  border: '1px solid #e5e7eb', 
                  borderRadius: '12px',
                  boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
                }} 
              />
              <Line 
                type="monotone" 
                dataKey="count" 
                stroke="#10b981" 
                strokeWidth={2}
                dot={{ fill: '#10b981', r: 4 }}
                activeDot={{ r: 6 }}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Attachments Table */}
      <section className="bg-white rounded-[2rem] shadow-card p-6 mb-6">
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Raw Attachments</h3>
        {loadingRows ? (
          <div className="flex items-center justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500"></div>
          </div>
        ) : errorRows ? (
          <div className="text-red-500 text-center py-8">{errorRows}</div>
        ) : (
          <div className="overflow-x-auto max-h-[400px] border border-gray-200 rounded-[1.5rem] overflow-hidden">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">ID</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">Email ID</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">Sender</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">Filename</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">Timestamp</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {rows.slice(0, 200).map((r, i) => (
                  <tr key={r.id ?? i} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-900">{r.id}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-600">{r.email_id}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-600">{r.sender}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-600">{r.filename}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-600">{r.timestamp || r.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Quotations Table */}
      <section className="bg-white rounded-[2rem] shadow-card p-6 mb-6">
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Quotations</h3>
        {loadingQuot ? (
          <div className="flex items-center justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500"></div>
          </div>
        ) : errorQuot ? (
          <div className="text-red-500 text-center py-8">{errorQuot}</div>
        ) : (
          <div className="overflow-x-auto max-h-[400px] border border-gray-200 rounded-[1.5rem] overflow-hidden">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  {quotCols.slice(0, 20).map((c) => (
                    <th key={c} className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {quotRows.slice(0, 200).map((r, i) => (
                  <tr key={i} className="hover:bg-gray-50 transition-colors">
                    {quotCols.slice(0, 20).map((c) => (
                      <td key={c} className="px-4 py-3 whitespace-nowrap text-sm text-gray-600">
                        {r[c] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default ProcurementOperationTab;
