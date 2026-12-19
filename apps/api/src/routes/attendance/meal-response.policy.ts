const DAY_MS = 86_400_000;
const UB_OFFSET_MS = 8 * 60 * 60 * 1000;

export function mealDay(now = new Date()) {
  const key = new Date(now.getTime() + UB_OFFSET_MS).toISOString().slice(0, 10);
  const date = new Date(`${key}T00:00:00.000Z`);
  return {
    key,
    date,
    attendanceFrom: new Date(date.getTime() - UB_OFFSET_MS),
    attendanceTo: new Date(date.getTime() + DAY_MS - UB_OFFSET_MS),
  };
}

export function parseMealDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

// Төгс констракшин Грүп. Renaming a group must not change survey access.
export const MEAL_RESPONSE_GROUP_ID = "d82bdb03-bb2d-4ba9-ab19-080e45576fe3";
