import { Prisma, prisma } from "@mgl/database";
import { wallNow } from "../workforce/calculation";
import { WorkforceError } from "../workforce/access";
import { displayName, member, type ContractScope } from "./access";
import { parseBaseShift, dayMs, dateKey, monthBounds } from "./calendar";
import { estimatePayroll } from "./payroll-calculation";
import { object } from "./terms";

const rateSelect = {
  id: true,
  employeeName: true,
  startsOn: true,
  endsOn: true,
  monthlySalary: true,
  terms: true,
} satisfies Prisma.EmploymentContractSelect;

export async function monthlyPayroll(
  scope: ContractScope,
  value: unknown,
  now = new Date(),
) {
  const { month, first, next, last } = monthBounds(value);
  const org = scope.organizationId,
    userId = scope.employeeId;
  const where = { organizationId: org, userId };
  const low = new Date(+first - 2 * dayMs),
    high = new Date(+next + 2 * dayMs);
  return prisma.$transaction(
    async (tx) => {
      const person = await member(tx, org, userId);
      if (!person) throw new WorkforceError(404, "Идэвхтэй ажилтан олдсонгүй.");
      const contracts = {
        organizationId: org,
        employeeUserId: userId,
        state: "ACCEPTED" as const,
      };
      const order: Prisma.EmploymentContractOrderByWithRelationInput[] = [
        { startsOn: "asc" },
        { employeeSignedAt: "asc" },
        { id: "asc" },
      ];
      const [
        prior,
        current,
        assignments,
        records,
        requests,
        policy,
        employment,
      ] = await Promise.all([
        tx.employmentContract.findFirst({
          where: { ...contracts, startsOn: { lt: first } },
          orderBy: [
            { startsOn: "desc" },
            { employeeSignedAt: "desc" },
            { id: "desc" },
          ],
          select: rateSelect,
        }),
        tx.employmentContract.findMany({
          where: { ...contracts, startsOn: { gte: first, lte: last } },
          orderBy: order,
          select: rateSelect,
        }),
        tx.workforceAssignment.findMany({
          where: { ...where, from: { lte: last }, to: { gte: low } },
          include: { shift: true },
          orderBy: [{ from: "asc" }, { id: "asc" }],
        }),
        tx.attendanceRecord.findMany({
          where: { ...where, clockIn: { gte: low, lt: high } },
          select: { id: true, userId: true, clockIn: true, clockOut: true },
          orderBy: { clockIn: "asc" },
        }),
        tx.workforceRequest.findMany({
          where: {
            ...where,
            kind: { in: ["LEAVE", "OVERTIME"] },
            state: "APPROVED",
            from: { lt: high },
            to: { gt: low },
          },
          orderBy: { from: "asc" },
        }),
        tx.workforcePolicy.findUnique({
          where: { organizationId: org },
          select: { timeZone: true, lateGraceMinutes: true },
        }),
        tx.organizationMember.findUniqueOrThrow({
          where: { id: person.id },
          select: { createdAt: true, employmentEndedAt: true },
        }),
      ]);
      const rates = (prior ? [prior, ...current] : current).map((r) => ({
        ...r,
        baseShift: parseBaseShift(object(r.terms).baseShift),
      }));
      const earliest = person.workforceProfile?.hiredAt ?? employment.createdAt;
      const joinedAt = new Date(
        Math.min(+earliest, ...rates.map((r) => +r.startsOn)),
      ).toISOString();
      const report = estimatePayroll({
        month,
        timeZone: policy?.timeZone ?? "Asia/Ulaanbaatar",
        lateGraceMinutes: policy?.lateGraceMinutes ?? 0,
        now,
        employee: {
          userId,
          name: person.workforceDisplayName ?? "",
          department: "",
          active: true,
          joinedAt,
          employmentEndedAt: employment.employmentEndedAt
            ? dateKey(employment.employmentEndedAt)
            : null,
        },
        rates,
        shifts: assignments.map((a) => a.shift),
        assignments: assignments.map((a) => ({
          ...a,
          from: dateKey(a.from),
          to: dateKey(a.to),
        })),
        records: records.map((r) => ({
          ...r,
          clockIn: r.clockIn.toISOString(),
          clockOut: r.clockOut?.toISOString() ?? null,
        })),
        leaves: requests
          .filter((r) => r.kind === "LEAVE")
          .map((r) => ({
            ...r,
            note: scope.manage || scope.self ? r.note : "",
          })),
        overtime: requests
          .filter((r) => r.kind === "OVERTIME")
          .map((r) => ({
            userId,
            kind: "OVERTIME",
            state: "APPROVED",
            from: r.from.toISOString(),
            to: r.to.toISOString(),
          })),
      });
      const latest =
        report.estimate === null
          ? await tx.employmentContract.findFirst({
              where: scope.where,
              orderBy: { createdAt: "desc" },
              select: { id: true, state: true, startsOn: true, endsOn: true },
            })
          : null;
      const contractMessage =
        latest?.state === "DRAFT"
          ? "Гэрээ ноорог байна. Ажил олгогч болон ажилтан баталгаажуулсны дараа цалин бодогдоно."
          : latest?.state === "AWAITING_EMPLOYEE"
            ? "Ажилтны баталгаажуулалт хүлээгдэж байна. Гэрээг нээж хянаад баталгаажуулна уу."
            : latest?.state === "ACCEPTED"
              ? "Сонгосон сард гэрээ хүчинтэй эсэх болон гэрээний ажлын хуваарийг шалгана уу."
              : "Хүчинтэй, хоёр тал баталгаажуулсан хөдөлмөрийн гэрээ шаардлагатай.";
      return {
        ...report,
        contractMessage: report.estimate === null ? contractMessage : null,
        contractId: latest?.id ?? null,
        employeeName:
          displayName(person) ||
          rates[rates.length - 1]?.employeeName ||
          person.user.email ||
          "Ажилтан",
        organizationName: person.organization.name,
        canClassifyLeave: scope.manage,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function todayCounter(scope: ContractScope) {
  const now = new Date();
  const [policy, punch, contract] = await Promise.all([
    prisma.workforcePolicy.findUnique({
      where: { organizationId: scope.organizationId },
      select: { timeZone: true },
    }),
    prisma.attendanceRecord.findFirst({
      where: {
        organizationId: scope.organizationId,
        userId: scope.employeeId,
        clockIn: { gte: new Date(+now - 3 * dayMs), lte: now },
      },
      select: { id: true },
    }),
    prisma.employmentContract.findFirst({
      where: {
        organizationId: scope.organizationId,
        employeeUserId: scope.employeeId,
        state: "ACCEPTED",
      },
      select: { id: true },
    }),
  ]);
  if (!punch || !contract) return { counter: null };
  const local = wallNow(policy?.timeZone ?? "Asia/Ulaanbaatar", now);
  const current = await monthlyPayroll(scope, dateKey(local).slice(0, 7), now);
  if (current.counter || local.getUTCDate() !== 1)
    return { counter: current.counter };
  // An overnight shift is paid against the month in which it began.
  const previous = await monthlyPayroll(
    scope,
    dateKey(new Date(+local - dayMs)).slice(0, 7),
    now,
  );
  return { counter: previous.counter };
}
