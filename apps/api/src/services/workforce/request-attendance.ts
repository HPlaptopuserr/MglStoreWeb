import type { Prisma } from "@mgl/database";
import { WorkforceError } from "./access";
import { wallNow } from "./calculation";
type AttendanceChange = {
  before: Prisma.AttendanceRecordGetPayload<Record<string, never>> | null;
  after: Prisma.AttendanceRecordGetPayload<Record<string, never>>;
};

export async function applyAttendance(
  tx: Prisma.TransactionClient,
  request: {
    userId: string;
    organizationId: string;
    kind: string;
    direction: string | null;
    zoneId: string | null;
    recordId: string | null;
    from: Date;
    to: Date;
    note: string;
  },
  timeZone = "Asia/Ulaanbaatar",
) {
  if (!["REMOTE", "CORRECTION"].includes(request.kind)) return;
  // A correction interval confirms both ends of the missed work period.
  // Remote and single-timestamp requests retain their directional behavior.
  const interval =
    request.kind === "CORRECTION" &&
    request.direction === "IN" &&
    request.to > request.from;
  const when = request.direction === "OUT" ? request.to : request.from;
  let record = request.recordId
    ? await tx.attendanceRecord.findFirst({
        where: {
          id: request.recordId,
          userId: request.userId,
          organizationId: request.organizationId,
        },
      })
    : interval
      ? null
      : await tx.attendanceRecord.findFirst({
          where: {
            userId: request.userId,
            organizationId: request.organizationId,
            clockOut: null,
            ...(request.direction === "OUT" ? { clockIn: { lte: when } } : {}),
          },
          orderBy: { clockIn: "desc" },
        });
  if (request.recordId && !record)
    throw new WorkforceError(409, "Засах бүртгэл олдсонгүй");
  const repairs: AttendanceChange[] = [];
  const day = (value: Date) =>
    wallNow(timeZone, value).toISOString().slice(0, 10);
  const stamp = (value: Date) =>
    wallNow(timeZone, value).toISOString().slice(0, 16).replace("T", " ");
  if (interval) {
    if (+request.to > Date.now() + 120000)
      throw new WorkforceError(
        400,
        "Явах цаг ирээдүйд байна. Өнгөрсөн эсвэл одоогийн цаг сонгоно уу.",
      );
    // Earlier releases saved only clockIn for approved correction intervals.
    // Recover only records backed by an exact approved request, never guess an end.
    const unfinished = await tx.attendanceRecord.findMany({
      where: {
        organizationId: request.organizationId,
        userId: request.userId,
        clockOut: null,
        clockIn: { lt: request.from },
      },
    });
    for (const previous of unfinished) {
      if (previous.id === record?.id) continue;
      const approved = await tx.workforceRequest.findFirst({
        where: {
          organizationId: request.organizationId,
          userId: request.userId,
          kind: "CORRECTION",
          state: "APPROVED",
          direction: "IN",
          from: previous.clockIn,
          to: { gt: previous.clockIn, lte: request.from },
          OR: [
            { recordId: previous.id },
            { recordId: null, zoneId: previous.zoneId },
          ],
        },
        orderBy: { decidedAt: "desc" },
      });
      if (
        !approved ||
        (approved.recordId !== previous.id &&
          previous.note !== `[Батлагдсан хүсэлт] ${approved.note}`)
      )
        continue;
      const after = await tx.attendanceRecord.update({
        where: { id: previous.id },
        data: {
          clockOut: approved.to,
          clockOutMethod: "AUTO",
          totalMinutes: Math.floor((+approved.to - +previous.clockIn) / 60000),
        },
      });
      repairs.push({ before: previous, after });
    }
    const overlaps = await tx.attendanceRecord.findMany({
      where: {
        organizationId: request.organizationId,
        userId: request.userId,
        ...(record ? { id: { not: record.id } } : {}),
        clockIn: { lt: request.to },
        OR: [{ clockOut: null }, { clockOut: { gt: request.from } }],
      },
      orderBy: { clockIn: "asc" },
      take: 2,
    });
    // An unambiguous record on this work day is the correction target.
    if (
      !record &&
      overlaps.length === 1 &&
      day(overlaps[0].clockIn) === day(request.from)
    ) {
      record = overlaps[0];
    } else if (overlaps.length) {
      const overlap = overlaps[0];
      throw new WorkforceError(
        409,
        `${stamp(overlap.clockIn)} → ${overlap.clockOut ? stamp(overlap.clockOut) : "явах цаг бүртгэлгүй"} ирцтэй давхцаж байна. Засах ирцээ сонгож хүсэлт илгээнэ үү.`,
      );
    }
  }
  if (request.direction === "OUT") {
    if (!record)
      throw new WorkforceError(
        409,
        "Явах цаг нөхөх нээлттэй бүртгэл олдсонгүй",
      );
    if (when < record.clockIn)
      throw new WorkforceError(400, "Явах цаг ирсэн цагаас өмнө байна");
    if (+when > Date.now() + 120000)
      throw new WorkforceError(400, "Явах цаг ирээдүйд байж болохгүй");
    const conflict = await tx.attendanceRecord.findFirst({
      where: {
        organizationId: request.organizationId,
        userId: request.userId,
        id: { not: record.id },
        clockIn: { lt: when, gte: record.clockIn },
      },
    });
    if (conflict)
      throw new WorkforceError(
        409,
        "Сонгосон явах цаг өөр ирцийн бүртгэлтэй давхцаж байна",
      );
    const updated = await tx.attendanceRecord.update({
      where: { id: record.id },
      data: {
        clockOut: when,
        totalMinutes: Math.floor((+when - +record.clockIn) / 60000),
        clockOutMethod: "AUTO",
        note: request.note,
      },
    });
    return { before: record, after: updated, repairs };
  }
  if (record) {
    if (!request.recordId && !interval)
      throw new WorkforceError(
        409,
        "Нээлттэй бүртгэл байна. Түүнийг сонгон засна уу",
      );
    if (!interval && record.clockOut && when > record.clockOut)
      throw new WorkforceError(400, "Ирэх цаг явах цагаас хойш байна");
    const start = interval && !record.clockOut ? record.clockIn : when;
    if (interval && request.to <= start)
      throw new WorkforceError(
        400,
        `Явах цаг нь бүртгэлтэй ирсэн цаг (${stamp(start)})-аас хойш байх ёстой.`,
      );
    if (interval && +start !== +request.from) {
      const conflict = await tx.attendanceRecord.findFirst({
        where: {
          organizationId: request.organizationId,
          userId: request.userId,
          id: { not: record.id },
          clockIn: { lt: request.to },
          OR: [{ clockOut: null }, { clockOut: { gt: start } }],
        },
      });
      if (conflict)
        throw new WorkforceError(
          409,
          `Ирэх цагийг хадгалж гүйцээх хугацаа нь ${stamp(conflict.clockIn)}-ийн өөр ирцтэй давхцаж байна. Засах ирцээ шалгана уу.`,
        );
    }
    const updated = await tx.attendanceRecord.update({
      where: { id: record.id },
      data: {
        clockIn: start,
        ...(interval ? { clockOut: request.to, clockOutMethod: "AUTO" } : {}),
        totalMinutes: interval
          ? Math.floor((+request.to - +start) / 60000)
          : record.clockOut
            ? Math.floor((+record.clockOut - +when) / 60000)
            : null,
        note: request.note,
      },
    });
    return { before: record, after: updated, repairs };
  }
  if (!request.zoneId)
    throw new WorkforceError(400, "Бүртгэлийн бүс шаардлагатай");
  const zone = await tx.attendanceZone.findFirst({
    where: {
      id: request.zoneId,
      organizationId: request.organizationId,
      isActive: true,
    },
  });
  if (!zone) throw new WorkforceError(409, "Бүс идэвхгүй болсон");
  const created = await tx.attendanceRecord.create({
    data: {
      organizationId: request.organizationId,
      userId: request.userId,
      zoneId: zone.id,
      clockIn: when,
      ...(interval
        ? {
            clockOut: request.to,
            clockOutMethod: "AUTO",
            totalMinutes: Math.floor((+request.to - +when) / 60000),
          }
        : {}),
      // Approval confirms the time; no device location was captured.
      clockInLat: null,
      clockInLng: null,
      clockInMethod: "AUTO",
      note: `[Батлагдсан хүсэлт] ${request.note}`,
    },
  });
  return { before: null, after: created, repairs };
}
