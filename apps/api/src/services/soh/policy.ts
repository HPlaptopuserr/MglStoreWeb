import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";

export class SohError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new SohError(400, "Мэдээллээ шалгана уу.");
  return value as Record<string, unknown>;
}
export function text(
  body: Record<string, unknown>,
  key: string,
  max = 180,
  optional = false,
): string {
  const value = body[key];
  if (optional && (value === undefined || value === null || value === ""))
    return "";
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    throw new SohError(400, `${key}: утгаа зөв оруулна уу.`);
  return value.trim();
}
// Accept decimal money with at most two fractional digits, without float rounding.
export function money(value: unknown): string {
  const raw =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (!/^(0|[1-9]\d{0,8})(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0)
    throw new SohError(
      400,
      "Төлбөр 0-ээс их, 1 тэрбумаас бага байна. Бутархай 2 оронтой байна.",
    );
  return raw;
}
export function billingPeriod(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(value) ||
    Number(value.slice(0, 4)) < 2000 ||
    Number(value.slice(0, 4)) > 2100
  )
    throw new SohError(400, "Сарыг YYYY-MM хэлбэрээр оруулна уу.");
  return value;
}
export function dueDate(value: unknown, period: string): Date {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.slice(0, 7) !== period
  )
    throw new SohError(400, "Төлөх хугацаа нэхэмжилсэн сард багтана.");
  const date = new Date(`${value}T15:59:59.999Z`); // End of day, Ulaanbaatar UTC+8.
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new SohError(400, "Төлөх огноо буруу байна.");
  return date;
}
function integer(value: unknown, label: string, max: number): number;
function integer(value: unknown, label: string, max: number, optional: true): number | null;
function integer(value: unknown, label: string, max: number, optional = false) {
  if (optional && (value === undefined || value === null || value === "")) return null;
  const parsed = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isInteger(parsed) || parsed < 1 || parsed > max)
    throw new SohError(400, `${label} 1–${max} хооронд бүхэл тоо байна.`);
  return parsed;
}

type PlannedUnit = { entrance: string; floor: number | null; unitNumber: string };

function floorUnitCounts(value: unknown, floors: number, standard: number, max: number) {
  const counts = Array<number>(floors).fill(standard);
  if (value === undefined) return counts;
  if (!Array.isArray(value) || value.length > floors)
    throw new SohError(400, "Давхрын өөрчлөлтийн жагсаалтыг шалгана уу.");

  const overridden = new Set<number>();
  for (const item of value) {
    const range = object(item);
    const from = integer(range.fromFloor, "Эхлэх давхар", floors);
    const to = integer(range.toFloor, "Дуусах давхар", floors);
    if (from > to)
      throw new SohError(400, "Дуусах давхар эхлэх давхраас бага байж болохгүй.");
    const count = range.unitsPerFloor === 0 || range.unitsPerFloor === "0"
      ? 0
      : integer(range.unitsPerFloor, "Давхрын айлын тоо", max);
    for (let floor = from; floor <= to; floor++) {
      if (overridden.has(floor))
        throw new SohError(400, "Давхрын муж давхардсан байна.");
      overridden.add(floor);
      counts[floor - 1] = count;
    }
  }
  return counts;
}

export function planBuilding(value: unknown) {
  const body = object(value);
  const name = text(body, "name", 80);
  const address = text(body, "address", 500, true) || null;

  if (body.entrances === undefined) {
    const unitCount = integer(body.unitCount, "Айлын тоо", 1000);
    const first = integer(body.firstUnit ?? 1, "Эхлэх тоот", 999999);
    const entrance = text(body, "entrance", 30, true);
    const units: PlannedUnit[] = Array.from({ length: unitCount }, (_, offset) => ({
      entrance, floor: null, unitNumber: String(first + offset),
    }));
    return {
      building: {
        name, address, unitCount,
        floors: integer(body.floors, "Давхрын тоо", 200, true),
        entranceCount: integer(body.entranceCount, "Орцны тоо", 100, true),
      },
      units,
    };
  }

  const { numbering, entrances } = body;
  if (numbering !== "sequential" && numbering !== "floor")
    throw new SohError(400, "Тоот дугаарлах аргыг сонгоно уу.");
  if (!Array.isArray(entrances) || entrances.length < 1 || entrances.length > 100)
    throw new SohError(400, "1–100 орц бүртгэх боломжтой.");

  const start = integer(body.startNumber ?? 1, "Эхлэх дугаар", numbering === "floor" ? 99 : 999999);
  const layout = entrances.map((value: unknown) => {
    const row = object(value);
    const label = text(row, "label", 30);
    const floors = integer(row.floors, "Давхрын тоо", 200);
    const max = numbering === "floor" ? 100 - start : 1000;
    const standard = integer(row.unitsPerFloor, "Давхрын айлын тоо", max);
    const counts = floorUnitCounts(row.floorOverrides, floors, standard, max);
    const skip: unknown = row.skip ?? [];
    if (!Array.isArray(skip) || skip.length > 1000 ||
        !skip.every((unit: unknown): unit is string => typeof unit === "string" && /^\d{1,7}$/.test(unit))) {
      throw new SohError(400, "Алгасах тоотын дугаарыг шалгана уу.");
    }
    return { label, floors, counts, skip: new Set(skip) };
  });
  if (new Set(layout.map(({ label }) => label.toLowerCase())).size !== layout.length)
    throw new SohError(400, "Орцны дугаар давхардахгүй.");
  if (layout.flatMap((row) => row.counts).reduce((total, count) => total + count, 0) > 1000)
    throw new SohError(400, "Нэг байранд 1000 хүртэл тоот үүсгэнэ.");

  let sequence = start;
  const units: PlannedUnit[] = [];
  for (const { label, counts, skip } of layout) {
    for (const [index, count] of counts.entries()) {
      const floor = index + 1;
      for (let offset = 0; offset < count; offset++) {
        const unitNumber = String(numbering === "floor" ? floor * 100 + start + offset : sequence++);
        if (!skip.delete(unitNumber)) units.push({ entrance: label, floor, unitNumber });
      }
    }
    if (skip.size) throw new SohError(400, `${label} орцонд алгасах тоот олдсонгүй.`);
  }
  if (!units.length) throw new SohError(400, "Дор хаяж нэг тоот үүсгэнэ.");
  return {
    building: {
      name, address, floors: Math.max(...layout.map((row) => row.floors)),
      entranceCount: layout.length, unitCount: units.length,
    },
    units,
  };
}

