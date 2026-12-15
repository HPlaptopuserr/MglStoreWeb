interface SupplierProduct {
  id: string;
  warehouseReceiptItems: { receipt: { supplierName: string } }[];
}

/** The latest confirmed receipt identifies a product's supplier in this warehouse. */
export function groupWarehouseSuppliers(products: SupplierProduct[]) {
  const groups = new Map<
    string,
    { id: string; name: string; productIds: string[] }
  >();
  for (const product of products) {
    const name = product.warehouseReceiptItems[0]?.receipt.supplierName.trim();
    const id = name
      ? `supplier:${name.toLocaleLowerCase("mn").replace(/\s+/g, " ")}`
      : "unassigned";
    const group = groups.get(id) ?? {
      id,
      name: name || "Нийлүүлэгч бүртгэгдээгүй",
      productIds: [],
    };
    group.productIds.push(product.id);
    groups.set(id, group);
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.id === "unassigned") - Number(b.id === "unassigned") ||
      a.name.localeCompare(b.name, "mn"),
  );
}
