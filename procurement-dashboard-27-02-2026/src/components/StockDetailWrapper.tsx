"use client";

import { useEffect, useState } from "react";
import StockDetailTab from "./StockDetailTab";

type Row = {
  month: string;
  itemCode: string;
  itemDesc: string;
  productType: string;
  vendor: string;
  vehicle: string;
  procurement: number;
  stock: number;
  currentStock?: number | null;
};

type Props = {
  selectedMonths: string[];
  filters: {
    itemCode: string[];
    productType: string[];
    vehicle: string[];
  };
};

export default function StockDetailWrapper({
  selectedMonths,
  filters,
}: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [version, setVersion] = useState(0);

  // fetch ONLY stock rows from backend
  useEffect(() => {
    fetch("/api/stock")
      .then((r) => r.json())
      .then((j) => setRows(j.rows ?? []))
      .catch((err) => {
        console.error("stock fetch failed", err);
        setRows([]);
      });
  }, [version]);

  // called when stock file is uploaded
  function handleUploaded() {
    setVersion((v) => v + 1);
  }

  return (
    <StockDetailTab
      data={rows}
      selectedMonths={selectedMonths}
      filters={filters}
      onStockFileUploaded={handleUploaded}
    />
  );
}
