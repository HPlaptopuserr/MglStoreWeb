import { toPosStoredStockQuantity } from "@mgl/types";

type ImportedInventory = {
  unit?: string;
  stock: number;
  barcodeAliases?: string[];
};

/** Missing optional columns must not clear an existing product's metadata. */
export function parseProductImportInventory(input: {
  unit: unknown;
  stock: unknown;
  barcode: unknown;
  barcodeAliases: unknown;
}): ImportedInventory | { error: string } {
  const rawUnit = String(input.unit ?? "").trim().toLowerCase();
  const units: Record<string, string> = {
    pcs: "pcs", "ширхэг": "pcs", "ш": "pcs",
    kg: "kg", "кг": "kg", kilogram: "kg", kilograms: "kg",
    l: "l", "л": "l", "литр": "l",
    m: "m", "м": "m", "метр": "m",
  };
  const unit = rawUnit ? units[rawUnit] : undefined;
  if (rawUnit && !unit) return { error: "Хэмжих нэгж буруу байна" };
  const quantity = input.stock === undefined || input.stock === "" ? 0 : Number(input.stock);
  if (!Number.isFinite(quantity) || quantity < 0 || (unit !== "kg" && !Number.isInteger(quantity))) {
    return { error: "Нөөц нь сөрөг биш тоо байна. Зөвхөн кг нэгж бутархай тоо зөвшөөрнө" };
  }
  const stock = toPosStoredStockQuantity(quantity, unit);
  if (stock > 2_147_483_647) return { error: "Нөөц зөвшөөрөгдөх хэмжээнээс их байна" };
  let barcodeAliases: string[] | undefined;
  if (input.barcodeAliases !== undefined && input.barcodeAliases !== null) {
    const value = input.barcodeAliases;
    const values: unknown[] = Array.isArray(value) ? value : String(value).split(/[,;\r\n]+/);
    if (values.some(v => typeof v !== "string")) return { error: "Нэмэлт баркод текст байна" };
    const primary = String(input.barcode ?? "").trim();
    barcodeAliases = [...new Set(values.map(v => String(v).trim()).filter(v => v && v !== primary))];
    if (barcodeAliases.length > 100 || barcodeAliases.some(v => v.length > 128)) {
      return { error: "Нэмэлт баркодын тоо эсвэл урт хэтэрсэн байна" };
    }
  }
  return { unit, stock, barcodeAliases };
}
