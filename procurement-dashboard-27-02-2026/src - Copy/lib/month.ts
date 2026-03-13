// src/lib/months.ts
export const monthNice = (ym: string) =>
  !ym ? "—" : new Date(Number(ym.slice(0,4)), Number(ym.slice(5,7))-1, 1)
      .toLocaleString("en-US", { month: "short", year: "2-digit" });

export const latestMonths = (all: string[], n = 4) =>
  [...new Set(all)].sort().slice(-n);

