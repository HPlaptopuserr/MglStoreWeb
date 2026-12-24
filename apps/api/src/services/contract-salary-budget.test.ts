import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@mgl/database";
import { calculateContractSalaryBudget } from "./contract-salary-budget";

const day = (value: string) => new Date(`${value}T00:00:00Z`);
const member = (userId = "worker", ended: string | null = null) => ({
  userId,
  employmentEndedAt: ended ? day(ended) : null,
});
const contract = (
  salary: string,
  startsOn: string,
  options: {
    id?: string;
    userId?: string;
    endsOn?: string;
    signedAt?: string | null;
  } = {},
) => ({
  id: options.id ?? "contract",
  employeeUserId: options.userId ?? "worker",
  employeeName: "  Ажилтан  ",
  startsOn: day(startsOn),
  endsOn: options.endsOn ? day(options.endsOn) : null,
  employeeSignedAt:
    options.signedAt === null ? null : day(options.signedAt ?? startsOn),
  monthlySalary: new Prisma.Decimal(salary),
});

test("a December 3 contract estimates covered days in 2026 and full 12 months in 2027", () => {
  const rates = [contract("3000000", "2026-12-03")];
  const partial = calculateContractSalaryBudget(2026, [member()], rates);
  assert.equal(partial.annualBaseSalary, "2806451.61");
  assert.equal(partial.months[11].baseSalary, "2806451.61");
  assert.equal(partial.months[10].baseSalary, "0.00");
  assert.equal(partial.basis, "CALENDAR_DAYS");
  assert.equal(partial.basisScope, "CURRENT_ROSTER");
  assert.equal(partial.employees[0].name, "Ажилтан");
  const full = calculateContractSalaryBudget(2027, [member()], rates);
  assert.equal(full.annualBaseSalary, "36000000.00");
  assert.equal(full.months.length, 12);
  assert.ok(full.months.every((month) => month.baseSalary === "3000000.00"));
});

test("replacement rates apply once and their expiry never revives an older contract", () => {
  const budget = calculateContractSalaryBudget(
    2026,
    [member()],
    [
      contract("3000000", "2026-12-01", { id: "old" }),
      contract("5000000", "2026-12-15", { endsOn: "2026-12-22" }),
    ],
  );
  assert.equal(budget.annualBaseSalary, "2645161.29");
  assert.equal(budget.employeeCount, 1);
  const expiredBeforeYear = calculateContractSalaryBudget(
    2027,
    [member()],
    [
      contract("3000000", "2026-01-01", { id: "old" }),
      contract("5000000", "2026-12-15", { endsOn: "2026-12-22" }),
    ],
  );
  assert.equal(expiredBeforeYear.annualBaseSalary, "0.00");
  assert.equal(expiredBeforeYear.employeeCount, 0);
});

test("latest start, signed time and ID win deterministically with null signatures last", () => {
  const budget = calculateContractSalaryBudget(
    2026,
    [member()],
    [
      contract("3000000", "2026-12-01", { id: "old" }),
      contract("7000000", "2026-12-01", { id: "z", signedAt: null }),
      contract("4000000", "2026-12-01", { id: "a", signedAt: "2026-12-02" }),
      contract("5000000", "2026-12-01", { id: "b", signedAt: "2026-12-02" }),
    ],
  );
  assert.equal(budget.annualBaseSalary, "5000000.00");
});

test("future-year starts are excluded and employment end is inclusive across leap day", () => {
  const budget = calculateContractSalaryBudget(
    2024,
    [member("worker", "2024-02-29")],
    [
      contract("29", "2024-02-28"),
      contract("99000000", "2025-01-01", { id: "future" }),
    ],
  );
  assert.equal(budget.annualBaseSalary, "2.00");
  assert.equal(budget.months[1].baseSalary, "2.00");
  assert.equal(budget.months[2].baseSalary, "0.00");
  const endedBeforeStart = calculateContractSalaryBudget(
    2024,
    [member("worker", "2024-02-27")],
    [contract("29", "2024-02-28")],
  );
  assert.equal(endedBeforeStart.employeeCount, 0);
});

test("round half-up per employee/month then sum, and zero-salary coverage is retained", () => {
  const budget = calculateContractSalaryBudget(
    2026,
    [member("a"), member("b"), member("zero")],
    [
      contract("0.01", "2026-04-01", {
        userId: "a",
        id: "a",
        endsOn: "2026-04-15",
      }),
      contract("0.01", "2026-04-01", {
        userId: "b",
        id: "b",
        endsOn: "2026-04-15",
      }),
      contract("0", "2026-04-01", { userId: "zero", id: "zero" }),
      contract("9000000", "2026-01-01", { userId: "nonmember", id: "foreign" }),
    ],
  );
  assert.equal(budget.annualBaseSalary, "0.02");
  assert.equal(budget.months[3].baseSalary, "0.02");
  assert.equal(budget.employeeCount, 3);
  assert.deepEqual(
    budget.employees.map((employee) => employee.annualBaseSalary),
    ["0.01", "0.01", "0.00"],
  );
  assert.equal(
    calculateContractSalaryBudget(2026, [], []).annualBaseSalary,
    "0.00",
  );
});
