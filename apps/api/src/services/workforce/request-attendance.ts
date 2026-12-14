import type { Prisma } from "@mgl/database";
import { WorkforceError } from "./access";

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
) {
  if (!["REMOTE", "CORRECTION"].includes(request.kind)) return;
  // A correction interval confirms both ends of the missed work period.
  // Remote and single-timestamp requests retain their directional behavior.
  const interval =
    request.kind === "CORRECTION" &&
    request.direction === "IN" &&
    request.to > request.from;
  const when = request.direction === "OUT" ? request.to : request.from;
  const record = request.recordId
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
          },
          orderBy: { clockIn: "desc" },
        });
  if (request.recordId && !record)
    throw new WorkforceError(409, "Засах бүртгэл олдсонгүй");
  if (interval) {
    if (+request.to > Date.now() + 120000)
      throw new WorkforceError(400, "Ирцийн цаг ирээдүйд байж болохгүй");
    const overlap = await tx.attendanceRecord.findFirst({
      where: {
        organizationId: request.organizationId,
        userId: request.userId,
        ...(record ? { id: { not: record.id } } : {}),
        clockIn: { lt: request.to },
        OR: [{ clockOut: null }, { clockOut: { gt: request.from } }],
      },
    });
    if (overlap)
      throw new WorkforceError(
        409,
        "Энэ хугацаанд давхардсан цагийн бүртгэл байна",
      );
  }
  if (request.direction === "OUT") {
    if (!record)
      throw new WorkforceError(
        409,
        "Явах цаг нөхөх нээлттэй бүртгэл олдсонгүй",
      );
    if (when < record.clockIn)
      throw new WorkforceError(400, "Явах цаг ирсэн цагаас өмнө байна");
    const updated = await tx.attendanceRecord.update({
      where: { id: record.id },
      data: {
        clockOut: when,
        totalMinutes: Math.floor((+when - +record.clockIn) / 60000),
        clockOutMethod: "AUTO",
        note: request.note,
      },
    });
    return { before: record, after: updated };
  }
  if (record) {
    if (!request.recordId)
      throw new WorkforceError(
        409,
        "Нээлттэй бүртгэл байна. Түүнийг сонгон засна уу",
      );
    if (!interval && record.clockOut && when > record.clockOut)
      throw new WorkforceError(400, "Ирэх цаг явах цагаас хойш байна");
    const updated = await tx.attendanceRecord.update({
      where: { id: record.id },
      data: {
        clockIn: when,
        ...(interval ? { clockOut: request.to, clockOutMethod: "AUTO" } : {}),
        totalMinutes: interval
          ? Math.floor((+request.to - +when) / 60000)
          : record.clockOut
            ? Math.floor((+record.clockOut - +when) / 60000)
            : null,
        note: request.note,
      },
    });
    return { before: record, after: updated };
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
  return { before: null, after: created };
}
