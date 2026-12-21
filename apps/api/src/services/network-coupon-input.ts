export class CouponError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface CouponTierInput {
  percent: number;
  quantity: number;
}

export interface CouponCampaignInput {
  requestId: string;
  title: string;
  terms: string;
  validThrough: Date | null;
  tiers: CouponTierInput[];
}

export function bodyObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new CouponError(400, "Оруулсан мэдээллээ шалгана уу.");
  return value as Record<string, unknown>;
}

function label(value: unknown, max: number, message: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    throw new CouponError(400, message);
  return value.trim();
}

function integer(value: unknown, max: number, message: string): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > max
  )
    throw new CouponError(400, message);
  return value;
}

export function requestKey(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{12,80}$/.test(value))
    throw new CouponError(400, "Хүсэлтийн дугаар буруу байна.");
  return value;
}

export function campaignInput(input: unknown): CouponCampaignInput {
  const body = bodyObject(input);
  if (body.networkWide !== true)
    throw new CouponError(400, "MGL сүлжээ даяар үйлчлэхийг зөвшөөрнө үү.");
  if (
    !Array.isArray(body.tiers) ||
    !body.tiers.length ||
    body.tiers.length > 10
  )
    throw new CouponError(400, "1–10 төрлийн хөнгөлөлт оруулна уу.");
  const tiers = body.tiers
    .map((item: unknown) => {
      const tier = bodyObject(item);
      return {
        percent: integer(tier.percent, 100, "Хөнгөлөлт 1–100 хувь байна."),
        quantity: integer(tier.quantity, 10000, "Купоны тоо 1–10,000 байна."),
      };
    })
    .sort((a, b) => a.percent - b.percent);
  if (new Set(tiers.map((t) => t.percent)).size !== tiers.length)
    throw new CouponError(
      400,
      "Ижил хувийн купоны тоог нэг мөрөнд оруулна уу.",
    );
  let validThrough: Date | null = null;
  if (body.validThrough != null) {
    const day = body.validThrough;
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day))
      throw new CouponError(400, "Дуусах өдөр буруу байна.");
    validThrough = new Date(day + "T00:00:00.000Z");
    if (
      !Number.isFinite(validThrough.getTime()) ||
      dateLabel(validThrough) !== day
    )
      throw new CouponError(400, "Дуусах өдөр буруу байна.");
  }
  return {
    requestId: requestKey(body.requestId),
    title: label(
      body.title,
      100,
      "Купоны нэрийг 100 тэмдэгтэд багтааж оруулна уу.",
    ),
    terms: label(
      body.terms,
      500,
      "Хөнгөлөх бараа, үйлчилгээг 500 тэмдэгтэд багтааж оруулна уу.",
    ),
    validThrough,
    tiers,
  };
}

export const dateLabel = (day: Date | null) =>
  day?.toISOString().slice(0, 10) ?? null;
const ulaanbaatar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Ulaanbaatar",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function isExpired(
  validThrough: Date | null,
  now = new Date(),
): boolean {
  return (
    validThrough !== null && dateLabel(validThrough)! < ulaanbaatar.format(now)
  );
}

export function voucherCode(value: unknown): string {
  const compact =
    typeof value === "string" ? value.replace(/[\s-]/g, "").toUpperCase() : "";
  if (!/^MGL[\dA-F]{20}$/.test(compact))
    throw new CouponError(400, "Купоны кодыг бүрэн оруулна уу.");
  return "MGL-" + compact.slice(3).match(/.{4}/g)!.join("-");
}

export function purchaseInput(input: unknown) {
  const body = bodyObject(input);
  return {
    code: voucherCode(body.code),
    eligibleAmount: integer(
      body.eligibleAmount,
      2_000_000_000,
      "Хөнгөлөх барааны дүнг бүхэл төгрөгөөр зөв оруулна уу.",
    ),
  };
}

export function couponAmounts(eligibleAmount: number, percent: number) {
  const discountAmount = Math.floor((eligibleAmount * percent + 50) / 100);
  return {
    eligibleAmount,
    discountAmount,
    payableAmount: eligibleAmount - discountAmount,
  };
}
