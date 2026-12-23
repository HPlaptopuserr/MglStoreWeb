import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express, { type Request } from "express";
import {
  compensationScope,
  readCompensation,
} from "../../services/employment/employee-compensation";
import jwt from "jsonwebtoken";
import { Prisma, prisma } from "@mgl/database";
import { emptyFinanceAmounts } from "@mgl/types";
import { employeeCompensationRoutes } from "./employee-compensation.routes";
import financeRoutes from "./organization-finance.routes";
import ownerRoutes from "./owner-finance.routes";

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
type Bonus = {
  contractAwards: Array<{
    contractId: string;
    decision: "AWARDED" | "NOT_AWARDED";
    amount: string;
    approvalNote: string;
  }>;
  additionalAmount: string;
  additionalReason: string;
};
type Dto = {
  organizationId: string;
  employeeId: string;
  memberId: string;
  month: string;
  version: number;
  ratePeriods: Array<{
    fromMonth: string;
    ratePercent: string | null;
    minBase: string | null;
    maxBase: string | null;
  }>;
  monthlyBonus: Bonus;
  contractBonusDefinitions: Array<{
    contractId: string;
    amountMnt: string;
    condition: string;
  }>;
  salarySources: Array<{
    monthlySalary: string;
    startsOn: string;
    endsOn: string | null;
  }>;
  preview: {
    earnedSalary: string | null;
    contractBonus: string;
    additionalBonus: string;
    totalBonus: string;
    grossBase: string | null;
    insuranceBase: string | null;
    ratePercent: string | null;
    employerInsurance: string | null;
    totalCost: string | null;
    complete: boolean;
    missingReasons: string[];
    warnings: string[];
    sourceKey: string;
  };
  record: null | {
    version: number;
    earnedSalary: string;
    contractBonus: string;
    additionalBonus: string;
    employerInsurance: string;
    totalCost: string;
  };
  annualRecorded: {
    year: number;
    salary: string;
    contractBonus: string;
    additionalBonus: string;
    employerInsurance: string;
    totalCost: string;
    months: Array<{ month: string; salary: string }>;
  };
};
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const month = "2026-12";
const blank = (): Bonus => ({
  contractAwards: [],
  additionalAmount: "0",
  additionalReason: "",
});

