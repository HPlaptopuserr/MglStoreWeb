import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import JSZip from "jszip";
import { prisma } from "@mgl/database";
import { employmentContractsRoutes } from "./employment-contracts.routes";
import { defaultShift } from "../../services/employment/calendar";

const url = process.env.EMPLOYMENT_TEST_DATABASE_URL;
const local =
  url &&
  url === process.env.DATABASE_URL &&
  new URL(url).hostname === "localhost" &&
  new URL(url).pathname.endsWith("_test");
type Detail = {
  id: string;
  contentHash: string;
  paragraphs: string[];
  state: string;
  startsOn: string;
  createdAt: string;
  employerSignedAt: string | null;
  employeeSignedAt: string | null;
  monthlyBonus: { amountMnt: string; condition: string };
};
const fields = {
  employeeName: "Б. Ажилтан",
  employeeAddress: "Сүхбаатар дүүрэг",
  employeePhone: "",
  representativeName: "Д. Удирдлага",
  representativeTitle: "Захирал",
  place: "Улаанбаатар",
  workplace: "Төв оффис",
  workAddress: "Улаанбаатар, 1-р хороо",
  jobTitle: "Нягтлан бодогч",
  duties: "Санхүү & бүртгэл <хяналт>",
  conditions: "Оффисын хэвийн нөхцөл",
  schedule: "Тохирсон цагийн дагуу ажиллана.",
  paySchedule: "Сар бүрийн 10, 25-нд.",
};
test(
  "employment issue, employee consent, private copies and preliminary payroll",
  { skip: !local },
  async (t) => {
    const owner = randomUUID(),
      worker = randomUUID(),
      peer = randomUUID(),
      director = randomUUID(),
      org = randomUUID(),
      second = randomUUID();
    const users = [owner, worker, peer, director],
      orgs = [org, second];
    const server = express()
      .use(express.json(), employmentContractsRoutes)
      .listen(0, "127.0.0.1");
    await once(server, "listening");
    const base =
      "http://127.0.0.1:" +
      (server.address() as AddressInfo).port +
      "/business/organizations/";
    const call = (
      actor: string | null,
      method: string,
      route = "",
      body?: object,
      target = worker,
      orgPath = org,
      tokenOrg = org,
    ) =>
      fetch(
        base + orgPath + "/members/" + target + "/employment-contracts" + route,
        {
          method,
          headers: {
            "content-type": "application/json",
            ...(actor
              ? {
                  authorization:
                    "Bearer " +
                    jwt.sign(
                      { userId: actor, role: "USER", organizationId: tokenOrg },
                      process.env.JWT_SECRET || "dev-secret-change-me",
                    ),
                }
              : {}),
          },
          body: body && JSON.stringify(body),
        },
      );
    async function detail(response: Response, status = 200): Promise<Detail> {
      const result = await response.text();
      assert.equal(response.status, status, result.slice(0, 250));
      return JSON.parse(result) as Detail;
    }
    const body = {
      requestKey: randomUUID(),
      kind: "INDEFINITE",
      startsOn: "2026-05-01",
      monthlySalary: "3000000",
      monthlyBonus: { amountMnt: "300000", condition: "Сарын үр дүнг хянаж олгоно." },
      fields,
      baseShift: defaultShift,
    };
    const ink = [
      [
        [40, 690],
        [210, 150],
        [310, 610],
        [480, 350],
        [680, 440],
        [850, 120],
      ],
    ];
    const sign = (row: Detail, action: string) => ({
      action,
      agreed: true,
      contentHash: row.contentHash,
      signature: ink,
    });
    const save = async (name: string, buffer: Buffer) => {
      if (process.env.EMPLOYMENT_SAMPLE_DIR)
        await writeFile(
          path.join(process.env.EMPLOYMENT_SAMPLE_DIR, name),
          buffer,
        );
    };
    try {
      await prisma.user.createMany({
        data: users.map((id) => ({
          id,
          email: id + "@employment.invalid",
          passwordHash: "unused",
        })),
      });
      for (const id of orgs)
        await prisma.organization.create({
          data: {
            id,
            slug: id,
            name: id === org ? "Жишээ & Түнш ХХК" : "Бусад ХХК",
            taxId: id,
            status: "ACTIVE",
          },
        });
      await prisma.organizationMember.createMany({
        data: [
          { userId: owner, organizationId: org, role: "OWNER" },
          { userId: owner, organizationId: second, role: "OWNER" },
          { userId: worker, organizationId: org, role: "STAFF" },
          { userId: worker, organizationId: second, role: "STAFF" },
          { userId: peer, organizationId: org, role: "STAFF" },
          { userId: director, organizationId: org, role: "GENERAL_DIRECTOR" },
        ],
      });
      let draft = await detail(await call(owner, "POST", "", body), 201);
      await t.test(
        "backfilled draft is idempotent and accessible only to employers in its actual company",
        async () => {
          assert.equal(draft.startsOn, "2026-05-01");
          assert.ok(Math.abs(Date.now() - Date.parse(draft.createdAt)) < 30000);
          assert.equal(
            (await detail(await call(owner, "POST", "", body))).id,
            draft.id,
          );
          assert.equal(
            (
              await call(owner, "POST", "", {
                ...body,
                requestKey: randomUUID(),
              })
            ).status,
            409,
          );
          assert.equal((await call(null, "GET")).status, 401);
          assert.equal((await call(peer, "GET", "/" + draft.id)).status, 403);
          assert.equal((await call(worker, "GET", "/" + draft.id)).status, 404);
          assert.equal(
            (
              await call(
                owner,
                "GET",
                "/" + draft.id,
                undefined,
                worker,
                second,
                org,
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await call(
                owner,
                "GET",
                "/" + draft.id,
                undefined,
                worker,
                second,
                second,
              )
            ).status,
            404,
          );
          assert.equal(
            (await call(director, "GET", "/" + draft.id)).status,
            403,
          );
          assert.deepEqual(
            (
              (await (await call(worker, "GET")).json()) as {
                contracts: unknown[];
              }
            ).contracts,
            [],
          );
          assert.equal(
            (await call(owner, "POST", "", body, owner)).status,
            403,
          );
          assert.ok(
            draft.paragraphs.join("\n").includes("Санхүү & бүртгэл <хяналт>"),
          );
        },
      );
      await t.test("structured monthly bonus survives an older draft editor that omits the new field", async () => {
        assert.deepEqual(draft.monthlyBonus, { amountMnt: "300000.00", condition: body.monthlyBonus.condition });
        const legacyBody = Object.fromEntries(Object.entries(body).filter(([key]) => key !== "monthlyBonus"));
        draft = await detail(await call(owner, "PATCH", "/" + draft.id, { ...legacyBody, contentHash: draft.contentHash }));
        assert.equal(draft.monthlyBonus.amountMnt, "300000.00");
        assert.ok(draft.paragraphs.some((line) => line.includes("300000.00 төгрөг") && line.includes(body.monthlyBonus.condition)));
      });
      await t.test(
        "changing a draft invalidates previous consent, both account holders must read and sign",
        async () => {
          const original = draft;
          draft = await detail(
            await call(owner, "PATCH", "/" + draft.id, {
              ...body,
              fields: {
                ...fields,
                duties: fields.duties + " болон тайлан гаргах.",
              },
              contentHash: draft.contentHash,
            }),
          );
          assert.notEqual(draft.contentHash, original.contentHash);
          const route = "/" + draft.id + "/decision";
          assert.equal(
            (await call(owner, "POST", route, sign(original, "employerSign")))
              .status,
            409,
          );
          assert.equal(
            (
              await call(owner, "POST", route, {
                ...sign(draft, "employerSign"),
                agreed: false,
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await call(owner, "POST", route, {
                ...sign(draft, "employerSign"),
                signature: [],
              })
            ).status,
            400,
          );
          const offered = await detail(
            await call(owner, "POST", route, sign(draft, "employerSign")),
          );
          assert.equal(offered.state, "AWAITING_EMPLOYEE");
          assert.ok(offered.employerSignedAt);
          assert.equal(
            (await call(owner, "POST", route, sign(draft, "employeeSign")))
              .status,
            403,
          );
          assert.equal(
            (await call(worker, "GET", "/" + draft.id + "/file/pdf")).status,
            404,
          );
          assert.equal(
            (
              await call(owner, "PATCH", "/" + draft.id, {
                ...body,
                contentHash: draft.contentHash,
              })
            ).status,
            404,
          );
          const signed = await detail(
            await call(worker, "POST", route, sign(draft, "employeeSign")),
          );
          assert.equal(signed.state, "ACCEPTED");
          assert.ok(signed.employeeSignedAt);
          assert.equal((await call(owner, "PATCH", "/" + draft.id, {
            ...body, contentHash: signed.contentHash,
            monthlyBonus: { amountMnt: "999999", condition: "Шинэ нөхцөл" },
          })).status, 404);
          const unchanged = await detail(await call(owner, "GET", "/" + draft.id));
          assert.deepEqual(unchanged.monthlyBonus, signed.monthlyBonus);
          const repeated = await detail(
            await call(worker, "POST", route, sign(draft, "employeeSign")),
          );
          assert.deepEqual(repeated, signed);
          for (const key of [
            "closedById",
            "employerSignature",
            "employeeSignature",
            "terms",
            "signedPdf",
            "document",
          ])
            assert.ok(!(key in repeated));
          assert.equal(
            (await call(owner, "POST", route, sign(draft, "withdraw"))).status,
            409,
          );
          const word = await call(worker, "GET", "/" + draft.id + "/file/docx");
          assert.equal(word.headers.get("cache-control"), "private, no-store");
          const bytes = Buffer.from(await word.arrayBuffer()),
            zip = await JSZip.loadAsync(bytes);
          const xml = await zip.file("word/document.xml")!.async("string");
          assert.ok(xml.includes("Жишээ &amp; Түнш"));
          assert.ok(!xml.includes("{{"));
          assert.ok(!signed.paragraphs.some((p) => p.startsWith("2.3.")));
          await save("indefinite.docx", bytes);
          const pdf = Buffer.from(
            await (
              await call(worker, "GET", "/" + draft.id + "/file/pdf")
            ).arrayBuffer(),
          );
          assert.ok(pdf.length > 12000);
          assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
          await save("accepted.pdf", pdf);
          assert.equal(
            (await call(peer, "GET", "/" + draft.id + "/file/pdf")).status,
            403,
          );
        },
      );
      await t.test(
        "scoped payroll reads actual time and separately classified leave; no ledger action",
        async () => {
          await prisma.attendanceRecord.create({
            data: {
              userId: worker,
              organizationId: org,
              clockInMethod: "PIN",
              clockIn: new Date("2026-05-01T10:00:00+08:00"),
              clockOut: new Date("2026-05-01T18:00:00+08:00"),
            },
          });
          const leave = await prisma.workforceRequest.create({
            data: {
              userId: worker,
              organizationId: org,
              kind: "LEAVE",
              state: "APPROVED",
              from: new Date("2026-05-04T09:00:00+08:00"),
              to: new Date("2026-05-04T18:00:00+08:00"),
              note: "Өмнөх чөлөө",
            },
          });
          const get = async (who: string) => {
            const res = await call(who, "GET", "/payroll?month=2026-05");
            assert.equal(res.status, 200);
            return (await res.json()) as {
              estimate: string;
              days: {
                clockInLocal: string | null;
                workedMinutes: number;
                amount: string | null;
                leaves: { note: string }[];
              }[];
              totals: {
                scheduledDays: number;
                reviewLeaveMinutes: number;
                paidLeaveMinutes: number;
              };
              canClassifyLeave: boolean;
            };
          };
          const current = await get(worker);
          assert.ok(
            "employeeName" in current &&
              current.employeeName === fields.employeeName,
          );
          assert.ok(
            "organizationName" in current &&
              current.organizationName === "Жишээ & Түнш ХХК",
          );
          assert.equal(current.estimate, "125000");
          assert.equal(current.totals.scheduledDays, 21);
          assert.equal(current.days[0].workedMinutes, 420);
          assert.equal(current.days[0].clockInLocal, "10:00");
          assert.equal(current.totals.reviewLeaveMinutes, 480);
          assert.equal(current.canClassifyLeave, false);
          assert.equal((await get(director)).days[3].leaves[0].note, "");
          assert.equal(
            (await call(peer, "GET", "/payroll?month=2026-05")).status,
            403,
          );
          assert.equal((await call(peer, "GET", "/payroll/today")).status, 403);
          assert.equal(
            (await call(worker, "GET", "/payroll/today")).status,
            200,
          );
          const route = "/payroll/leaves/" + leave.id;
          const classify = {
            category: "ANNUAL",
            pay: "PAID",
            previousCategory: null,
            previousPay: null,
          };
          assert.equal(
            (await call(worker, "PATCH", route, classify)).status,
            403,
          );
          assert.equal(
            (await call(director, "PATCH", route, classify)).status,
            403,
          );
          assert.equal(
            (await call(owner, "PATCH", route, classify)).status,
            204,
          );
          assert.equal(
            (await call(owner, "PATCH", route, classify)).status,
            204,
          );
          assert.equal(
            (await call(owner, "PATCH", route, { ...classify, pay: "UNPAID" }))
              .status,
            409,
          );
          const updated = await get(worker);
          assert.equal(updated.estimate, "267857");
          assert.equal(updated.totals.paidLeaveMinutes, 480);
          assert.equal(
            (await call(worker, "GET", "/payroll?month=2026-13")).status,
            400,
          );
        },
      );
      await t.test(
        "trial contract has real period, and concurrent withdrawal and acceptance only make one decision",
        async () => {
          const trial = {
            ...body,
            kind: "PROBATION",
            requestKey: randomUUID(),
            startsOn: "2026-06-01",
            endsOn: "2026-08-31",
          };
          assert.equal(
            (await call(owner, "POST", "", { ...trial, endsOn: "2026-10-03" }))
              .status,
            400,
          );
          const row = await detail(await call(owner, "POST", "", trial), 201);
          assert.ok(row.paragraphs.some((p) => p.startsWith("2.3.")));
          await save(
            "probation.docx",
            Buffer.from(
              await (
                await call(owner, "GET", "/" + row.id + "/file/docx")
              ).arrayBuffer(),
            ),
          );
          const path = "/" + row.id + "/decision";
          await detail(
            await call(owner, "POST", path, sign(row, "employerSign")),
          );
          const outcomes = await Promise.all([
            call(owner, "POST", path, sign(row, "withdraw")),
            call(worker, "POST", path, sign(row, "employeeSign")),
          ]);
          assert.deepEqual(outcomes.map((v) => v.status).sort(), [200, 409]);
          const final = await detail(await call(owner, "GET", "/" + row.id));
          assert.ok(["ACCEPTED", "WITHDRAWN"].includes(final.state));
        },
      );
    } finally {
      server.close();
      await once(server, "close");
      await prisma.attendanceRecord.deleteMany({
        where: { organizationId: { in: orgs } },
      });
      await prisma.organizationMember.deleteMany({
        where: { organizationId: { in: orgs } },
      });
      await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    }
  },
);
