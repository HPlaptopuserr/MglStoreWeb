const mongoliaDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ulaanbaatar",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export const money = (value: string | number) =>
  `${Number(value).toLocaleString("mn-MN", { maximumFractionDigits: 2 })} ₮`;

export function dateLabel(value: string | Date) {
  const date = typeof value === "string" ? new Date(value) : value;
  if (!Number.isFinite(date.getTime())) return "—";
  const parts = mongoliaDate.formatToParts(date);
  return ["year", "month", "day"].map((key) => parts.find(({ type }) => type === key)?.value).join("-");
}

export const currentMonth = () => dateLabel(new Date()).slice(0, 7);
