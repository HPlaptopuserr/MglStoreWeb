import { GroupError, object, text } from "../organization-groups/policy";
export { GroupError as ScheduleError } from "../organization-groups/policy";
export type Slot = { startAt: Date; endAt: Date };
export function instant(value: unknown): Date {
  if (typeof value !== "string" || !/(Z|[+-]\d{2}:\d{2})$/.test(value))
    throw new GroupError(400, "Цагийн бүстэй огноо оруулна уу.");
  const result = new Date(value);
  if (!Number.isFinite(+result))
    throw new GroupError(400, "Огноо буруу байна.");
  return result;
}
export function slots(value: unknown, required = true): Slot[] {
  if (!Array.isArray(value) || value.length > 20 || (required && !value.length))
    throw new GroupError(400, "1–20 ажиллах цагийн хэсэг сонгоно уу.");
  const result = value
    .map((v: unknown) => {
      const b = object(v),
        startAt = instant(b.startAt),
        endAt = instant(b.endAt);
      if (+endAt <= +startAt || +endAt - +startAt > 24 * 3600_000)
        throw new GroupError(
          400,
          "Нэг цагийн хэсэг 24 цагаас уртгүй, төгсгөл нь эхлэлээс хойш байна.",
        );
      return { startAt, endAt };
    })
    .sort((a, b) => +a.startAt - +b.startAt);
  if (result.some((s, i) => i > 0 && s.startAt < result[i - 1].endAt))
    throw new GroupError(400, "Сонгосон цагууд хоорондоо давхцаж байна.");
  return result;
}
export function slotJson(value: Slot[]) {
  return value.map((s) => ({
    startAt: s.startAt.toISOString(),
    endAt: s.endAt.toISOString(),
  }));
}
export function schedule(value: unknown, due: unknown) {
  const dueAt = instant(due),
    working = slots(value);
  if (working.some((s) => s.endAt > dueAt))
    throw new GroupError(400, "Ажиллах цаг эцсийн хугацаанаас хэтэрч байна.");
  return { dueAt, working };
}
export function materialUrls(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10)
    throw new GroupError(400, "10 хүртэл материалын холбоос оруулна уу.");
  return value.map((v: unknown) => {
    const url = text(v, 2048);
    try {
      if (new URL(url).protocol === "https:") return url;
    } catch {
      /* handled below */
    }
    throw new GroupError(400, "Материалын HTTPS холбоос оруулна уу.");
  });
}
export function requestTransition(
  status: string,
  action: string,
  actor: "requester" | "recipient",
  proposedByActor: boolean,
): string {
  if (
    action === "DECLINE_CHANGE" &&
    status === "CHANGE_PROPOSED" &&
    !proposedByActor
  )
    return "CONFIRMED";
  if (
    action === "CANCEL" &&
    ["PENDING", "PROPOSED", "CONFIRMED", "CHANGE_PROPOSED"].includes(status)
  )
    return "CANCELLED";
  if (
    action === "REJECT" &&
    actor === "recipient" &&
    ["PENDING", "PROPOSED"].includes(status)
  )
    return "REJECTED";
  if (
    action === "PROPOSE" &&
    ((actor === "recipient" && ["PENDING", "PROPOSED"].includes(status)) ||
      ["CONFIRMED", "CHANGE_PROPOSED"].includes(status))
  )
    return ["CONFIRMED", "CHANGE_PROPOSED"].includes(status)
      ? "CHANGE_PROPOSED"
      : "PROPOSED";
  if (action === "ACCEPT" && actor === "recipient" && status === "PENDING")
    return "CONFIRMED";
  if (
    action === "APPROVE" &&
    ["PROPOSED", "CHANGE_PROPOSED"].includes(status) &&
    !proposedByActor
  )
    return "CONFIRMED";
  throw new GroupError(
    409,
    "Энэ хүсэлтийн төлөвт үйлдэл хийх боломжгүй. Шинэчилнэ үү.",
  );
}
