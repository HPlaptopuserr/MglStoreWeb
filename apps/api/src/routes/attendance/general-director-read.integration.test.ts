import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import attendanceRoutes from "./attendance.routes";
import membersRoutes from "../business/org-members.routes";
import { workforceRoutes } from "../workforce";

const safe = (() => {
  try {
    const value = process.env.ATTENDANCE_READ_TEST_DATABASE_URL ?? "";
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
type StaffRow = {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string | null;
  avatarUrl: string | null;
  role: string;
  roleLabel: string;
  department: string | null;
  jobTitle: string | null;
  isActive: boolean;
  createdAt: string;
};
type HistoryRow = { id: string; userId: string; organizationId: string };
type Today = { members: Array<{ userId: string }> };
type Report = { rows: Array<{ userId: string }> };

test(
  "general director and explicit attendance readers get a scoped basic roster and peer history without management grants",
  { skip: !safe },
  async (t) => {
    const ids = {
      org: randomUUID(),
      other: randomUUID(),
      owner: randomUUID(),
      admin: randomUUID(),
      director: randomUUID(),
      staff: randomUUID(),
      reader: randomUUID(),
      inactive: randomUUID(),
      outsider: randomUUID(),
    };
    const users = [
      ids.owner,
      ids.admin,
      ids.director,
      ids.staff,
      ids.reader,
      ids.inactive,
      ids.outsider,
    ];
    const organizations = [ids.org, ids.other];
    const sign = (
      userId: string,
      organizationId = ids.org,
      orgRole = "STAFF",
    ) =>
      jwt.sign(
        { userId, role: "USER", organizationId, orgRole },
        process.env.JWT_SECRET || "dev-secret-change-me",
      );
    const directorToken = sign(ids.director, ids.org, "GENERAL_DIRECTOR");
    const app = express();
    app.use(express.json());
    app.use("/api", attendanceRoutes, membersRoutes, workforceRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api`;
    const request = (
      path: string,
      token = directorToken,
      method = "GET",
      body?: unknown,
    ) =>
      fetch(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const directory = `/org/members?organizationId=${ids.org}`;
    const history = (userId: string) =>
      `/attendance/history?organizationId=${ids.org}&userId=${userId}&from=2026-12-23T00:00:00Z&to=2026-12-23T23:59:59Z`;
    const today = `/attendance/team/today?organizationId=${ids.org}&date=2026-12-23`;
    const report = `/attendance/team/report?organizationId=${ids.org}&from=2026-12-23T00:00:00Z&to=2026-12-23T23:59:59Z`;
    try {
      await prisma.user.createMany({
        data: users.map((id) => ({ id, email: `${id}@director-read.invalid` })),
      });
      await prisma.organization.createMany({
        data: organizations.map((id) => ({
          id,
          name: id,
          slug: `director-read-${id}`,
          taxId: randomUUID(),
          status: "ACTIVE",
          businessAttendanceEnabled: true,
        })),
      });
      await prisma.organizationMember.createMany({
        data: [
          { userId: ids.owner, organizationId: ids.org, role: "OWNER" },
          { userId: ids.admin, organizationId: ids.org, role: "ADMIN" },
          {
            userId: ids.director,
            organizationId: ids.org,
            role: "GENERAL_DIRECTOR",
          },
          {
            userId: ids.staff,
            organizationId: ids.org,
            role: "STAFF",
            department: "Оффис",
          },
          {
            userId: ids.reader,
            organizationId: ids.org,
            role: "STAFF",
            capabilities: ["WORKFORCE_ATTENDANCE_VIEW"],
          },
          {
            userId: ids.inactive,
            organizationId: ids.org,
            role: "STAFF",
            isActive: false,
          },
          { userId: ids.outsider, organizationId: ids.other, role: "STAFF" },
          { userId: ids.director, organizationId: ids.other, role: "OWNER" },
        ],
      });
      const target = await prisma.organizationMember.findUniqueOrThrow({
        where: {
          userId_organizationId: { userId: ids.staff, organizationId: ids.org },
        },
      });
      const inactive = await prisma.organizationMember.findUniqueOrThrow({
        where: {
          userId_organizationId: {
            userId: ids.inactive,
            organizationId: ids.org,
          },
        },
      });
      await prisma.workforceEmployeeProfile.create({
        data: {
          memberId: target.id,
          fullName: "Оффисын ажилтан",
          email: "office@director-read.invalid",
          phone: "99112233",
          jobTitle: "Нягтлан",
          registerNumber: "PRIVATE REGISTER",
          payrollBankName: "PRIVATE BANK",
          payrollAccountNumber: "PRIVATE ACCOUNT",
          notes: "PRIVATE NOTES",
        },
      });
      await prisma.attendanceRecord.createMany({
        data: [
          {
            userId: ids.staff,
            organizationId: ids.org,
            clockIn: new Date("2026-12-23T09:00:00Z"),
            clockOut: new Date("2026-12-23T18:00:00Z"),
            clockInMethod: "PIN",
            totalMinutes: 540,
          },
          {
            userId: ids.inactive,
            organizationId: ids.org,
            clockIn: new Date("2026-12-23T08:00:00Z"),
            clockOut: new Date("2026-12-23T17:00:00Z"),
            clockInMethod: "PIN",
            totalMinutes: 540,
          },
          {
            userId: ids.outsider,
            organizationId: ids.other,
            clockIn: new Date("2026-12-23T09:00:00Z"),
            clockInMethod: "PIN",
          },
        ],
      });

      await t.test(
        "directory contains basic company profile fields and historical inactive members, never private fields",
        async () => {
          const response = await request(directory);
          assert.equal(response.status, 200);
          assert.equal(
            response.headers.get("Cache-Control"),
            "private, no-store",
          );
          const rows = (await response.json()) as StaffRow[];
          assert.equal(rows.length, 6);
          assert.equal(
            rows.some((row) => row.userId === ids.outsider),
            false,
          );
          assert.equal(
            rows.find((row) => row.userId === ids.inactive)?.isActive,
            false,
          );
          const row = rows.find((item) => item.userId === ids.staff);
          assert.ok(row);
          assert.equal(row.fullName, "Оффисын ажилтан");
          assert.equal(row.jobTitle, "Нягтлан");
          assert.equal(row.phone, "99112233");
          assert.equal(row.email, "office@director-read.invalid");
          assert.deepEqual(
            Object.keys(row).sort(),
            [
              "id",
              "userId",
              "email",
              "fullName",
              "phone",
              "avatarUrl",
              "role",
              "roleLabel",
              "department",
              "jobTitle",
              "isActive",
              "createdAt",
            ].sort(),
          );
          assert.equal(JSON.stringify(rows).includes("PRIVATE"), false);
          const member = await prisma.organizationMember.findUniqueOrThrow({
            where: {
              userId_organizationId: {
                userId: ids.director,
                organizationId: ids.org,
              },
            },
          });
          assert.deepEqual(
            member.capabilities,
            [],
            "reading must not persist new capability grants",
          );
        },
      );
      await t.test(
        "actual team today, report and peer history include other employees only in the selected company",
        async () => {
          const response = await request(history(ids.staff));
          assert.equal(response.status, 200);
          const rows = (await response.json()) as HistoryRow[];
          assert.equal(rows.length, 1);
          assert.equal(rows[0].userId, ids.staff);
          assert.equal(rows[0].organizationId, ids.org);
          const inactiveResponse = await request(history(ids.inactive));
          assert.equal(inactiveResponse.status, 200);
          assert.equal(
            ((await inactiveResponse.json()) as HistoryRow[])[0].userId,
            ids.inactive,
          );
          assert.equal((await request(history(ids.outsider))).status, 403);
          const teamResponse = await request(today);
          assert.equal(teamResponse.status, 200);
          const team = (await teamResponse.json()) as Today;
          assert.equal(
            team.members.some((member) => member.userId === ids.staff),
            true,
          );
          assert.equal(
            team.members.some((member) => member.userId === ids.outsider),
            false,
          );
          const reportResponse = await request(report);
          assert.equal(reportResponse.status, 200);
          const data = (await reportResponse.json()) as Report;
          assert.equal(
            data.rows.some((row) => row.userId === ids.staff),
            true,
          );
          assert.equal(
            data.rows.some((row) => row.userId === ids.outsider),
            false,
          );
          await prisma.organizationMember.update({
            where: { id: inactive.id },
            data: { deletedAt: new Date() },
          });
          assert.equal((await request(history(ids.inactive))).status, 403);
          const visible = (await (
            await request(directory)
          ).json()) as StaffRow[];
          assert.equal(
            visible.some((member) => member.userId === ids.inactive),
            false,
          );
          await prisma.organizationMember.update({
            where: { id: inactive.id },
            data: { deletedAt: null },
          });
        },
      );
      await t.test(
        "unprivileged staff stay self-only while existing attendance-capability readers receive the sanitized roster",
        async () => {
          const staff = sign(ids.staff);
          assert.equal((await request(directory, staff)).status, 403);
          assert.equal((await request(history(ids.reader), staff)).status, 403);
          assert.equal((await request(today, staff)).status, 403);
          assert.equal((await request(report, staff)).status, 403);
          assert.equal((await request(history(ids.staff), staff)).status, 200);
          const reader = sign(ids.reader);
          const response = await request(directory, reader);
          assert.equal(response.status, 200);
          const rows = (await response.json()) as StaffRow[];
          assert.equal("performance" in rows[0], false);
          assert.equal("capabilities" in rows[0], false);
          assert.equal((await request(history(ids.staff), reader)).status, 200);
          await prisma.organizationMember.updateMany({
            where: { organizationId: ids.org, userId: ids.reader },
            data: { capabilities: [] },
          });
          assert.equal((await request(directory, reader)).status, 403);
          assert.equal((await request(history(ids.staff), reader)).status, 403);
          await prisma.organizationMember.updateMany({
            where: { organizationId: ids.org, userId: ids.reader },
            data: { capabilities: ["WORKFORCE_ATTENDANCE_VIEW"] },
          });
        },
      );
      await t.test(
        "selected organization mismatch and foreign membership remain forbidden",
        async () => {
          assert.equal(
            (await request(`/org/members?organizationId=${ids.other}`)).status,
            403,
          );
          assert.equal(
            (
              await request(
                directory,
                sign(ids.director, ids.other, "GENERAL_DIRECTOR"),
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                history(ids.staff),
                sign(ids.director, ids.other, "GENERAL_DIRECTOR"),
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                `/attendance/history?organizationId=${ids.other}&userId=${ids.staff}`,
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                `/attendance/team/today?organizationId=${ids.other}`,
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                `/attendance/team/report?organizationId=${ids.other}&from=2026-12-23&to=2026-12-23`,
              )
            ).status,
            403,
          );
        },
      );
      await t.test(
        "an explicit organization switch retains the existing owner DTO without leaking it into a selected director context",
        async () => {
          const response = await request(
            `/org/members?organizationId=${ids.other}`,
            sign(ids.director, ids.other, "OWNER"),
          );
          assert.equal(response.status, 200);
          const rows = (await response.json()) as Array<
            Record<string, unknown>
          >;
          assert.equal("capabilities" in rows[0], true);
          assert.equal(
            (await request(`/org/members?organizationId=${ids.other}`)).status,
            403,
          );
          assert.equal(
            (await request(directory, sign(ids.director, ids.other, "OWNER")))
              .status,
            403,
          );
        },
      );
      await t.test(
        "general director receives no member-management, attendance-management or export authority",
        async () => {
          assert.equal(
            (
              await request("/attendance/zones", directorToken, "POST", {
                name: "Forbidden",
                lat: 47,
                lng: 106,
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                `/org/members/${target.id}`,
                directorToken,
                "PATCH",
                { department: "Forbidden" },
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                `/org/members/${target.id}/role`,
                directorToken,
                "PATCH",
                { role: "VIEWER" },
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                `/org/members/${target.id}/toggle`,
                directorToken,
                "PATCH",
                {},
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                `/org/members/${target.id}`,
                directorToken,
                "DELETE",
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request("/org/members", directorToken, "POST", {
                organizationId: ids.org,
                fullName: "Forbidden",
                role: "STAFF",
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await request(
                `/workforce/export?organizationId=${ids.org}&from=2026-12-23&to=2026-12-23`,
              )
            ).status,
            403,
          );
          const unchanged = await prisma.organizationMember.findUniqueOrThrow({
            where: { id: target.id },
          });
          assert.equal(unchanged.department, "Оффис");
          assert.equal(unchanged.role, "STAFF");
          assert.equal(unchanged.isActive, true);
        },
      );
      await t.test(
        "attendance service disable blocks team reads but retains independent director basic directory and own history",
        async () => {
          await prisma.organization.update({
            where: { id: ids.org },
            data: { businessAttendanceEnabled: false },
          });
          assert.equal((await request(directory)).status, 200);
          assert.equal(
            (await request(directory, sign(ids.reader))).status,
            403,
          );
          assert.equal((await request(history(ids.staff))).status, 403);
          assert.equal((await request(today)).status, 403);
          assert.equal((await request(report)).status, 403);
          assert.equal(
            (await request(history(ids.staff), sign(ids.staff))).status,
            200,
          );
          await prisma.organization.update({
            where: { id: ids.org },
            data: { businessAttendanceEnabled: true },
          });
        },
      );
      await t.test(
        "revocation, deletion, inactive users and deleted organizations override a cached director token",
        async () => {
          const where = {
            userId_organizationId: {
              userId: ids.director,
              organizationId: ids.org,
            },
          };
          const denied = async () => {
            for (const path of [directory, history(ids.staff), today, report])
              assert.equal((await request(path)).status, 403, path);
          };
          await prisma.organizationMember.update({
            where,
            data: { role: "STAFF" },
          });
          await denied();
          await prisma.organizationMember.update({
            where,
            data: { role: "GENERAL_DIRECTOR", isActive: false },
          });
          await denied();
          await prisma.organizationMember.update({
            where,
            data: { isActive: true, deletedAt: new Date() },
          });
          await denied();
          await prisma.organizationMember.update({
            where,
            data: { deletedAt: null },
          });
          await prisma.user.update({
            where: { id: ids.director },
            data: { isActive: false },
          });
          await denied();
          await prisma.user.update({
            where: { id: ids.director },
            data: { isActive: true, deletedAt: new Date() },
          });
          await denied();
          await prisma.user.update({
            where: { id: ids.director },
            data: { deletedAt: null },
          });
          await prisma.organization.update({
            where: { id: ids.org },
            data: { deletedAt: new Date() },
          });
          await denied();
          await prisma.organization.update({
            where: { id: ids.org },
            data: { deletedAt: null },
          });
          assert.equal((await request(directory)).status, 200);
        },
      );
      await t.test(
        "existing owner and admin member-management DTOs are retained",
        async () => {
          for (const user of [ids.owner, ids.admin]) {
            const response = await request(directory, sign(user));
            assert.equal(response.status, 200);
            const rows = (await response.json()) as Array<
              Record<string, unknown>
            >;
            assert.equal("capabilities" in rows[0], true);
            assert.equal("performance" in rows[0], true);
          }
        },
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await prisma.attendanceRecord.deleteMany({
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
