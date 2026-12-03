import type {
  RestaurantSalesHistoryItem,
  RestaurantSalesHistoryLine,
} from "@/lib/restaurant-pos-api";

export const REPORT_TIME_ZONE = "Asia/Ulaanbaatar";
export type ReportView = "FOOD" | "DAILY" | "RECEIPTS";
export interface FoodReportRow {
  key: string;
  date: string;
  productId: string;
  name: string;
  sku: string;
  unit: string;
  quantity: number;
  orders: number;
  gross: number;
  discount: number;
  revenue: number;
}

export const sumReportMoney = (values: number[]) =>
  values.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100;

const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: REPORT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function reportDate(value: string | Date): string {
  const parts = dateFormatter.formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function reportDayRange(date: string) {
  return {
    from: new Date(`${date}T00:00:00.000+08:00`),
    to: new Date(`${date}T23:59:59.999+08:00`),
  };
}

export function shiftReportDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00+08:00`);
  value.setUTCDate(value.getUTCDate() + days);
  return reportDate(value);
}

const normalize = (value: string) => value.trim().toLocaleLowerCase("mn-MN");
export function matchesFood(
  line: RestaurantSalesHistoryLine,
  query: string,
): boolean {
  const search = normalize(query);
  return (
    !search ||
    [line.productName, line.productSku || ""].some((value) =>
      normalize(value).includes(search),
    )
  );
}

/** Sum stored payable line totals; tax is already included and must not be added again. */
export function buildFoodReport(
  sales: RestaurantSalesHistoryItem[],
  query = "",
  daily = false,
): FoodReportRow[] {
  const rows = new Map<string, FoodReportRow & { saleIds: Set<string> }>();
  for (const sale of sales) {
    if (sale.status === "VOIDED") continue;
    const date = daily ? reportDate(sale.createdAt) : "";
    for (const line of sale.lines) {
      if (!matchesFood(line, query)) continue;
      const unit = line.measureUnit || "pcs";
      const key = JSON.stringify([date, line.productId, unit]);
      const row = rows.get(key) || {
        key,
        date,
        productId: line.productId,
        name: line.productName,
        sku: line.productSku || "",
        unit,
        quantity: 0,
        orders: 0,
        gross: 0,
        discount: 0,
        revenue: 0,
        saleIds: new Set<string>(),
      };
      row.quantity += line.qty;
      const grossCents = Math.round(line.unitPrice * line.qty * 100);
      const revenueCents = Math.round(line.lineTotal * 100);
      row.gross += grossCents;
      // Match the receipt's rounded payable amount, including fractional quantities.
      row.discount += grossCents - revenueCents;
      row.revenue += revenueCents;
      row.saleIds.add(sale.id);
      rows.set(key, row);
    }
  }
  return Array.from(rows.values(), ({ saleIds, ...row }) => ({
    ...row,
    quantity: Math.round(row.quantity * 1_000_000) / 1_000_000,
    orders: saleIds.size,
    gross: row.gross / 100,
    discount: row.discount / 100,
    revenue: row.revenue / 100,
  })).sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      b.revenue - a.revenue ||
      a.name.localeCompare(b.name, "mn-MN"),
  );
}

export const reportUnit = (unit: string) =>
  unit === "pcs" ? "ш" : unit === "kg" ? "кг" : unit;
