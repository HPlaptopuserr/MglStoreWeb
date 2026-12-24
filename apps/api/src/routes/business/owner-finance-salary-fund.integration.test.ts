import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma, type Prisma } from "@mgl/database";
import { emptyFinanceAmounts } from "@mgl/types";
import {
  parseFinanceUpdate,
  saveFinanceMonth,
} from "../../services/organization-finance";
import ownerFinance from "./owner-finance.routes";

const safe = (() => {
  try {
    const value = process.env.OWNER_FINANCE_TEST_DATABASE_URL ?? "";
    const url = new URL(value);
    return (
      url.hostname === "localhost" &&
      url.pathname.endsWith("_test") &&
      process.env.DATABASE_URL === value
    );
  } catch {
    return false;
  }
})();
type Fund = {
  asOf: string;
  employeeCount: number;
  monthlyBaseSalary: string;
  employees: Array<{ userId: string; name: string; monthlySalary: string }>;
};
type Budget = {
  year: number;
  basis: "CALENDAR_DAYS";
  basisScope: "CURRENT_ROSTER";
  annualBaseSalary: string;
  employeeCount: number;
  months: Array<{ month: string; baseSalary: string }>;
  employees: Array<{ userId: string; name: string; annualBaseSalary: string }>;
};
type Report = {
  organizationId: string;
  contractSalaryFund: Fund;
  contractSalaryBudget: Budget;
  annual: {
    expenses: string;
    result: string | null;
    status: string;
    expenseCategories: Array<{ label: string; amount: string }>;
  };
  selectedMonth: { payroll: string };
};
type ContractOptions = {
  id?: string;
  organizationId?: string;
  state?: Prisma.EmploymentContractCreateManyInput["state"];
  startsOn?: string;
  endsOn?: string | null;
  employeeSignedAt?: Date | null;
  employeeName?: string;
};
const day = (value: string) => new Date(`${value}T00:00:00Z`);

