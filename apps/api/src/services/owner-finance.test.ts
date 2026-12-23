import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyFinanceAmounts,
  optionalFinanceAmountKeys,
  type OrganizationFinanceReport,
} from "@mgl/types";
import { parseFinanceUpdate } from "./organization-finance";
import {
  ownerFinanceDayRange,
  ownerFinanceYear,
  ownerFinanceDate,
  parseOwnerPlan,
  compareFinanceTarget,
  summarizeOwnerYear,
} from "./owner-finance";
const month = (
  value: Partial<OrganizationFinanceReport> = {},
): OrganizationFinanceReport => ({
  organizationId: "org",
  month: "2026-12",
  income: "1000.00",
  expenses: "600.00",
  payroll: "0.00",
  result: "400.00",
  salesCount: 1,
  onlineOrderCount: 0,
  uncostedPosLines: 0,
  incomeSources: [],
  expenseCategories: [
    { label: "Түрээс", amount: "500.00" },
    { label: "Хоол, хүнс", amount: "100.00" },
  ],
  salaries: [],
  ...value,
});
test("owner periods and plans reject invalid dates, money and stale versions", () => {
  assert.equal(ownerFinanceYear("2026"), 2026);
  assert.equal(ownerFinanceDate("2024-02-29", 2024), "2024-02-29");
  for (const date of ["2026-02-29", "2026-12-32", "2025-12-23", "2026-1-01"])
    assert.throws(() => ownerFinanceDate(date, 2026));
  for (const year of ["1999", "2100", 2026, "2026-01"])
    assert.throws(() => ownerFinanceYear(year));
  for (const amount of ["-1", "1.001", 1, "NaN", "", undefined])
    assert.throws(() =>
      parseOwnerPlan({ version: 0, annualTarget: amount }, 2026),
    );
  assert.deepEqual(
    parseOwnerPlan(
      {
        version: 0,
        annualTarget: "100",
        dailyTarget: { date: "2026-12-23", amount: null },
      },
      2026,
    ),
    {
      version: 0,
      annualTarget: "100.00",
      dailyTarget: { date: "2026-12-23", amount: null },
    },
  );
  assert.throws(() =>
    parseOwnerPlan({ version: -1, annualTarget: "100" }, 2026),
  );
  assert.throws(() => parseOwnerPlan({ version: 0 }, 2026));
});
test("targets stay explicit, allow overachievement and never divide by zero", () => {
  assert.deepEqual(compareFinanceTarget("125", "100.00"), {
    actual: "125.00",
    target: "100.00",
    difference: "25.00",
    percent: "125.00",
  });
  assert.equal(compareFinanceTarget("125", "0.00").percent, null);
  assert.equal(compareFinanceTarget("125", null).difference, null);
});
test("year totals reconcile rent and food and distinguish profit, loss and break-even", () => {
  const result = summarizeOwnerYear([month(), month({ month: "2026-11" })]);
  assert.equal(result.income, "2000.00");
  assert.equal(result.expenses, "1200.00");
  assert.equal(result.result, "800.00");
  assert.equal(result.status, "PROFIT");
  assert.equal(
    result.expenseCategories.find((c) => c.label === "Түрээс")?.amount,
    "1000.00",
  );
  assert.equal(
    result.expenseCategories.find((c) => c.label === "Хоол, хүнс")?.amount,
    "200.00",
  );
  assert.equal(
    summarizeOwnerYear([month({ income: "200", expenses: "600" })]).status,
    "LOSS",
  );
  assert.equal(
    summarizeOwnerYear([month({ income: "600", expenses: "600" })]).status,
    "BREAK_EVEN",
  );
});
test("missing month expenses, missing sale costs and no activity cannot claim profit", () => {
  assert.equal(summarizeOwnerYear([month({ result: null })]).result, null);
  assert.deepEqual(
    summarizeOwnerYear([month({ result: null })]).missingExpenseMonths,
    ["2026-12"],
  );
  assert.equal(
    summarizeOwnerYear([month({ uncostedPosLines: 1 })]).status,
    "INCOMPLETE",
  );
  const online = summarizeOwnerYear([month({ onlineOrderCount: 2 })]);
  assert.equal(online.result, null);
  assert.equal(online.status, "INCOMPLETE");
  assert.equal(online.uncostedOnlineOrders, 2);
  assert.deepEqual(online.missingOnlineCostMonths, ["2026-12"]);
  assert.equal(
    summarizeOwnerYear([
      month({ income: "0", expenses: "0", result: null, salesCount: 0 }),
    ]).status,
    "NO_DATA",
  );
});

test("day boundaries follow Ulaanbaatar timezone including historical daylight saving", () => {
  const winter = ownerFinanceDayRange("2026-12-23");
  assert.equal(winter.from.toISOString(), "2026-12-22T16:00:00.000Z");
  assert.equal(winter.to.toISOString(), "2026-12-23T16:00:00.000Z");
  const summer = ownerFinanceDayRange("2015-07-01");
  assert.equal(summer.from.toISOString(), "2015-06-30T15:00:00.000Z");
  assert.equal(summer.to.toISOString(), "2015-07-01T15:00:00.000Z");
});
test("optional expense additions accept decimals and reject non-money without clearing omissions", () => {
  for (const key of optionalFinanceAmountKeys) {
    for (const invalid of [null, -1, "-1", "1.001", ""]) {
      assert.throws(() =>
        parseFinanceUpdate({
          version: 0,
          inputs: {
            amounts: { ...emptyFinanceAmounts(), [key]: invalid },
            salaries: [],
          },
        }),
      );
    }
  }
  const amounts: Record<string, string> = { ...emptyFinanceAmounts() };
  for (const key of optionalFinanceAmountKeys) delete amounts[key];
  const parsed = parseFinanceUpdate({
    version: 0,
    inputs: { amounts, salaries: [] },
  });
  assert.deepEqual(parsed.inputs.providedOptionalAmounts, []);
  assert.equal(parsed.inputs.amounts.employerInsurance, "0.00");
});
