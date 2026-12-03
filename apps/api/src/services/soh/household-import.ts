import * as XLSX from "xlsx";
import { prisma } from "@mgl/database";
import { parseHousehold, SohError } from "./policy";

const columns = [
  "building",
  "entrance",
  "floor",
  "unitNumber",
  "residentName",
  "phone",
  "monthlyFee",
];
const required = ["building", "unitNumber", "monthlyFee"];
type ImportError = { row: number; field: string; message: string };

function unitKey(unit: {
  building: string;
  entrance: string;
  unitNumber: string;
}) {
  return JSON.stringify([unit.building, unit.entrance, unit.unitNumber]);
}

export async function prepareHouseholdImport(
  associationId: string,
  csv: unknown,
) {
  if (typeof csv !== "string" || Buffer.byteLength(csv) > 256 * 1024)
    throw new SohError(400, "256 КБ хүртэл UTF-8 CSV оруулна уу.");

  let records: unknown[][];
  try {
    const workbook = XLSX.read(csv.replace(/^\uFEFF/, ""), {
      type: "string",
      raw: true,
      FS: ",",
    });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    records = sheet
      ? XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          defval: "",
          blankrows: true,
        })
      : [];
  } catch {
    throw new SohError(400, "CSV уншиж чадсангүй.");
  }

  const [header = [], ...rows] = records;
  const fields = header.map((field) => String(field).trim());
  if (
    new Set(fields).size !== fields.length ||
    fields.some((field) => !columns.includes(field)) ||
    required.some((field) => !fields.includes(field))
  ) {
    throw new SohError(400, "CSV багануудыг загварын дагуу оруулна уу.");
  }
  if (rows.length < 1 || rows.length > 1000)
    throw new SohError(400, "1–1000 мөртэй CSV оруулна уу.");

  const errors: ImportError[] = [];
  const candidates: { row: number; data: ReturnType<typeof parseHousehold> }[] =
    [];
  const seen = new Set<string>();
  for (const [index, values] of rows.entries()) {
    const row = index + 2;
    if (values.every((value) => String(value ?? "").trim() === "")) continue;
    if (
      values.length > fields.length &&
      values.slice(fields.length).some((value) => value !== "")
    ) {
      errors.push({
        row,
        field: "row",
        message: "Гарчиггүй илүү багана байна.",
      });
      continue;
    }
    try {
      const cells = Object.fromEntries(
        fields.map((field, index) => [
          field,
          String(values[index] ?? "").trim(),
        ]),
      );
      const data = parseHousehold(cells);
      const key = unitKey(data);
      if (seen.has(key)) {
        errors.push({
          row,
          field: "unitNumber",
          message: "Файл дотор тоот давхардсан байна.",
        });
        continue;
      }
      seen.add(key);
      candidates.push({ row, data });
    } catch (error) {
      if (!(error instanceof SohError)) throw error;
      const field = columns.find((column) =>
        error.message.startsWith(column + ":"),
      );
      errors.push({ row, field: field ?? "row", message: error.message });
    }
  }
  if (!candidates.length && !errors.length)
    throw new SohError(400, "CSV-д оруулах тоот алга.");

  const names = [...new Set(candidates.map(({ data }) => data.building))];
  const [buildings, occupied] = await Promise.all([
    prisma.sohBuilding.findMany({
      where: { associationId, name: { in: names } },
      select: { name: true },
    }),
    prisma.sohHousehold.findMany({
      where: {
        associationId,
        building: { in: names },
        unitNumber: {
          in: [...new Set(candidates.map(({ data }) => data.unitNumber))],
        },
      },
      select: { building: true, entrance: true, unitNumber: true },
    }),
  ]);
  const registered = new Set(buildings.map(({ name }) => name));
  const existing = new Set(occupied.map(unitKey));
  const valid = candidates.filter(({ row, data }) => {
    if (!registered.has(data.building)) {
      errors.push({
        row,
        field: "building",
        message: "Энэ СӨХ-д байр бүртгэлгүй байна.",
      });
      return false;
    }
    if (existing.has(unitKey(data))) {
      errors.push({
        row,
        field: "unitNumber",
        message: "Тоот аль хэдийн бүртгэлтэй байна.",
      });
      return false;
    }
    return true;
  });
  return {
    rows: valid.map(({ data }) => ({ ...data, associationId })),
    errors: errors.sort((a, b) => a.row - b.row),
  };
}