export function monthlyTariff(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : value;
  return raw === 0 || (typeof raw === "string" && /^0(?:\.0{1,2})?$/.test(raw))
    ? "0"
    : money(raw);
}

export function billingEnabled(value: unknown, tariff: string) {
  if (value !== undefined && typeof value !== "boolean")
    throw new SohError(400, "Нэхэмжлэх төлөв буруу байна.");
  if (value === true && Number(tariff) === 0)
    throw new SohError(400, "Нэхэмжлэхийн тулд сарын төлбөр оруулна уу.");
  return value ?? Number(tariff) > 0;
}

export function validAssociationPhone(value: string): boolean {
  return /^\d{8}$/.test(value) && value !== "00000000";
}

export function parseBuildingDetails(value: unknown) {
  const body = object(value);
  return {
    name: text(body, "name", 80),
    address: text(body, "address", 500, true) || null,
    floors: integer(body.floors, "Давхрын тоо", 200, true),
    entranceCount: integer(body.entranceCount, "Орцны тоо", 100, true),
  };
}

export function parseUnitLocation(value: unknown) {
  const body = object(value);
  const raw = body.floor;
  const floor = raw === undefined || raw === null || raw === ""
    ? null
    : typeof raw === "string" && /^-?\d+$/.test(raw) ? Number(raw) : raw;
  if (floor !== null && (typeof floor !== "number" || !Number.isInteger(floor) || Math.abs(floor) > 200))
    throw new SohError(400, "Давхрыг −200–200 хооронд бүхэл тоогоор оруулна уу.");
  return {
    entrance: text(body, "entrance", 30, true),
    unitNumber: text(body, "unitNumber", 30),
    ...(raw === undefined ? {} : { floor }),
  };
}

export function parseHousehold(value: unknown, defaultMonthlyFee?: string) {
  const body = object(value);
  const phone = text(body, "phone", 20, true);
  if (phone && !/^\+?\d{8,15}$/.test(phone))
    throw new SohError(400, "Утасны дугаараа шалгана уу.");
  const monthlyFee = monthlyTariff(defaultMonthlyFee ?? body.monthlyFee);
  return {
    building: text(body, "building", 80),
    ...parseUnitLocation(body),
    residentName: text(body, "residentName", 120, true),
    phone: phone || null,
    monthlyFee,
    isActive: billingEnabled(body.isActive, monthlyFee),
  };
}
export const inviteHash = (code: string) =>
  createHash("sha256").update(code).digest("hex");
export function newInvite() {
  const code = randomBytes(32).toString("base64url");
  return {
    code,
    hash: inviteHash(code),
    expiresAt: new Date(Date.now() + 7 * 86400_000),
  };
}
function encryptionKey(env: NodeJS.ProcessEnv) {
  const secret = env.SOH_MINU_ENCRYPTION_KEY || env.JWT_SECRET;
  if (!secret || secret.length < 32)
    throw new SohError(
      503,
      "СӨХ төлбөрийн нууцлалын серверийн тохиргоо дутуу байна.",
    );
  return createHash("sha256").update(`soh-minu-v1:${secret}`).digest();
}
export function encryptCredentials(
  username: string,
  password: string,
  env = process.env,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(env), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify({ username, password }), "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}
export function decryptCredentials(
  value: string,
  env = process.env,
): { username: string; password: string } {
  const [version, iv, tag, encrypted] = value.split(".");
  if (version !== "v1" || !iv || !tag || !encrypted)
    throw new SohError(503, "Төлбөрийн нэвтрэх тохиргоог шалгана уу.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(env),
    Buffer.from(iv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  const data = object(
    JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(encrypted, "base64url")),
        decipher.final(),
      ]).toString("utf8"),
    ) as unknown,
  );
  return {
    username: text(data, "username", 200),
    password: text(data, "password", 1024),
  };
}
export function bankLinks(value: unknown): { name: string; link: string }[] {
  if (!Array.isArray(value)) return [];
  const schemes = new Set([
    "https:",
    "khanbank:",
    "khanbankqpay:",
    "golomt:",
    "socialpay-payment:",
    "socialpay:",
    "tdbbank:",
    "statebank:",
    "xacbank:",
    "most:",
    "monpay:",
    "ard:",
    "qpay:",
    "m-bank:",
    "mbank:",
    "bogdbank:",
    "transbank:",
    "capitronbank:",
  ]);
  return value.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    if (typeof record.link !== "string" || typeof record.name !== "string")
      return [];
    try {
      const url = new URL(record.link);
      if (url.username || url.password || !schemes.has(url.protocol)) return [];
    } catch {
      return [];
    }
    return [{ name: record.name, link: record.link }];
  });
}
