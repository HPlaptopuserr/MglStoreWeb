import { prisma, type Prisma } from "@mgl/database";
import { groupTaskAccess } from "../organization-groups/task-access";
import { allowedCompanies, lockGroup } from "../organization-groups/access";
import { membership } from "./access";
import { scheduleAccess, activeMember } from "./access";
import { canManageOrganizationTasks } from "../task-assignment-policy";
import { instant } from "./policy";
import { GroupError } from "../organization-groups/policy";
import { wallNow, wallToInstant } from "../workforce/calculation";

export function canSeePlanContent(
  visibility: string,
  participant: boolean,
  manager: boolean,
  external: boolean,
  requestedWork: boolean,
) {
  if (participant) return true;
  if (requestedWork || visibility === "PRIVATE") return false;
  return (
    visibility === "ORGANIZATION" ||
    (!external && manager && visibility === "LEGACY")
  );
}
function calendarRange(from: unknown, to: unknown) {
  const start = instant(from),
    end = instant(to);
  if (+end <= +start || +end - +start > 42 * 86400_000)
    throw new GroupError(400, "42 хүртэл өдрийн хуваарь сонгоно уу.");
  return { start, end };
}
function incomingPendingCount(
  db: Prisma.TransactionClient,
  recipientId: string,
  recipientOrganizationId: string,
) {
  return db.scheduleRequest.count({
    where: { recipientOrganizationId, recipientId, status: "PENDING" },
  });
}

export async function calendar(
  actorId: string,
  ownOrganizationId: string,
  organizationId: string,
  from: unknown,
  to: unknown,
  groupId?: string,
) {
  const { start, end } = calendarRange(from, to);
  return prisma.$transaction(
    async (db) => {
      const snapshot = await calendarSnapshot(
        db,
        actorId,
        ownOrganizationId,
        organizationId,
        start,
        end,
        groupId,
      );
      return {
        ...snapshot,
        incomingPendingCount: await incomingPendingCount(
          db,
          actorId,
          ownOrganizationId,
        ),
      };
    },
    { timeout: 15_000 },
  );
}
async function calendarSnapshot(
  db: Prisma.TransactionClient,
  actorId: string,
  ownOrganizationId: string,
  organizationId: string,
  start: Date,
  end: Date,
  groupId?: string,
) {
  const share = await scheduleAccess(
    db,
    actorId,
    ownOrganizationId,
    organizationId,
    groupId,
  );
  const external = ownOrganizationId !== organizationId;
  const caller = external
    ? null
    : await db.organizationMember.findFirst({
        where: { ...activeMember, organizationId, userId: actorId },
      });
  const manager = !!caller && canManageOrganizationTasks(caller.role);
  const people = await db.organizationMember.findMany({
    where: { ...activeMember, organizationId },
    select: {
      userId: true,
      role: true,
      department: true,
      workforceDisplayName: true,
      workforceProfile: { select: { jobTitle: true, fullName: true } },
      user: { select: { profile: { select: { fullName: true } } } },
    },
    orderBy: { userId: "asc" },
    take: 501,
  });
  if (people.length > 500)
    throw new GroupError(
      422,
      "Ажилтны жагсаалт их байна. Хуваарийн хүрээг багасгана уу.",
    );
  const tasks = await db.organizationTask.findMany({
    where: {
      organizationId,
      deletedAt: null,
      ...(share ? { createdAt: { gte: share.joinedAt } } : {}),
      OR: [
        {
          workingSlots: {
            some: { startAt: { lt: end }, endAt: { gt: start } },
          },
        },
        { dueAt: { gte: start, lt: end } },
        { plannedStartAt: { lt: end }, dueAt: { gte: start } },
      ],
    },
    include: { assignees: true, workingSlots: true, scheduleRequest: true },
    take: 2001,
  });
  if (tasks.length > 2000)
    throw new GroupError(
      422,
      "Хуваарийн хэмжээ их байна. Огнооны хүрээг багасгана уу.",
    );
  // Work hours and leave require the existing attendance-sharing permission.
  let attendance = !external;
  if (external && groupId) {
    try {
      await groupTaskAccess(
        db,
        actorId,
        groupId,
        organizationId,
        "ATTENDANCE_VIEW",
      );
      attendance = true;
    } catch (e: unknown) {
      if (!(e instanceof GroupError)) throw e;
    }
  }
  const shifts = attendance
    ? await db.workforceAssignment.findMany({
        where: { organizationId, from: { lt: end }, to: { gte: start } },
        include: { shift: true },
        take: 2001,
      })
    : [];
  const leaves = attendance
    ? await db.workforceRequest.findMany({
        where: {
          organizationId,
          kind: "LEAVE",
          state: "APPROVED",
          from: { lt: end },
          to: { gt: start },
        },
        select: { userId: true, from: true, to: true },
        take: 2001,
      })
    : [];
  if (shifts.length > 2000 || leaves.length > 2000)
    throw new GroupError(422, "Ажлын цагийн хүрээг багасгана уу.");
  const organization = await db.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { name: true, workforcePolicy: { select: { timeZone: true } } },
  });
  const timeZone = organization.workforcePolicy?.timeZone ?? "Asia/Ulaanbaatar";
  return {
    organizationId,
    companyName: organization.name,
    timeZone,
    employees: people.map((p) => {
      const events: {
        id: string;
        title: string;
        taskId: string | null;
        status: string;
        dueAt: Date | null;
        plannedStartAt: Date | null;
        startAt: Date | null;
        endAt: Date | null;
        busy: boolean;
        private: boolean;
      }[] = [];
      for (const t of tasks) {
        const assignment = t.assignees.find((a) => a.userId === p.userId);
        if (!assignment || assignment.status === "CANCELLED") continue;
        const participant =
          t.createdById === actorId ||
          t.assignees.some((a) => a.userId === actorId);
        const visible = canSeePlanContent(
          t.calendarVisibility,
          participant,
          manager,
          external,
          !!t.scheduleRequest,
        );
        const segments = t.workingSlots.filter(
          (s) => s.userId === p.userId && s.startAt < end && s.endAt > start,
        );
        if (segments.length) {
          if (!visible && !t.blocksTime) continue;
          for (const s of segments)
            events.push({
              id: visible ? s.id : `busy-${s.id}`,
              title: visible ? t.title : "Завгүй",
              taskId:
                !external && !t.scheduleRequest && participant ? t.id : null,
              status: visible ? assignment.status : "BUSY",
              dueAt: visible ? t.dueAt : null,
              plannedStartAt: null,
              startAt: s.startAt,
              endAt: s.endAt,
              busy: t.blocksTime && assignment.status !== "DONE",
              private: !visible,
            });
        } else if (
          visible &&
          t.dueAt &&
          ((t.dueAt >= start && t.dueAt < end) ||
            (t.plannedStartAt !== null &&
              t.plannedStartAt < end &&
              t.dueAt >= start))
        ) {
          events.push({
            id: t.id,
            title: t.title,
            taskId:
              !external && !t.scheduleRequest && (participant || manager)
                ? t.id
                : null,
            status: assignment.status,
            dueAt: t.dueAt,
            plannedStartAt: t.plannedStartAt,
            startAt: null,
            endAt: null,
            busy: false,
            private: false,
          });
        }
      }
      const hours: { startAt: Date; endAt: Date; name: string }[] = [];
      const firstDay = wallNow(timeZone, start);
      firstDay.setUTCHours(0, 0, 0, 0);
      for (
        let day = +firstDay;
        day < +wallNow(timeZone, end);
        day += 86400_000
      ) {
        const d = new Date(day),
          weekday = d.getUTCDay() || 7;
        for (const a of shifts.filter(
          (a) =>
            a.userId === p.userId &&
            a.shift.active &&
            a.from <= d &&
            a.to >= d &&
            a.shift.weekdays.includes(weekday),
        )) {
          hours.push({
            startAt: wallToInstant(
              new Date(day + a.shift.startMinute * 60000),
              timeZone,
            ),
            endAt: wallToInstant(
              new Date(
                day +
                  (a.shift.endMinute <= a.shift.startMinute
                    ? 1440 + a.shift.endMinute
                    : a.shift.endMinute) *
                    60000,
              ),
              timeZone,
            ),
            name: a.shift.name,
          });
        }
      }
      return {
        organizationId,
        companyName: organization.name,
        userId: p.userId,
        name:
          p.workforceProfile?.fullName ||
          p.workforceDisplayName ||
          p.user.profile?.fullName ||
          "Ажилтан",
        jobTitle: p.workforceProfile?.jobTitle || p.role,
        department: p.department,
        events,
        workingHours: hours,
        leave: leaves
          .filter((l) => l.userId === p.userId)
          .map((l) => ({ startAt: l.from, endAt: l.to })),
      };
    }),
  };
}

