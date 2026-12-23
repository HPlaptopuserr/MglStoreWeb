import { Prisma } from "@mgl/database";
import { WorkforceError } from "../workforce/access";
import { parseBaseShift, type BaseShift } from "./calendar";

export const termFields = {
  employeeName: ["Ажилтны овог нэр", 150],
  employeeAddress: ["Ажилтны хаяг", 300],
  employeePhone: ["Ажилтны утас", 40],
  representativeName: ["Төлөөлөгчийн овог нэр", 150],
  representativeTitle: ["Төлөөлөгчийн албан тушаал", 150],
  place: ["Гэрээ үйлдсэн газар", 180],
  workplace: ["Ажлын байр", 200],
  workAddress: ["Ажлын байрны хаяг", 300],
  jobTitle: ["Албан тушаал", 150],
  duties: ["Гүйцэтгэх ажил үүрэг", 3000],
  conditions: ["Хөдөлмөрийн нөхцөл", 2000],
  additionalConditions: ["Нэмэлт нөхцөл", 5000],
  schedule: ["Ажлын цаг, амралт", 1500],
  paySchedule: ["Цалин олгох хуваарь", 500],
} as const;
export type TermFields = Record<keyof typeof termFields, string>;
export type Stroke = [number, number][];
export type MonthlyContractBonus = { amountMnt: string; condition: string };
export interface ContractInput {
  fields: TermFields;
  requestKey: string;
  kind: "PROBATION" | "INDEFINITE";
  startsOn: Date;
  endsOn: Date | null;
  salary: Prisma.Decimal;
  baseShift: BaseShift;
  monthlyBonus: MonthlyContractBonus;
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WorkforceError(400, "Мэдээллийн хэлбэр буруу байна.");
  return value as Record<string, unknown>;
}

function text(
  value: unknown,
  label: string,
  limit: number,
  optional = false,
): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (
    (!optional && !trimmed) ||
    trimmed.length > limit ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(trimmed)
  ) {
    throw new WorkforceError(400, label + " талбарыг шалгана уу.");
  }
  return trimmed;
}

function calendarDate(value: unknown, label: string): Date {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value))
    throw new WorkforceError(400, label + " буруу байна.");
  const date = new Date(value + "T00:00:00Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new WorkforceError(400, label + " буруу байна.");
  return date;
}

function threeMonthsAfter(date: Date): Date {
  const last = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 4, 0),
  );
  last.setUTCDate(Math.min(last.getUTCDate(), date.getUTCDate()));
  return last;
}

export function parseMonthlyContractBonus(value: unknown): MonthlyContractBonus {
  if (value === undefined) return { amountMnt: "0.00", condition: "" };
  const bonus = object(value);
  if (
    typeof bonus.amountMnt !== "string" ||
    !/^\d{1,14}(?:\.\d{1,2})?$/.test(bonus.amountMnt)
  ) {
    throw new WorkforceError(400, "Сарын урамшууллын дүнг төгрөгөөр оруулна уу.");
  }
  return {
    amountMnt: new Prisma.Decimal(bonus.amountMnt).toFixed(2),
    condition: text(bonus.condition, "Урамшуулал олгох нөхцөл", 2000, true),
  };
}

export function parseContract(value: unknown): ContractInput {
  const body = object(value);
  const kind = body.kind;
  if (kind !== "PROBATION" && kind !== "INDEFINITE")
    throw new WorkforceError(400, "Гэрээний төрөл сонгоно уу.");
  const startsOn = calendarDate(body.startsOn, "Ажил эхлэх огноо");
  const endsOn =
    kind === "PROBATION"
      ? calendarDate(body.endsOn, "Туршилт дуусах огноо")
      : null;
  if (
    (kind === "INDEFINITE" && body.endsOn != null) ||
    (endsOn && (endsOn < startsOn || endsOn > threeMonthsAfter(startsOn)))
  ) {
    throw new WorkforceError(
      400,
      "Туршилтын хугацааг ажил эхлэх өдрөөс гурван сарын дотор сонгоно уу. Хугацаагүй гэрээнд дуусах огноо оруулахгүй.",
    );
  }
  if (
    typeof body.monthlySalary !== "string" ||
    !/^\d{1,14}(?:\.\d{1,2})?$/.test(body.monthlySalary)
  )
    throw new WorkforceError(400, "Сарын үндсэн цалинг төгрөгөөр оруулна уу.");
  const salary = new Prisma.Decimal(body.monthlySalary);
  if (salary.lte(0))
    throw new WorkforceError(400, "Сарын үндсэн цалин тэгээс их байна.");
  const source = object(body.fields);
  const fields = {} as TermFields;
  for (const key of Object.keys(termFields) as (keyof TermFields)[]) {
    const [label, max] = termFields[key];
    fields[key] = text(
      source[key],
      label,
      max,
      key === "employeePhone" || key === "additionalConditions",
    );
  }
  if (
    typeof body.requestKey !== "string" ||
    !/^[a-zA-Z0-9_-]{12,80}$/.test(body.requestKey)
  )
    throw new WorkforceError(400, "Хүсэлтийн дугаар буруу байна.");
  return {
    fields,
    requestKey: body.requestKey,
    kind,
    startsOn,
    endsOn,
    salary,
    baseShift: parseBaseShift(body.baseShift),
    monthlyBonus: parseMonthlyContractBonus(body.monthlyBonus),
  };
}

export function signature(value: unknown): Stroke[] {
  const invalid = () =>
    new WorkforceError(400, "Гарын үсгээ зураад дахин баталгаажуулна уу.");
  if (!Array.isArray(value) || value.length < 1 || value.length > 128)
    throw invalid();
  let total = 0;
  let length = 0;
  const strokes: Stroke[] = [];
  for (const item of value as unknown[]) {
    if (
      !Array.isArray(item) ||
      item.length === 0 ||
      (total += item.length) > 4096
    )
      throw invalid();
    const stroke: Stroke = [];
    for (const point of item as unknown[]) {
      if (!Array.isArray(point) || point.length !== 2) throw invalid();
      const [x, y] = point as unknown[];
      if (
        typeof x !== "number" ||
        typeof y !== "number" ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        x > 1000 ||
        y < 0 ||
        y > 1000
      )
        throw invalid();
      const last = stroke[stroke.length - 1];
      if (last) length += Math.hypot(x - last[0], y - last[1]);
      stroke.push([x, y]);
    }
    strokes.push(stroke);
  }
  if (length < 18) throw invalid();
  return strokes;
}

export function calendarLabel(date: Date): string {
  return (
    date.getUTCFullYear() +
    " оны " +
    (date.getUTCMonth() + 1) +
    " сарын " +
    date.getUTCDate() +
    " өдөр"
  );
}
export function localCalendarDay(instant: Date): Date {
  return new Date(instant.getTime() + 8 * 3600_000);
}
export function contractNumber(id: string, createdAt: Date): string {
  return (
    "ХГ-" +
    localCalendarDay(createdAt).toISOString().slice(0, 10).replaceAll("-", "") +
    "-" +
    id.slice(0, 12).replaceAll("-", "").toUpperCase()
  );
}
