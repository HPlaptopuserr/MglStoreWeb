export const financeAmountLabels = {
  otherIncome: "Бусад орлого",
  additionalCost: "Нэмэлт борлуулалтын өртөг",
  rent: "Түрээс",
  food: "Хоол, хүнс",
  employerInsurance: "Ажил олгогчийн НДШ",
  bonuses: "Урамшуулал",
  supplies: "Хангамж",
  cleaning: "Цэвэрлэгээ",
  utilities: "Ашиглалтын зардал",
  transport: "Тээвэр, хүргэлт",
  marketing: "Маркетинг",
  taxes: "Татвар, шимтгэл",
  otherExpense: "Бусад зардал",
} as const;

export type FinanceAmountKey = keyof typeof financeAmountLabels;
export const financeAmountKeys = Object.keys(
  financeAmountLabels,
) as FinanceAmountKey[];
export type FinanceAmounts = Record<FinanceAmountKey, string>;

/** New amount fields remain optional for older clients when submitting edits. */
export const optionalFinanceAmountKeys = [
  "food",
  "employerInsurance",
  "bonuses",
  "supplies",
  "cleaning",
] as const satisfies readonly FinanceAmountKey[];

export function emptyFinanceAmounts(): FinanceAmounts {
  return {
    otherIncome: "0",
    additionalCost: "0",
    rent: "0",
    food: "0",
    employerInsurance: "0",
    bonuses: "0",
    supplies: "0",
    cleaning: "0",
    utilities: "0",
    transport: "0",
    marketing: "0",
    taxes: "0",
    otherExpense: "0",
  };
}

export type FinanceEmployee = { memberId: string; name: string };
export type MonthlySalary = FinanceEmployee & { amount: string };
export type FinanceInputs = {
  amounts: FinanceAmounts;
  salaries: MonthlySalary[];
};
export type FinanceLine = { label: string; amount: string };

export type OrganizationFinanceReport = {
  organizationId: string;
  month: string;
  salesCount: number;
  uncostedPosLines: number;
  onlineOrderCount: number;
  income: string;
  expenses: string;
  payroll: string;
  result: string | null;
  incomeSources: FinanceLine[];
  expenseCategories: FinanceLine[];
  salaries: MonthlySalary[];
};

export type FinanceEditorData = {
  version: number;
  inputs: FinanceInputs;
  employees: FinanceEmployee[];
  report: OrganizationFinanceReport;
};
