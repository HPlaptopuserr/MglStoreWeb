import assert from "node:assert/strict";
import { test } from "node:test";
import { groupWarehouseSuppliers } from "./warehouse-store-suppliers";

test("supplier names group case and whitespace variants and keep unassigned products last", () => {
  const receipt = (supplierName: string) => [{ receipt: { supplierName } }];
  const result = groupWarehouseSuppliers([
    { id: "missing", warehouseReceiptItems: [] },
    { id: "one", warehouseReceiptItems: receipt("  MGL   Trade  ") },
    { id: "two", warehouseReceiptItems: receipt("mgl trade") },
    { id: "blank", warehouseReceiptItems: receipt("  ") },
  ]);
  assert.deepEqual(
    result.map(({ id, productIds }) => ({ id, productIds })),
    [
      { id: "supplier:mgl trade", productIds: ["one", "two"] },
      { id: "unassigned", productIds: ["missing", "blank"] },
    ],
  );
});
