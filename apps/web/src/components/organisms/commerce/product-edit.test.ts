import assert from "node:assert/strict";
import { test } from "node:test";
import type { ManagedProduct } from "@/app/profile/_components/managed-product.types";
import { buildProductEditPatch, productEditValues } from "./product-edit";

const product: ManagedProduct = {
  id: "product",
  name: "Бараа",
  description: "Тайлбар",
  price: 1200,
  stock: 6,
  unit: "pcs",
  images: [
    { url: "https://example.invalid/one.jpg" },
    { url: "https://example.invalid/two.jpg" },
  ],
};

test("unchanged product makes no request; name edits never overwrite inventory or photos", () => {
  const values = productEditValues(product);
  assert.deepEqual(buildProductEditPatch(product, values), {});
  assert.deepEqual(
    buildProductEditPatch(product, { ...values, name: " Шинэ нэр " }),
    { name: "Шинэ нэр" },
  );
  assert.deepEqual(
    buildProductEditPatch(product, { ...values, description: " " }),
    { description: null },
  );
});

test("photo removal and reordering are included only when changed", () => {
  const values = productEditValues(product);
  assert.deepEqual(
    buildProductEditPatch(product, { ...values, images: [values.images[1]] }),
    { images: [values.images[1]] },
  );
  assert.deepEqual(
    buildProductEditPatch(product, {
      ...values,
      images: [...values.images].reverse(),
    }),
    { images: [...values.images].reverse() },
  );
});

test("foreign-currency preorder edits preserve currency settings and never send stock", () => {
  const preorder: ManagedProduct = {
    ...product,
    supplyType: "CHINA_PREORDER",
    preorderPriceCurrency: "USD",
    preorderPriceAmount: 100,
  };
  const values = productEditValues(preorder);
  assert.equal(values.price, "100");
  assert.deepEqual(
    buildProductEditPatch(preorder, { ...values, price: "150", stock: "999" }),
    { preorderPriceAmount: 150 },
  );
});

test("blank names, invalid prices and impossible stock values are rejected before saving", () => {
  const values = productEditValues(product);
  assert.throws(() => buildProductEditPatch(product, { ...values, name: " " }));
  assert.throws(() =>
    buildProductEditPatch(product, { ...values, price: "NaN" }),
  );
  assert.throws(() =>
    buildProductEditPatch(product, { ...values, stock: "1.5" }),
  );
  assert.throws(() =>
    buildProductEditPatch(product, {
      ...values,
      images: Array.from({ length: 6 }, () => "photo.jpg"),
    }),
  );
  const weighted = { ...product, unit: "kg", stock: 1.25 };
  assert.deepEqual(
    buildProductEditPatch(weighted, {
      ...productEditValues(weighted),
      stock: "2.125",
    }),
    { stock: 2.125 },
  );
});