export async function groupCalendar(
  actorId: string,
  ownOrganizationId: string,
  groupId: string,
  from: unknown,
  to: unknown,
) {
  const { start, end } = calendarRange(from, to);
  return prisma.$transaction(
    async (db) => {
      // Keep consent and the complete group snapshot under the revocation lock.
      await lockGroup(db, groupId);
      await membership(db, actorId, ownOrganizationId);
      const ownLink = await db.groupCompany.findFirst({
        where: {
          groupId,
          organizationId: ownOrganizationId,
          disconnectedAt: null,
        },
      });
      if (!ownLink)
        throw new GroupError(
          403,
          "Таны байгууллага энэ группт холбогдоогүй байна.",
        );
      const { member, companies } = await allowedCompanies(
        db,
        actorId,
        groupId,
      );
      const granted = companies.filter(
        (c) =>
          c.organization.businessTasksEnabled &&
          c.effectivePermissions.includes("PLANS_VIEW") &&
          c.effectivePermissions.includes("EMPLOYEES_VIEW"),
      );
      if (granted.length > 20)
        throw new GroupError(
          422,
          "Группийн хүрээ их байна. Компаниа сонгож хуваарийг харна уу.",
        );
      const snapshots = [];
      for (const company of granted)
        snapshots.push(
          await calendarSnapshot(
            db,
            actorId,
            ownOrganizationId,
            company.organizationId,
            start,
            end,
            groupId,
          ),
        );
      const employees = snapshots.flatMap((s) => s.employees);
      if (employees.length > 2000)
        throw new GroupError(
          422,
          "Ажилтны хүрээ их байна. Компаниа сонгож хуваарийг харна уу.",
        );
      return {
        groupId,
        groupName: member.group.name,
        incomingPendingCount: await incomingPendingCount(
          db,
          actorId,
          ownOrganizationId,
        ),
        timeZone:
          [...new Set(snapshots.map((s) => s.timeZone))].join(", ") ||
          "Asia/Ulaanbaatar",
        companies: granted.map((c) => ({
          organizationId: c.organizationId,
          name: c.organization.name,
        })),
        employees,
      };
    },
    { timeout: 30_000 },
  );
}
