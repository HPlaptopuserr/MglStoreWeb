import {
  financeAmountLabels,
  type FinanceAmountKey,
  type FinanceAmounts,
} from "@mgl/types";
export interface OfficeComparison {
  actual: string;
  target: string | null;
  difference: string | null;
  percent: string | null;
}
export interface OfficeFinance {
  organizationId: string;
  year: number;
  date: string;
  version: number;
  annual: {
    income: string;
    expenses: string;
    result: string | null;
    status: "PROFIT" | "LOSS" | "BREAK_EVEN" | "INCOMPLETE" | "NO_DATA";
    missingExpenseMonths: string[];
    uncostedPosLines: number;
    uncostedOnlineOrders?: number;
    expenseCategories: { label: string; amount: string }[];
    comparison: OfficeComparison;
  };
  day: {
    income: string;
    salesCount: number;
    note: string;
    comparison: OfficeComparison;
  };
  months: {
    month: string;
    income: string;
    expenses: string;
    result: string | null;
  }[];
  selectedMonth: {
    month: string;
    version: number;
    amounts: FinanceAmounts;
    payroll: string;
  };
}
export const expenseGroups: {
  title: string;
  keys: FinanceAmountKey[];
  payroll?: boolean;
}[] = [
  {
    title: "Цалин, НДШ",
    keys: ["employerInsurance", "bonuses"],
    payroll: true,
  },
  { title: "Түрээс, ашиглалт", keys: ["rent", "utilities", "cleaning"] },
  { title: "Хоол, хангамж", keys: ["food", "supplies"] },
  {
    title: "Бусад зардал",
    keys: ["transport", "marketing", "taxes", "otherExpense"],
  },
];
export function expenseGroupLines(
  report: OfficeFinance,
  group: (typeof expenseGroups)[number],
) {
  const labels: string[] = group.keys.map((key) => financeAmountLabels[key]);
  if (group.payroll) labels.unshift("Ажилчдын цалин");
  return report.annual.expenseCategories.filter((line) =>
    labels.includes(line.label),
  );
}
export function validMoney(value: string, optional = false): boolean {
  return (
    (optional && value.trim() === "") ||
    /^\d{1,15}(\.\d{1,2})?$/.test(value.trim())
  );
}

export function sumAmounts(amounts: string[]): string {
  const total = amounts.reduce((sum, amount) => {
    const negative = amount.startsWith("-");
    const [whole, fraction = ""] = amount.replace(/^-/, "").split(".");
    const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
    return sum + (negative ? -cents : cents);
  }, BigInt(0));
  const absolute = total < BigInt(0) ? -total : total;
  return `${total < BigInt(0) ? "-" : ""}${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, "0")}`;
}

export const payrollSourceNote =
  "Сарын ажилчдын цалинг MGL Business аппын «Сарын санхүү, ажилтны цалин» хэсэгт бүртгэнэ. Вэбээс цалингийн дүнг өөрчлөхгүй.";
