import { Prisma } from "@mgl/database";
import { money, object, SohError } from "./policy";

type ServiceItem = { name: string; amount: string };
type ServiceTemplate = { total: string; items: ServiceItem[] };

export function parseServiceTemplates(value: unknown): ServiceTemplate[] {
  if (!Array.isArray(value) || value.length > 12)
    throw new SohError(400, "12 хүртэл задаргааны загвар оруулна уу.");

  const totals = new Set<string>();
  return value.map((entry) => {
    const { items } = object(entry);
    if (!Array.isArray(items) || !items.length || items.length > 20)
      throw new SohError(400, "Загвар бүр 1–20 үйлчилгээтэй байна.");

    const names = new Set<string>();
    let sum = new Prisma.Decimal(0);
    const services = items.map((value) => {
      const { name, amount } = object(value);
      if (typeof name !== "string" || !name.trim() || name.trim().length > 120)
        throw new SohError(400, "Үйлчилгээний нэрийг 1–120 тэмдэгтээр оруулна уу.");
      const label = name.trim();
      const key = label.toLowerCase();
      if (names.has(key))
        throw new SohError(400, "Нэг загвар дотор үйлчилгээний нэр давхардсан байна.");
      names.add(key);
      const price = new Prisma.Decimal(money(amount));
      sum = sum.plus(price);
      return { name: label, amount: price.toFixed(2) };
    });
    const total = sum.toFixed(2);
    money(total);
    if (totals.has(total))
      throw new SohError(400, "Ижил сарын тарифт нэг задаргааны загвар хадгална уу.");
    totals.add(total);
    return { total, items: services };
  });
}

function isJsonObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function serviceItemsByTariff(templates: Prisma.JsonValue) {
  const byTariff = new Map<string, ServiceItem[]>();
  if (!Array.isArray(templates)) return byTariff;

  for (const template of templates) {
    if (!isJsonObject(template) || typeof template.total !== "string" || !Array.isArray(template.items))
      continue;
    const items = template.items.flatMap((item) =>
      isJsonObject(item) && typeof item.name === "string" && typeof item.amount === "string"
        ? [{ name: item.name, amount: item.amount }]
        : [],
    );
    if (items.length === template.items.length) byTariff.set(template.total, items);
  }
  return byTariff;
}
