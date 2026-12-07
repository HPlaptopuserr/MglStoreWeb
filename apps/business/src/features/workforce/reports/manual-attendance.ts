export type ManualAttendanceMode = "in" | "out" | "both";
export interface ManualAttendancePayload {
  userId: string;
  zoneId: string | null;
  reason: string;
  clockIn: string | null;
  clockOut: string | null;
}

/** Keep wall-clock values in the organization's timezone for the API to convert. */
export function manualAttendancePayload(
  form: FormData,
  mode: ManualAttendanceMode,
): ManualAttendancePayload {
  const day = String(form.get("day") ?? "");
  const userId = String(form.get("userId") ?? "");
  const reason = String(form.get("reason") ?? "").trim();
  if (!userId || !reason)
    throw new Error("Ажилтан болон бүртгэх шалтгааныг оруулна уу");
  const date = new Date(`${day}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(+date) ||
    date.toISOString().slice(0, 10) !== day
  )
    throw new Error("Бүртгэх өдрийг зөв сонгоно уу");
  date.setUTCDate(date.getUTCDate() + 1);
  const endDay =
    mode === "both" && form.has("overnight")
      ? date.toISOString().slice(0, 10)
      : day;
  function clock(name: string, date: string) {
    const value = String(form.get(name) ?? "");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
      throw new Error("Ирсэн, явсан цагийг зөв оруулна уу");
    return `${date}T${value}:00`;
  }
  const clockIn = mode === "out" ? null : clock("clockIn", day);
  const clockOut = mode === "in" ? null : clock("clockOut", endDay);
  if (clockIn && clockOut) {
    const duration = +new Date(`${clockOut}Z`) - +new Date(`${clockIn}Z`);
    if (duration <= 0)
      throw new Error(
        "Явсан цаг ирсэн цагаас хойш байх ёстой. Шөнө дамнасан бол дараагийн өдрийн сонголтыг идэвхжүүлнэ үү.",
      );
    if (duration > 86400000)
      throw new Error("Бүртгэлийн хугацаа 24 цагаас ихгүй байна");
  }
  return {
    userId,
    zoneId: String(form.get("zoneId") ?? "") || null,
    reason,
    clockIn,
    clockOut,
  };
}

export function manualAttendanceReportRange(payload: ManualAttendancePayload): {
  from: string;
  to: string;
} {
  const day = (payload.clockIn ?? payload.clockOut)!.slice(0, 10);
  if (payload.clockIn) return { from: day, to: day };
  // Open records can start on the previous day; the API allows up to 24 hours.
  const previous = new Date(`${day}T00:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return { from: previous.toISOString().slice(0, 10), to: day };
}