test(
  "employee compensation records actual closed salary once with private decisions and reciprocal financial guards",
  { skip: !safe },
  async (t) => {
    const users = Object.fromEntries(
      [
        "owner",
        "director",
        "staff",
        "admin",
        "worker",
        "second",
        "provenance",
        "foreign",
      ].map((k) => [k, randomUUID()]),
    ) as Record<string, string>;
    const org = randomUUID(),
      other = randomUUID();
    const ids = Object.values(users);
    const app = express();
    app.use(
      express.json(),
      employeeCompensationRoutes,
      financeRoutes,
      ownerRoutes,
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const base = (worker = users.worker, organization = org) =>
      `/business/organizations/${organization}/members/${worker}/compensation`;
    const request = (
      path: string,
      method = "GET",
      body?: unknown,
      userId = users.director,
      selected = org,
      role = "USER",
    ) =>
      fetch(`${origin}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwt.sign({ userId, organizationId: selected, role, orgRole: "OWNER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const dto = async (response: Response) => {
      const text = await response.text();
      assert.equal(response.status, 200, text);
      return JSON.parse(text) as Dto;
    };
    const read = (worker = users.worker, m = month) =>
      request(`${base(worker)}?month=${m}`).then(dto);
    const save = (
      current: Dto,
      bonus = blank(),
      period: unknown = {
        fromMonth: month,
        ratePercent: "12.50",
        minBase: null,
        maxBase: null,
        source: "Explicit test policy",
      },
    ) =>
      request(base(current.employeeId), "PUT", {
        version: current.version,
        month: current.month,
        monthlyBonus: bonus,
        ...(period === undefined ? {} : { ratePeriod: period }),
      });
    const post = (current: Dto, override: Record<string, unknown> = {}) =>
      request(`${base(current.employeeId)}/records/${current.month}`, "PUT", {
        settingsVersion: current.version,
        recordVersion: current.record?.version ?? 0,
        sourceKey: current.preview.sourceKey,
        ...override,
      });
    const manual = (
      salaries: Array<{ memberId: string; amount: string }>,
      amounts = emptyFinanceAmounts(),
      version = 0,
    ) =>
      request(
        `/admin/organizations/${org}/monthly-finance/${month}`,
        "PUT",
        { version, inputs: { amounts, salaries } },
        users.owner,
        org,
        "ADMIN",
      );
    const createContract = (
      employeeUserId: string,
      startsOn = "2026-12-01",
      monthlySalary = "2300000",
      signedAt: Date | null = day("2026-12-01"),
      bonus = true,
    ) =>
      prisma.employmentContract.create({
        data: {
          organizationId: org,
          employeeUserId,
          createdById: users.owner,
          requestKey: randomUUID(),
          state: "ACCEPTED",
          kind: "INDEFINITE",
          organizationName: "Payroll fixture",
          employeeName: "Тест ажилтан",
          representativeName: "Private rep",
          jobTitle: "Private job",
          monthlySalary,
          startsOn: day(startsOn),
          employeeSignedAt: signedAt,
          employerSignedAt: day("2026-11-01"),
          terms: {
            baseShift: {
              weekdays: [1, 2, 3, 4, 5],
              startMinute: 540,
              endMinute: 1080,
              breakMinutes: 60,
            },
            ...(bonus
              ? {
                  monthlyBonus: {
                    amountMnt: "100000.00",
                    condition: "Reviewed condition",
                  },
                }
              : {}),
          },
          paragraphs: [],
          contentHash: "fixture",
          document: Buffer.from("private signed terms"),
        },
      });
    let members: Record<string, string> = {};
    let contractId = "";
    try {
      await prisma.user.createMany({
        data: ids.map((id) => ({ id, email: `${id}@payroll-profile.invalid` })),
      });
      await prisma.organization.createMany({
        data: [org, other].map((id) => ({
          id,
          name: id,
          slug: `payroll-profile-${id}`,
          taxId: randomUUID(),
          status: "ACTIVE",
        })),
      });
      for (const [key, userId] of Object.entries(users)) {
        const row = await prisma.organizationMember.create({
          data: {
            userId,
            organizationId: key === "foreign" ? other : org,
            role:
              key === "owner"
                ? "OWNER"
                : key === "director"
                  ? "GENERAL_DIRECTOR"
                  : key === "admin"
                    ? "ADMIN"
                    : "STAFF",
            createdAt: day("2026-01-01"),
          },
        });
        members[key] = row.id;
      }
      contractId = (await createContract(users.worker)).id;
      await createContract(
        users.second,
        "2026-12-01",
        "2300000",
        day("2026-12-01"),
        false,
      );
      await prisma.attendanceRecord.createMany({
        data: [users.worker, users.second].map((userId) => ({
          organizationId: org,
          userId,
          clockIn: new Date("2026-12-01T01:00:00Z"),
          clockOut: new Date("2026-12-01T10:00:00Z"),
          clockInMethod: "PIN",
        })),
      });

      await t.test(
        "live DB OWNER/GD only, selected org, target and revoked actor guard every operation",
        async () => {
          for (const who of [users.staff, users.admin])
            for (const [method, suffix, body] of [
              ["GET", `?month=${month}`, undefined],
              ["PUT", "", {}],
              ["PUT", `/records/${month}`, {}],
            ] as const)
              assert.equal(
                (await request(`${base()}${suffix}`, method, body, who)).status,
                403,
              );
          assert.equal(
            (
              await request(
                `${base()}?month=${month}`,
                "GET",
                undefined,
                users.owner,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await request(
                `${base()}?month=${month}`,
                "GET",
                undefined,
                users.director,
                other,
              )
            ).status,
            403,
          );
          assert.equal(
            (await request(`${base(users.foreign)}?month=${month}`)).status,
            404,
          );
          for (const change of [
            { isActive: false },
            { deletedAt: day("2026-12-01") },
            { role: "STAFF" as const },
          ]) {
            await prisma.organizationMember.update({
              where: { id: members.director },
              data: change,
            });
            assert.equal(
              (await request(`${base()}?month=${month}`)).status,
              403,
            );
            await prisma.organizationMember.update({
              where: { id: members.director },
              data: {
                isActive: true,
                deletedAt: null,
                role: "GENERAL_DIRECTOR",
              },
            });
          }
          await prisma.user.update({
            where: { id: users.director },
            data: { isActive: false },
          });
          assert.equal((await request(`${base()}?month=${month}`)).status, 403);
          await prisma.user.update({
            where: { id: users.director },
            data: { isActive: true },
          });
          await prisma.organization.update({
            where: { id: org },
            data: { deletedAt: new Date() },
          });
          assert.equal((await request(`${base()}?month=${month}`)).status, 403);
          await prisma.organization.update({
            where: { id: org },
            data: { deletedAt: null },
          });
        },
      );
      await t.test(
        "accepted base readonly, no inferred contribution rate, positive contract bonus starts unreviewed",
        async () => {
          const current = await read();
          assert.equal(current.organizationId, org);
          assert.equal(current.employeeId, users.worker);
          assert.equal(current.preview.complete, false);
          assert.equal(current.preview.ratePercent, null);
          assert.ok(
            current.preview.missingReasons.some((s) => s.includes("НДШ")),
          );
          assert.ok(
            current.preview.missingReasons.some((s) => s.includes("урамшуул")),
          );
          assert.equal(
            current.contractBonusDefinitions[0].contractId,
            contractId,
          );
          assert.equal(current.salarySources[0].monthlySalary, "2300000.00");
          assert.ok(Number(current.preview.earnedSalary) > 0);
          assert.equal(
            await prisma.organizationFinanceMonth.count({
              where: { organizationId: org },
            }),
            0,
          );
          assert.equal(
            await prisma.employeePayrollRecord.count({
              where: { organizationId: org },
            }),
            0,
          );
          assert.equal((await post(current)).status, 409);
        },
      );
      for (const field of [
        "source",
        "additionalReason",
        "approvalNote",
      ] as const) {
        await t.test(
          `control characters in ${field} return400 without settings or audit mutations`,
          async () => {
            const before = await read();
            const settingsCount = await prisma.employeePayrollSettings.count({
              where: { memberId: members.worker },
            });
            const auditCount = await prisma.privatePayrollAudit.count({
              where: { organizationId: org },
            });
            for (const control of ["\u0000", "\u0001", "\u007f"]) {
              const bonus = blank();
              const period = {
                fromMonth: month,
                ratePercent: "12.50",
                minBase: null,
                maxBase: null,
                source: "Valid policy",
              };
              if (field === "source") period.source = `Invalid${control}policy`;
              if (field === "additionalReason") {
                bonus.additionalAmount = "100";
                bonus.additionalReason = `Invalid${control}reason`;
              }
              if (field === "approvalNote")
                bonus.contractAwards = [
                  {
                    contractId,
                    decision: "AWARDED",
                    amount: "50000",
                    approvalNote: `Invalid${control}approval`,
                  },
                ];
              const response = await save(before, bonus, period);
              assert.equal(response.status, 400, await response.text());
            }
            const after = await read();
            assert.equal(after.version, before.version);
            assert.deepEqual(after.monthlyBonus, before.monthlyBonus);
            assert.deepEqual(after.ratePeriods, before.ratePeriods);
            assert.equal(
              await prisma.employeePayrollSettings.count({
                where: { memberId: members.worker },
              }),
              settingsCount,
            );
            assert.equal(
              await prisma.privatePayrollAudit.count({
                where: { organizationId: org },
              }),
              auditCount,
            );
          },
        );
      }
      await t.test(
        "validate rates, bounds, explicit bonus decisions/reasons and immutable signed contract",
        async () => {
          const current = await read();
          for (const rate of ["100.01", "-1", "2.555"])
            assert.equal(
              (
                await save(current, blank(), {
                  fromMonth: month,
                  ratePercent: rate,
                })
              ).status,
              400,
            );
          assert.equal(
            (
              await save(current, blank(), {
                fromMonth: month,
                ratePercent: "12.50",
                minBase: "100",
                maxBase: "1",
              })
            ).status,
            400,
          );
          assert.equal(
            (await save(current, { ...blank(), additionalAmount: "1" })).status,
            400,
          );
          assert.equal(
            (
              await save(current, {
                ...blank(),
                contractAwards: [
                  {
                    contractId,
                    decision: "AWARDED",
                    amount: "100001",
                    approvalNote: "approved",
                  },
                ],
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await save(current, {
                ...blank(),
                contractAwards: [
                  {
                    contractId,
                    decision: "NOT_AWARDED",
                    amount: "0",
                    approvalNote: "",
                  },
                ],
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await save(current, {
                ...blank(),
                contractAwards: [
                  {
                    contractId: randomUUID(),
                    decision: "AWARDED",
                    amount: "1",
                    approvalNote: "approved",
                  },
                ],
              })
            ).status,
            400,
          );
          const after = await prisma.employmentContract.findUniqueOrThrow({
            where: { id: contractId },
          });
          assert.equal(after.monthlySalary.toFixed(2), "2300000.00");
          assert.equal(after.contentHash, "fixture");
        },
      );
      await t.test(
        "settings version, month-only bonus, NOT_AWARDED explicit choice, half-up cents and effective policy",
        async () => {
          const current = await read();
          const saved = await dto(
            await save(current, {
              contractAwards: [
                {
                  contractId,
                  decision: "NOT_AWARDED",
                  amount: "0",
                  approvalNote: "Condition not met",
                },
              ],
              additionalAmount: "2.05",
              additionalReason: "One time",
            }),
          );
          assert.equal(saved.version, 1);
          assert.equal(saved.preview.complete, true);
          const expected = new Prisma.Decimal(saved.preview.grossBase!)
            .mul("12.50")
            .div(100)
            .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
            .toFixed(2);
          assert.equal(saved.preview.employerInsurance, expected);
          assert.equal((await save(current)).status, 409);
          const prior = await read(users.worker, "2026-11");
          assert.equal(prior.preview.ratePercent, null);
          assert.equal(prior.monthlyBonus.additionalAmount, "0.00");
          assert.equal(
            await prisma.workforceAudit.count({
              where: { organizationId: org },
            }),
            0,
          );
          assert.equal(
            await prisma.privatePayrollAudit.count({
              where: { organizationId: org },
            }),
            1,
          );
        },
      );
      await t.test(
        "current open attendance is excluded from closed salary and produces a warning",
        async () => {
          const current = await read();
          const row = await prisma.attendanceRecord.create({
            data: {
              organizationId: org,
              userId: users.worker,
              clockIn: new Date("2026-12-02T01:00:00Z"),
              clockInMethod: "PIN",
            },
          });
          const next = await read();
          assert.equal(next.preview.earnedSalary, current.preview.earnedSalary);
          assert.ok(next.preview.warnings.length > 0);
          assert.equal((await post(current)).status, 409); // changed source, even when salary is unchanged
          await prisma.attendanceRecord.delete({ where: { id: row.id } });
        },
      );
      await t.test("unclassified approved leave blocks posting", async () => {
        const leave = await prisma.workforceRequest.create({
          data: {
            organizationId: org,
            userId: users.worker,
            kind: "LEAVE",
            state: "APPROVED",
            from: new Date("2026-12-02T01:00:00Z"),
            to: new Date("2026-12-02T10:00:00Z"),
            note: "private",
            leaveCategory: "OTHER",
            leavePay: null,
          },
        });
        const current = await read();
        assert.equal(current.preview.complete, false);
        assert.ok(
          current.preview.missingReasons.some((s) => s.includes("Чөлөө")),
        );
        assert.equal((await post(current)).status, 409);
        await prisma.workforceRequest.delete({ where: { id: leave.id } });
      });
      await t.test(
        "manual same-employee salary or aggregate bonus/insurance blocks posting and preserves data",
        async () => {
          let current = await read();
          assert.equal(
            (await manual([{ memberId: members.worker, amount: "1" }])).status,
            200,
          );
          assert.equal((await post(current)).status, 409);
          await prisma.organizationFinanceMonth.deleteMany({
            where: { organizationId: org },
          });
          for (const key of ["bonuses", "employerInsurance"] as const) {
            const amounts = emptyFinanceAmounts();
            amounts[key] = "1";
            assert.equal((await manual([], amounts)).status, 200);
            current = await read();
            assert.equal((await post(current)).status, 409);
            const row = await prisma.organizationFinanceMonth.findUniqueOrThrow(
              {
                where: { organizationId_month: { organizationId: org, month } },
              },
            );
            assert.equal(
              (row.data as unknown as { amounts: Record<string, string> })
                .amounts[key],
              "1.00",
            );
            await prisma.organizationFinanceMonth.deleteMany({
              where: { organizationId: org },
            });
          }
        },
      );
      await t.test(
        "manual conflicts are visible before posting; unrelated rent and other staff do not invalidate preview",
        async () => {
          const before = await read();
          assert.equal(
            (await manual([{ memberId: members.worker, amount: "1" }])).status,
            200,
          );
          let blocked = await read();
          assert.equal(blocked.preview.complete, false);
          assert.ok(
            blocked.preview.missingReasons.some((reason) =>
              reason.includes("гараар"),
            ),
          );
          assert.notEqual(blocked.preview.sourceKey, before.preview.sourceKey);
          await prisma.organizationFinanceMonth.deleteMany({
            where: { organizationId: org },
          });
          const bonusAmounts = emptyFinanceAmounts();
          bonusAmounts.bonuses = "999999999999999";
          assert.equal((await manual([], bonusAmounts)).status, 200);
          blocked = await read();
          assert.equal(blocked.preview.complete, false);
          assert.ok(
            blocked.preview.missingReasons.some((reason) =>
              reason.includes("НДШ"),
            ),
          );
          await prisma.organizationFinanceMonth.deleteMany({
            where: { organizationId: org },
          });
          await prisma.organizationFinanceMonth.create({
            data: {
              organizationId: org,
              month,
              updatedById: users.owner,
              data: {
                amounts: emptyFinanceAmounts(),
                salaries: [
                  {
                    memberId: randomUUID(),
                    name: "Unmapped departed employee",
                    amount: "1",
                  },
                ],
              },
            },
          });
          blocked = await read();
          assert.equal(blocked.preview.complete, false);
          assert.ok(
            blocked.preview.missingReasons.some((reason) =>
              reason.includes("харьяалал"),
            ),
          );
          assert.equal((await post(blocked)).status, 409);
          await prisma.organizationFinanceMonth.deleteMany({
            where: { organizationId: org },
          });
          assert.equal(
            (await manual([{ memberId: members.second, amount: "500" }]))
              .status,
            200,
          );
          assert.equal(
            (await read()).preview.sourceKey,
            before.preview.sourceKey,
          );
          const amounts = emptyFinanceAmounts();
          amounts.rent = "100";
          assert.equal(
            (
              await manual(
                [{ memberId: members.second, amount: "500" }],
                amounts,
                1,
              )
            ).status,
            200,
          );
          const otherExpenses = await read();
          assert.equal(
            otherExpenses.preview.sourceKey,
            before.preview.sourceKey,
          );
          assert.equal(otherExpenses.preview.complete, true);
          await prisma.organizationFinanceMonth.deleteMany({
            where: { organizationId: org },
          });
        },
      );
      await t.test(
        "explicit recording creates private snapshot, no reviewed finance month, actual annual includes it once",
        async () => {
          const current = await read();
          const posted = await dto(await post(current));
          assert.ok(posted.record);
          assert.equal(posted.record.version, 1);
          assert.equal(posted.annualRecorded.months.length, 1);
          assert.equal(
            posted.annualRecorded.salary,
            posted.preview.earnedSalary,
          );
          assert.equal(
            await prisma.organizationFinanceMonth.count({
              where: { organizationId: org },
            }),
            0,
          );
          const report = await request(
            `/business/organizations/${org}/owner-finance/2026?date=2026-12-23`,
          ).then(async (r) => {
            assert.equal(r.status, 200);
            return r.json() as Promise<{
              annual: {
                expenses: string;
                status: string;
                result: null;
                expenseCategories: Array<{ label: string; amount: string }>;
              };
              selectedMonth: { payroll: string };
            }>;
          });
          assert.equal(report.annual.expenses, posted.record.totalCost);
          assert.equal(report.annual.status, "INCOMPLETE");
          assert.equal(report.annual.result, null);
          assert.equal(
            report.selectedMonth.payroll,
            posted.record.earnedSalary,
          );
          assert.equal((await post(current)).status, 409); // recordVersion 0 cannot overwrite
          assert.equal(
            await prisma.employeePayrollRecord.count({
              where: { organizationId: org },
            }),
            1,
          );
        },
      );
      await t.test(
        "manual different employee allowed; same employee and aggregate extras rejected reciprocally",
        async () => {
          assert.equal(
            (await manual([{ memberId: members.worker, amount: "10" }])).status,
            409,
          );
          const amounts = emptyFinanceAmounts();
          amounts.bonuses = "10";
          assert.equal((await manual([], amounts)).status, 409);
          amounts.bonuses = "0";
          amounts.employerInsurance = "10";
          assert.equal((await manual([], amounts)).status, 409);
          assert.equal(
            (await manual([{ memberId: members.second, amount: "500" }]))
              .status,
            200,
          );
          const report = (await request(
            `/business/organizations/${org}/monthly-finance/${month}`,
          ).then((r) => r.json())) as { payroll: string };
          const current = await read();
          assert.equal(
            report.payroll,
            new Prisma.Decimal(current.record!.earnedSalary)
              .plus(500)
              .toFixed(2),
          );
          await prisma.organizationFinanceMonth.deleteMany({
            where: { organizationId: org },
          });
        },
      );
      await t.test(
        "replacing snapshot updates once, retains original posting and private audit, stale config rejected",
        async () => {
          const current = await read();
          const saved = await dto(
            await save(
              current,
              {
                contractAwards: [
                  {
                    contractId,
                    decision: "AWARDED",
                    amount: "50000",
                    approvalNote: "Confirmed condition",
                  },
                ],
                additionalAmount: "100.05",
                additionalReason: "Selected month only",
              },
              undefined,
            ),
          );
          assert.equal(saved.record!.contractBonus, "0.00");
          assert.equal((await post(current)).status, 409);
          const posted = await dto(await post(saved));
          assert.equal(posted.record!.version, 2);
          assert.equal(posted.record!.contractBonus, "50000.00");
          assert.equal(posted.annualRecorded.contractBonus, "50000.00");
          assert.equal(posted.annualRecorded.additionalBonus, "100.05");
          assert.equal(
            await prisma.employeePayrollRecord.count({
              where: { organizationId: org },
            }),
            1,
          );
          assert.equal(
            await prisma.workforceAudit.count({
              where: { organizationId: org },
            }),
            0,
          );
          assert.equal(
            await prisma.privatePayrollAudit.count({
              where: { organizationId: org, action: "PAYROLL_REPLACED" },
            }),
            1,
          );
        },
      );
      await t.test(
        "explicit min/max insurance policy clamps gross base only; no recurring bonus in other months",
        async () => {
          const current = await read();
          const saved = await dto(
            await save(current, current.monthlyBonus, {
              fromMonth: month,
              ratePercent: "1.23",
              minBase: null,
              maxBase: "100.05",
            }),
          );
          assert.equal(saved.preview.insuranceBase, "100.05");
          assert.equal(saved.preview.employerInsurance, "1.23");
          const november = await read(users.worker, "2026-11");
          assert.equal(november.monthlyBonus.additionalAmount, "0.00");
          assert.equal(november.preview.contractBonus, "0.00");
          const zero = await dto(
            await save(saved, saved.monthlyBonus, {
              fromMonth: month,
              ratePercent: "0",
              minBase: "1000000",
              maxBase: null,
            }),
          );
          assert.equal(zero.preview.employerInsurance, "0.00");
        },
      );
      await t.test(
        "null-signature legacy overlap never outranks accepted signed salary (current and prior month)",
        async () => {
          await createContract(
            users.second,
            "2026-12-01",
            "9900000",
            null,
            false,
          );
          const current = await read(users.second);
          assert.equal(current.salarySources[0].monthlySalary, "2300000.00");
          await createContract(
            users.second,
            "2026-11-01",
            "4400000",
            day("2026-11-01"),
            false,
          );
          await createContract(
            users.second,
            "2026-11-01",
            "8800000",
            null,
            false,
          );
          await prisma.employmentContract.deleteMany({
            where: {
              organizationId: org,
              employeeUserId: users.second,
              startsOn: day("2026-12-01"),
            },
          });
          const prior = await read(users.second);
          assert.equal(prior.salarySources[0].monthlySalary, "4400000.00");
        },
      );
      await t.test(
        "record-vs-manual concurrent writer permits one actual source only",
        async () => {
          const current = await read(users.second);
          const configured = await dto(await save(current));
          const [a, b] = await Promise.all([
            post(configured),
            manual([{ memberId: members.second, amount: "500" }]),
          ]);
          assert.deepEqual([a.status, b.status].sort(), [200, 409]);
          const row = await prisma.organizationFinanceMonth.findUnique({
            where: { organizationId_month: { organizationId: org, month } },
          });
          const posted = await prisma.employeePayrollRecord.findUnique({
            where: {
              organizationId_employeeUserId_month: {
                organizationId: org,
                employeeUserId: users.second,
                month,
              },
            },
          });
          const manualPresent =
            (
              row?.data as unknown as
                | { salaries?: Array<{ memberId: string }> }
                | undefined
            )?.salaries?.some((s) => s.memberId === members.second) ?? false;
          assert.notEqual(Boolean(posted), manualPresent);
          await prisma.organizationFinanceMonth.deleteMany({
            where: { organizationId: org },
          });
        },
      );
      await t.test(
        "past-month source key is stable across midnight and bound to selected employee",
        async () => {
          const at = (instant: string, employeeId = users.worker) =>
            prisma.$transaction(
              async (tx) => {
                const req = {
                  params: { organizationId: org, employeeId },
                  user: {
                    userId: users.director,
                    organizationId: org,
                    role: "USER",
                  },
                } as unknown as Request;
                return readCompensation(
                  tx,
                  await compensationScope(req, tx),
                  month,
                  new Date(instant),
                );
              },
              { isolationLevel: "RepeatableRead" },
            );
          const before = await at("2027-01-01T15:59:59Z"),
            after = await at("2027-01-01T16:00:01Z");
          assert.equal(before.preview.sourceKey, after.preview.sourceKey);
          assert.notEqual(
            before.preview.sourceKey,
            (await at("2027-01-01T16:00:01Z", users.second)).preview.sourceKey,
          );
          const future = await read(users.worker, "2028-01");
          assert.equal(future.preview.complete, false);
          assert.equal((await post(future)).status, 409);
          const absent = await read(users.staff);
          assert.equal(absent.preview.earnedSalary, null);
          assert.equal(absent.preview.grossBase, null);
          assert.equal(absent.preview.insuranceBase, null);
          assert.equal(absent.preview.employerInsurance, null);
          assert.equal(absent.preview.totalCost, null);
        },
      );
      await t.test(
        "membership deletion cascades settings but preserves posted payroll name/money and audit",
        async () => {
          const before = await read();
          await prisma.organizationMember.delete({
            where: { id: members.worker },
          });
          assert.equal(
            await prisma.employeePayrollSettings.count({
              where: { memberId: members.worker },
            }),
            0,
          );
          const row = await prisma.employeePayrollRecord.findUniqueOrThrow({
            where: {
              organizationId_employeeUserId_month: {
                organizationId: org,
                employeeUserId: users.worker,
                month,
              },
            },
          });
          assert.equal(row.salary.toFixed(2), before.record!.earnedSalary);
          assert.ok(row.employeeName);
          assert.ok(
            (await prisma.privatePayrollAudit.count({
              where: { organizationId: org, employeeUserId: users.worker },
            })) > 0,
          );
          assert.equal((await request(`${base()}?month=${month}`)).status, 404);
        },
      );
      await t.test(
        "rejoining with a new membership cannot duplicate the same user payroll manually",
        async () => {
          const row = await prisma.organizationMember.create({
            data: { organizationId: org, userId: users.worker, role: "STAFF" },
          });
          assert.notEqual(row.id, members.worker);
          assert.equal(
            (await manual([{ memberId: row.id, amount: "100" }])).status,
            409,
          );
        },
      );
      await t.test(
        "identical-rate accepted replacement changes provenance, rejects stale posting and preserves both source snapshots",
        async () => {
          const original = await createContract(
            users.provenance,
            "2026-12-01",
            "2300000",
            day("2026-12-01"),
            false,
          );
          await prisma.attendanceRecord.create({
            data: {
              organizationId: org,
              userId: users.provenance,
              clockIn: new Date("2026-12-01T01:00:00Z"),
              clockOut: new Date("2026-12-01T10:00:00Z"),
              clockInMethod: "PIN",
            },
          });
          let configured = await dto(await save(await read(users.provenance)));
          const originalSettingsVersion = configured.version;
          configured = await dto(await save(configured));
          assert.equal(configured.version, originalSettingsVersion + 1);
          assert.equal(configured.preview.complete, true);
          const recorded = await dto(await post(configured));
          const key = {
            organizationId: org,
            employeeUserId: users.provenance,
            month,
          };
          type SettingsAudit = {
            version: number;
            settings: { schemaVersion: number };
          };
          const settingAudits = await prisma.privatePayrollAudit.findMany({
            where: { ...key, action: "SETTINGS_UPDATED" },
          });
          const createdSettings = settingAudits.find(
            (row) =>
              (row.after as unknown as SettingsAudit).version ===
              originalSettingsVersion,
          );
          const updatedSettings = settingAudits.find(
            (row) =>
              (row.after as unknown as SettingsAudit).version ===
              configured.version,
          );
          assert.ok(createdSettings);
          assert.ok(updatedSettings);
          assert.equal(createdSettings.before, null);
          assert.equal(
            (createdSettings.after as unknown as SettingsAudit).settings
              .schemaVersion,
            1,
          );
          assert.equal(
            (updatedSettings.before as unknown as SettingsAudit).version,
            originalSettingsVersion,
          );
          assert.equal(
            (updatedSettings.after as unknown as SettingsAudit).version,
            configured.version,
          );
          assert.equal(
            (updatedSettings.after as unknown as SettingsAudit).settings
              .schemaVersion,
            1,
          );
          const snapshotIds = (value: Prisma.JsonValue) =>
            (
              value as unknown as {
                salaryRates: Array<{ contractId: string }>;
              }
            ).salaryRates.map((rate) => rate.contractId);
          const oldRecord =
            await prisma.employeePayrollRecord.findUniqueOrThrow({
              where: { organizationId_employeeUserId_month: key },
            });
          assert.deepEqual(snapshotIds(oldRecord.sourceSnapshot), [
            original.id,
          ]);
          const createdRecordAudit =
            await prisma.privatePayrollAudit.findFirstOrThrow({
              where: { ...key, action: "PAYROLL_RECORDED" },
            });
          assert.equal(createdRecordAudit.before, null);
          assert.equal(
            (createdRecordAudit.after as unknown as { version: number })
              .version,
            oldRecord.version,
          );

          const replacement = await createContract(
            users.provenance,
            "2026-12-01",
            "2300000",
            day("2026-12-02"),
            false,
          );
          const fresh = await read(users.provenance);
          assert.equal(
            fresh.preview.earnedSalary,
            recorded.preview.earnedSalary,
          );
          assert.notEqual(fresh.preview.sourceKey, recorded.preview.sourceKey);
          const auditCount = await prisma.privatePayrollAudit.count({
            where: key,
          });
          assert.equal((await post(recorded)).status, 409);
          const unchanged =
            await prisma.employeePayrollRecord.findUniqueOrThrow({
              where: { organizationId_employeeUserId_month: key },
            });
          assert.equal(unchanged.version, oldRecord.version);
          assert.deepEqual(snapshotIds(unchanged.sourceSnapshot), [
            original.id,
          ]);
          assert.equal(
            await prisma.privatePayrollAudit.count({ where: key }),
            auditCount,
          );
          const replaced = await dto(await post(fresh));
          assert.equal(replaced.record?.version, oldRecord.version + 1);
          assert.equal(
            replaced.record?.earnedSalary,
            recorded.record?.earnedSalary,
          );
          const newRecord =
            await prisma.employeePayrollRecord.findUniqueOrThrow({
              where: { organizationId_employeeUserId_month: key },
            });
          assert.deepEqual(snapshotIds(newRecord.sourceSnapshot), [
            replacement.id,
          ]);
          const audit = await prisma.privatePayrollAudit.findFirstOrThrow({
            where: { ...key, action: "PAYROLL_REPLACED" },
            orderBy: { createdAt: "desc" },
          });
          const beforeAudit = audit.before as unknown as {
            version: number;
            basis: Prisma.JsonValue;
          };
          assert.equal(beforeAudit.version, oldRecord.version);
          assert.equal(
            (audit.after as unknown as { version: number }).version,
            newRecord.version,
          );
          const previousBasis = beforeAudit.basis;
          assert.deepEqual(snapshotIds(previousBasis), [original.id]);
          const updatedBasis = (
            audit.after as unknown as { basis: Prisma.JsonValue }
          ).basis;
          assert.deepEqual(snapshotIds(updatedBasis), [replacement.id]);
        },
      );
    } finally {
      await prisma.privatePayrollAudit.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.employeePayrollRecord.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.employeePayrollSettings.deleteMany({
        where: { member: { organizationId: { in: [org, other] } } },
      });
      await prisma.organizationFinanceMonth.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.organizationFinancePlan.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.workforceRequest.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.workforcePolicy.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.workforceAudit.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.attendanceRecord.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.employmentContract.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.organizationMember.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.organization.deleteMany({
        where: { id: { in: [org, other] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
      await prisma.$disconnect();
    }
  },
);
