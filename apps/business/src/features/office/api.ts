export class OfficeError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function officeRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  if (!response.ok) {
    const result = (await response
      .json()
      .catch((): { message?: string } => ({}))) as { message?: string };
    throw new OfficeError(
      result.message ?? "Хүсэлтийг биелүүлж чадсангүй. Дахин оролдоно уу.",
      response.status,
    );
  }
  return response.json() as Promise<T>;
}
export function jsonBody(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}
export function officePath(
  path: string,
  organizationId: string,
  extra: Record<string, string> = {},
): string {
  return `/api/office/${path}?${new URLSearchParams({ organizationId, ...extra })}`;
}
export function officeDay(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ulaanbaatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
export function money(amount: string | null): string {
  if (amount === null) return "—";
  if (!/^-?\d+(\.\d{1,2})?$/.test(amount)) return "—";
  const [integer, fraction = ""] = amount.split(".");
  const decimal = fraction.replace(/0+$/, "");
  const formatted = new Intl.NumberFormat("mn-MN").format(BigInt(integer));
  return `${integer === "-0" ? "-" : ""}${formatted}${decimal ? `.${decimal}` : ""} ₮`;
}
export function errorText(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Холболтын алдаа. Дахин оролдоно уу.";
}

export function officeStamp(timestamp: string, includeTime = false): string {
  const date = new Date(timestamp);
  const day = officeDay(date).replaceAll("-", ".");
  if (!includeTime) return day;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ulaanbaatar",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return `${day} ${parts.find((part) => part.type === "hour")?.value}:${parts.find((part) => part.type === "minute")?.value}`;
}
