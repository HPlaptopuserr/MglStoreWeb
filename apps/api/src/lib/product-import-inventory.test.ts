import assert from "node:assert/strict";
import test from "node:test";
import { parseProductImportInventory } from "./product-import-inventory";

test("kilograms use canonical stored quantity, aliases remain identifiers", () => {
  assert.deepEqual(parseProductImportInventory({ unit: "кг", stock: 1.234, barcode: "001", barcodeAliases: "002, 003,002,001" }), {
    unit: "kg", stock: 1234, barcodeAliases: ["002", "003"],
  });
});
test("missing optional metadata is preserved and other measure labels survive", () => {
  assert.deepEqual(parseProductImportInventory({ unit: undefined, stock: 100, barcode: "001", barcodeAliases: undefined }), { unit: undefined, stock: 100, barcodeAliases: undefined });
  for (const [unit, expected] of [["ширхэг", "pcs"], ["литр", "l"], ["метр", "m"]]) {
    const result = parseProductImportInventory({ unit, stock: 100, barcode: "001", barcodeAliases: [] });
    assert.deepEqual(result, { unit: expected, stock: 100, barcodeAliases: [] });
  }
});
test("invalid quantities and metadata cannot silently become valid stock", () => {
  for (const stock of [-1, Infinity, "abc", 1.5, 2_147_483_648]) {
    assert.ok("error" in parseProductImportInventory({ unit: "pcs", stock, barcode: "001", barcodeAliases: undefined }));
  }
  assert.ok("error" in parseProductImportInventory({ unit: "unknown", stock: 100, barcode: "001", barcodeAliases: [] }));
  assert.ok("error" in parseProductImportInventory({ unit: "kg", stock: 3_000_000, barcode: "001", barcodeAliases: [] }));
  assert.ok("error" in parseProductImportInventory({ unit: "pcs", stock: 100, barcode: "001", barcodeAliases: [12] }));
});
