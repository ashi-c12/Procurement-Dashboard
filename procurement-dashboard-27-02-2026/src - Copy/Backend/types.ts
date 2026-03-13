// Reusable month key, e.g. "2024-06"
export type MonthKey = `${number}${number}${number}${number}-${number}${number}`;

/** Row when showing exact OEM × KIT × Item Code */
type ForecastRowFixed = {
  'KIT ITEM': string;
  OEM: string;
  'Item Code': string;
  SKU: string;
};

// Month columns are optional and numeric
type ForecastRowMonths = Partial<Record<MonthKey, number>>;

export type ForecastRow = ForecastRowFixed & ForecastRowMonths;

/** Row when aggregating across vendors (overall by Item Code) */
export type OverallItemCodeRow = {
  'Item Code': string;
} & Partial<Record<MonthKey, number>>;
