import { WorkforceError } from "../workforce/access";

export type BaseShift = {
  weekdays: number[];
  startMinute: number;
  endMinute: number;
  breakMinutes: number;
};
export const defaultShift: BaseShift = {
  weekdays: [1, 2, 3, 4, 5],
  startMinute: 540,
  endMinute: 1080,
  breakMinutes: 60,
};
export function parseBaseShift(input: unknown): BaseShift {
  const fail = () =>
    new WorkforceError(
      400,
      "Ажлын гараг, эхлэх, тарах цаг болон завсарлагаа шалгана уу.",
    );
  if (!input || typeof input !== "object") throw fail();
  const { weekdays, startMinute, endMinute, breakMinutes } = input as Record<
    string,
    unknown
  >;
  const integer = (v: unknown, max: number): v is number =>
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
  if (
    !Array.isArray(weekdays) ||
    !weekdays.length ||
    weekdays.length > 7 ||
    !weekdays.every((v) => integer(v, 6)) ||
    new Set(weekdays).size !== weekdays.length ||
    !integer(startMinute, 1439) ||
    !integer(endMinute, 1439) ||
    startMinute === endMinute ||
    !integer(breakMinutes, 1439) ||
    breakMinutes >= (endMinute - startMinute + 1440) % 1440
  )
    throw fail();
  return {
    weekdays: [...weekdays].sort((a, b) => a - b),
    startMinute,
    endMinute,
    breakMinutes,
  };
}
export function shiftDescription(shift: BaseShift) {
  const names = [
    "Ням",
    "Даваа",
    "Мягмар",
    "Лхагва",
    "Пүрэв",
    "Баасан",
    "Бямба",
  ];
  const time = (minute: number) =>
    [Math.floor(minute / 60), minute % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":");
  return (
    "Үндсэн хуваарь: " +
    shift.weekdays.map((i) => names[i]).join(", ") +
    ", " +
    time(shift.startMinute) +
    "–" +
    time(shift.endMinute) +
    ", завсарлага " +
    shift.breakMinutes +
    " минут. Тухайн өдөр баталсан ээлжийн хуваарийг түрүүлж хэрэглэнэ."
  );
}
export function parseLeaveCategory(value: unknown): string {
  if (
    typeof value !== "string" ||
    !["ANNUAL", "SICK", "PERSONAL", "FAMILY", "OTHER"].includes(value)
  )
    throw new WorkforceError(400, "Чөлөөний төрөл сонгоно уу.");
  return value;
}

export const dayMs = 86_400_000;
export const dateKey = (v: Date) => v.toISOString().slice(0, 10);

export function monthBounds(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(value)
  )
    throw new WorkforceError(400, "Сарыг YYYY-MM хэлбэрээр сонгоно уу.");
  const first = new Date(value + "-01T00:00:00Z");
  const next = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1),
  );
  return { month: value, first, next, last: new Date(+next - dayMs) };
}