test(
  "contract salary fund uses one effective accepted rate per active employee without becoming recorded payroll",
  { skip: !safe },
  async (t) => {
    const people = Object.fromEntries(
      [
        "owner",
        "director",
        "worker",
        "draft",
        "awaiting",
        "declined",
        "withdrawn",
        "future",
        "expired",
        "ended",
        "endDay",
        "inactiveMember",
        "deletedMember",
        "inactiveUser",
        "deletedUser",
        "noMembership",
        "pennyA",
        "pennyB",
      ].map((name) => [name, randomUUID()]),
    ) as Record<string, string>;
    const org = randomUUID(),
      other = randomUUID();
    const users = Object.values(people);
    const organizations = [org, other];
    const app = express();
    app.use(express.json(), ownerFinance);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const request = (
      date = "2026-12-23",
      userId = people.owner,
      selected = org,
      method = "GET",
      body?: unknown,
      suffix = "",
    ) =>
      fetch(
        `${origin}/business/organizations/${org}/owner-finance/${date.slice(0, 4)}${suffix}${suffix ? "" : `?date=${date}`}`,
        {
          method,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${jwt.sign({ userId, organizationId: selected, role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
      );
    const read = async (date = "2026-12-23", userId = people.owner) => {
      const response = await request(date, userId);
      const text = await response.text();
      assert.equal(response.status, 200, text);
      return JSON.parse(text) as Report;
    };
    const contract = (
      employeeUserId: string,
      monthlySalary: string,
      options: ContractOptions = {},
    ) =>
      prisma.employmentContract.create({
        data: {
          ...(options.id ? { id: options.id } : {}),
          organizationId: options.organizationId ?? org,
          employeeUserId,
          createdById: people.owner,
          requestKey: randomUUID(),
          state: options.state ?? "ACCEPTED",
          kind: options.endsOn ? "PROBATION" : "INDEFINITE",
          organizationName: "Salary fund fixture",
          employeeName: options.employeeName ?? "Тест ажилтан",
          representativeName: "PRIVATE REPRESENTATIVE",
          jobTitle: "PRIVATE JOB TITLE",
          monthlySalary,
          startsOn: day(options.startsOn ?? "2026-12-01"),
          endsOn: options.endsOn ? day(options.endsOn) : null,
          employeeSignedAt:
            options.employeeSignedAt === undefined
              ? new Date("2026-12-01T01:00:00Z")
              : options.employeeSignedAt,
          employerSignedAt: new Date("2026-12-01T00:00:00Z"),
          terms: { private: "PRIVATE TERMS" },
          paragraphs: ["PRIVATE PARAGRAPHS"],
          contentHash: "salary-fund-fixture",
          document: Buffer.from("PRIVATE DOCUMENT"),
          signedPdf: Buffer.from("PRIVATE SIGNED PDF"),
          employerSignature: { private: "PRIVATE EMPLOYER SIGNATURE" },
          employeeSignature: { private: "PRIVATE EMPLOYEE SIGNATURE" },
        },
      });
    try {
      await prisma.user.createMany({
        data: users.map((id) => ({ id, email: `${id}@salary-fund.invalid` })),
      });
      await prisma.organization.createMany({
        data: organizations.map((id) => ({
          id,
          name: id,
          slug: `salary-fund-${id}`,
          taxId: randomUUID(),
          status: "ACTIVE",
        })),
      });
      await prisma.organizationMember.createMany({
        data: [
          ...Object.entries(people)
            .filter(([name]) => name !== "noMembership")
            .map(([name, userId]) => ({
              userId,
              organizationId: org,
              role:
                name === "owner"
                  ? ("OWNER" as const)
                  : name === "director"
                    ? ("GENERAL_DIRECTOR" as const)
                    : ("STAFF" as const),
              createdAt: day("2026-01-01"),
              isActive: name !== "inactiveMember",
              deletedAt: name === "deletedMember" ? day("2026-12-01") : null,
              employmentEndedAt:
                name === "ended"
                  ? day("2026-12-22")
                  : name === "endDay"
                    ? day("2026-12-23")
                    : null,
            })),
          { userId: people.worker, organizationId: other, role: "STAFF" },
          { userId: people.owner, organizationId: other, role: "OWNER" },
        ],
      });
      await prisma.user.update({
        where: { id: people.inactiveUser },
        data: { isActive: false },
      });
      await prisma.user.update({
        where: { id: people.deletedUser },
        data: { deletedAt: day("2026-12-01") },
      });
      await contract(people.worker, "3000000", { employeeName: "Саруул" });
      await contract(people.worker, "8000000", {
        organizationId: other,
        employeeName: "FOREIGN COMPANY",
      });

      await t.test(
        "one accepted 3m contract appears without any monthly finance rows or actual expense",
        async () => {
          const report = await read();
          assert.deepEqual(report.contractSalaryFund, {
            asOf: "2026-12-23",
            employeeCount: 1,
            monthlyBaseSalary: "3000000.00",
            employees: [
              {
                userId: people.worker,
                name: "Саруул",
                monthlySalary: "3000000.00",
              },
            ],
          });
          assert.deepEqual(report.contractSalaryBudget, {
            year: 2026,
            basis: "CALENDAR_DAYS",
            basisScope: "CURRENT_ROSTER",
            annualBaseSalary: "3000000.00",
            employeeCount: 1,
            months: Array.from({ length: 12 }, (_, month) => ({
              month: `2026-${String(month + 1).padStart(2, "0")}`,
              baseSalary: month === 11 ? "3000000.00" : "0.00",
            })),
            employees: [
              {
                userId: people.worker,
                name: "Саруул",
                annualBaseSalary: "3000000.00",
              },
            ],
          });
          // The annual contractual estimate is independent of the selected day;
          // it does not pretend to be closed attendance or a posted expense.
          assert.deepEqual(
            (await read("2026-11-30")).contractSalaryBudget,
            report.contractSalaryBudget,
          );
          assert.equal(
            await prisma.employeePayrollRecord.count({
              where: { organizationId: org },
            }),
            0,
          );
          assert.equal(report.selectedMonth.payroll, "0.00");
          assert.equal(report.annual.expenses, "0.00");
          assert.equal(report.annual.result, null);
          assert.equal(report.annual.status, "NO_DATA");
          assert.equal(
            await prisma.organizationFinanceMonth.count({
              where: { organizationId: org },
            }),
            0,
          );
          assert.deepEqual(
            Object.keys(report.contractSalaryFund).sort(),
            ["asOf", "employeeCount", "monthlyBaseSalary", "employees"].sort(),
          );
          assert.deepEqual(
            Object.keys(report.contractSalaryFund.employees[0]).sort(),
            ["userId", "name", "monthlySalary"].sort(),
          );
          assert.equal(
            JSON.stringify(report.contractSalaryFund).includes("PRIVATE"),
            false,
          );
          assert.equal(
            JSON.stringify(report.contractSalaryFund).includes(
              "FOREIGN COMPANY",
            ),
            false,
          );
        },
      );
      await t.test(
        "manual 1m payroll remains independent and is neither overwritten nor added to the 3m contract basis",
        async () => {
          const member = await prisma.organizationMember.findUniqueOrThrow({
            where: {
              userId_organizationId: {
                userId: people.worker,
                organizationId: org,
              },
            },
          });
          await prisma.$transaction((tx) =>
            saveFinanceMonth(
              tx,
              org,
              "2026-12",
              people.owner,
              parseFinanceUpdate({
                version: 0,
                inputs: {
                  amounts: emptyFinanceAmounts(),
                  salaries: [{ memberId: member.id, amount: "1000000" }],
                },
              }),
            ),
          );
          const report = await read();
          assert.equal(
            report.contractSalaryFund.monthlyBaseSalary,
            "3000000.00",
          );
          assert.equal(
            report.contractSalaryBudget.annualBaseSalary,
            "3000000.00",
          );
          assert.equal(report.selectedMonth.payroll, "1000000.00");
          assert.equal(report.annual.expenses, "1000000.00");
          assert.equal(
            report.annual.expenseCategories.find(
              (line) => line.label === "Ажилчдын цалин",
            )?.amount,
            "1000000.00",
          );
          assert.equal(
            report.annual.expenseCategories.find(
              (line) => line.label === "Ажил олгогчийн НДШ",
            )?.amount,
            "0.00",
          );
          assert.equal(
            await prisma.organizationFinanceMonth.count({
              where: { organizationId: org },
            }),
            1,
          );
        },
      );
      await t.test(
        "the selected day controls start/end boundaries and an expired replacement never revives an older contract",
        async () => {
          assert.equal(
            (await read("2026-11-30")).contractSalaryFund.employeeCount,
            0,
          );
          assert.equal(
            (await read("2026-12-01")).contractSalaryFund.monthlyBaseSalary,
            "3000000.00",
          );
          await contract(people.worker, "4000000", { startsOn: "2027-01-01" });
          assert.equal(
            (await read()).contractSalaryFund.monthlyBaseSalary,
            "3000000.00",
          );
          assert.equal(
            (await read("2027-01-01")).contractSalaryFund.monthlyBaseSalary,
            "4000000.00",
          );
          await contract(people.worker, "5000000", {
            startsOn: "2026-12-15",
            endsOn: "2026-12-22",
          });
          assert.equal(
            (await read("2026-12-14")).contractSalaryFund.monthlyBaseSalary,
            "3000000.00",
          );
          assert.equal(
            (await read("2026-12-22")).contractSalaryFund.monthlyBaseSalary,
            "5000000.00",
          );
          assert.equal((await read()).contractSalaryFund.employeeCount, 0);
          assert.equal(
            (await read()).contractSalaryFund.monthlyBaseSalary,
            "0.00",
          );
        },
      );
      await t.test(
        "overlaps use latest start, signature and ID deterministically, with legacy null signatures last",
        async () => {
          await contract(people.worker, "6000000", {
            startsOn: "2026-12-20",
            employeeSignedAt: new Date("2026-12-20T01:00:00Z"),
          });
          await contract(people.worker, "6100000", {
            startsOn: "2026-12-20",
            employeeSignedAt: new Date("2026-12-21T01:00:00Z"),
          });
          const [low, high] = [randomUUID(), randomUUID()].sort();
          const signedAt = new Date("2026-12-22T01:00:00Z");
          await contract(people.worker, "6200000", {
            id: low,
            startsOn: "2026-12-20",
            employeeSignedAt: signedAt,
          });
          await contract(people.worker, "6300000", {
            id: high,
            startsOn: "2026-12-20",
            employeeSignedAt: signedAt,
          });
          await contract(people.worker, "9000000", {
            startsOn: "2026-12-20",
            employeeSignedAt: null,
          });
          const fund = (await read()).contractSalaryFund;
          assert.equal(fund.employeeCount, 1);
          assert.equal(fund.monthlyBaseSalary, "6300000.00");
          assert.equal(fund.employees[0].monthlySalary, "6300000.00");
        },
      );
      await t.test(
        "unaccepted, future, expired, ended, inactive, deleted and foreign or non-member contracts are excluded",
        async () => {
          for (const [name, state] of [
            ["draft", "DRAFT"],
            ["awaiting", "AWAITING_EMPLOYEE"],
            ["declined", "DECLINED"],
            ["withdrawn", "WITHDRAWN"],
          ] as const)
            await contract(people[name], "9000000", { state });
          await contract(people.worker, "99000000", {
            state: "AWAITING_EMPLOYEE",
            startsOn: "2026-12-23",
          });
          await contract(people.future, "9000000", { startsOn: "2027-01-01" });
          await contract(people.expired, "9000000", { endsOn: "2026-12-22" });
          for (const name of [
            "ended",
            "inactiveMember",
            "deletedMember",
            "inactiveUser",
            "deletedUser",
            "noMembership",
          ])
            await contract(people[name], "9000000");
          await contract(people.endDay, "100.05");
          let fund = (await read()).contractSalaryFund;
          assert.equal(fund.employeeCount, 2);
          assert.equal(fund.monthlyBaseSalary, "6300100.05");
          assert.deepEqual(
            new Set(fund.employees.map((employee) => employee.userId)),
            new Set([people.worker, people.endDay]),
          );
          fund = (await read("2026-12-24")).contractSalaryFund;
          assert.equal(fund.employeeCount, 1);
          assert.equal(fund.monthlyBaseSalary, "6300000.00");
          const budget = (await read()).contractSalaryBudget;
          assert.equal(budget.employeeCount, 4);
          assert.deepEqual(
            new Set(budget.employees.map((employee) => employee.userId)),
            new Set([
              people.worker,
              people.expired,
              people.ended,
              people.endDay,
            ]),
          );
          assert.equal(
            budget.employees.find(
              (employee) => employee.userId === people.ended,
            )?.annualBaseSalary,
            "6387096.77",
          );
          assert.equal(JSON.stringify(budget).includes("PRIVATE"), false);
          assert.equal(
            JSON.stringify(budget).includes("FOREIGN COMPANY"),
            false,
          );
          assert.deepEqual(
            Object.keys(budget.employees[0]).sort(),
            ["userId", "name", "annualBaseSalary"].sort(),
          );
          const endDayReport = await read("2026-12-22");
          assert.equal(
            endDayReport.contractSalaryFund.employees.some(
              (employee) => employee.userId === people.ended,
            ),
            true,
          );
        },
      );
      await t.test(
        "Decimal cents are exact and never create or annualize expense records",
        async () => {
          await contract(people.pennyA, "0.10");
          await contract(people.pennyB, "0.20");
          const report = await read();
          assert.equal(
            report.contractSalaryFund.monthlyBaseSalary,
            "6300100.35",
          );
          assert.equal(report.contractSalaryFund.employeeCount, 4);
          assert.equal(report.selectedMonth.payroll, "1000000.00");
          assert.equal(report.annual.expenses, "1000000.00");
          assert.equal(
            await prisma.organizationFinanceMonth.count({
              where: { organizationId: org },
            }),
            1,
          );
        },
      );
      await t.test(
        "general directors can read the fund but cannot edit finances, while staff and wrong companies cannot read it",
        async () => {
          assert.equal(
            (await read("2026-12-23", people.director)).contractSalaryBudget
              .employeeCount,
            6,
          );
          assert.equal(
            (await read("2026-12-23", people.director)).contractSalaryFund
              .monthlyBaseSalary,
            "6300100.35",
          );
          assert.equal(
            (await request("2026-12-23", people.worker)).status,
            403,
          );
          assert.equal(
            (await request("2026-12-23", people.owner, other)).status,
            403,
          );
          assert.equal(
            (
              await request("2026-12-23", people.director, org, "PATCH", {
                version: 0,
                annualTarget: "1000",
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                "2026-12-23",
                people.director,
                org,
                "PUT",
                { version: 1, amounts: emptyFinanceAmounts() },
                "/months/2026-12",
              )
            ).status,
            403,
          );
          await prisma.user.update({
            where: { id: people.director },
            data: { deletedAt: day("2026-12-23") },
          });
          assert.equal(
            (await request("2026-12-23", people.director)).status,
            403,
          );
          await prisma.user.update({
            where: { id: people.director },
            data: { deletedAt: null },
          });
          await prisma.organization.update({
            where: { id: org },
            data: { deletedAt: new Date() },
          });
          assert.equal((await request()).status, 403);
          await prisma.organization.update({
            where: { id: org },
            data: { deletedAt: null },
          });
          const final = await read();
          assert.equal(final.annual.expenses, "1000000.00");
          assert.equal(
            final.contractSalaryFund.monthlyBaseSalary,
            "6300100.35",
          );
        },
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await prisma.organizationFinancePlan.deleteMany({
        where: { organizationId: { in: organizations } },
      });
      await prisma.organizationFinanceMonth.deleteMany({
        where: { organizationId: { in: organizations } },
      });
      await prisma.employmentContract.deleteMany({
        where: { organizationId: { in: organizations } },
      });
      await prisma.organizationMember.deleteMany({
        where: { organizationId: { in: organizations } },
      });
      await prisma.organization.deleteMany({
        where: { id: { in: organizations } },
      });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    }
  },
);
