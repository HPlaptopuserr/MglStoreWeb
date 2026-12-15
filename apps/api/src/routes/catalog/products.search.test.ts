import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma, type Prisma } from "@mgl/database";
import router from "./products.routes";
import posRouter from "../operations/pos/catalog.routes";
import { invalidatePublicProductListCache } from "../../services/product-list-cache.service";

let server: Server;
let base: string;
const headers = {
  Authorization: `Bearer ${jwt.sign({ userId: "owner", organizationId: "store", role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
};
const products = Array.from({ length: 494 }, (_, index) => ({
  id: `product-${String(index).padStart(4, "0")}`,
  name: index === 493 ? "Mgl Cafe Latte" : `Latte ${index}`,
  description: null,
  sku: `SKU-${index}`,
  barcode: null,
  barcodeAliases: [],
  classificationCode: "6331000",
  taxProductCode: null,
  marketplacePriority: 0,
  createdAt: new Date(2026, 0, 1),
  businessCategory: null,
  category: null,
  organization: { id: "store", name: "Mgl Store" },
  isActive: index !== 493,
  price: 5500,
  stock: 0,
  unit: "pcs",
  supplyType: "IN_STOCK",
  preorderCapacity: null,
  supplierDocument: null,
  images: [],
  discounts: [],
  warehouseInventories: [],
}));

const restores: (() => void)[] = [];
function stub(
  target: object,
  key: string,
  implementation: (...args: never[]) => unknown,
) {
  const previous: unknown = Reflect.get(target, key);
  const replacement = mock.fn((...args: unknown[]) =>
    Reflect.apply(implementation, target, args),
  );
  Reflect.set(target, key, replacement);
  restores.push(() => {
    Reflect.set(target, key, previous);
  });
  return replacement;
}

before(async () => {
  const app = express();
  app.use("/api", router, posRouter);
  server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});
afterEach(() => {
  while (restores.length) restores.pop()?.();
  mock.restoreAll();
});
beforeEach(() => {
  invalidatePublicProductListCache();
  stub(prisma.product, "count", async () => products.length);
  stub(prisma.product, "findMany", async (args: Prisma.ProductFindManyArgs) => {
    if (args.select) {
      assert.equal(
        args.take,
        undefined,
        "all search candidates must be ranked",
      );
      assert.equal(args.where?.organizationId, "store");
      return products;
    }
    const conditions = args.where?.AND;
    assert.ok(Array.isArray(conditions));
    const filter = conditions[1]?.id;
    assert.ok(filter && typeof filter === "object");
    assert.ok(Array.isArray(filter.in));
    const ids = new Set(filter.in);
    assert.equal(
      args.skip,
      undefined,
      "a search page must not be paginated twice",
    );
    assert.equal(args.take, undefined);
    assert.ok(ids.size <= 24, "only the requested page is hydrated");
    return products.filter((product) => ids.has(product.id));
  });
  stub(prisma.warehouseInventory, "findMany", async () => []);
  stub(prisma.productInterestScore, "findMany", async () => []);
  stub(prisma.orderItem, "findMany", async () => []);
});

interface ProductPage {
  products: { id: string; name: string; isActive: boolean }[];
  total: number;
  hasMore: boolean;
}
async function search(query: string, offset = 0): Promise<ProductPage> {
  const response = await fetch(
    `${base}/products?organizationId=store&search=${encodeURIComponent(query)}&meta=1&limit=24&offset=${offset}`,
    { headers },
  );
  assert.equal(response.status, 200);
  return response.json();
}

test("organization search reaches every match beyond 240 without duplicates or empty later pages", async () => {
  const ids: string[] = [];
  for (let offset = 0; offset < products.length; offset += 24) {
    const page = await search("latte", offset);
    assert.equal(page.total, products.length);
    assert.equal(page.products.length, Math.min(24, products.length - offset));
    assert.equal(page.hasMore, offset + page.products.length < products.length);
    ids.push(...page.products.map((product) => product.id));
  }
  assert.equal(new Set(ids).size, products.length);
});

test("an older exact name outside the first 240 candidates is returned first", async () => {
  const page = await search("  mgl   cafe latte  ");
  assert.equal(page.products[0]?.name, "Mgl Cafe Latte");
  assert.equal(page.products[0]?.isActive, false, "owners must still find inactive products");
});

function stubPosAccess() {
  stub(prisma.organization, "findUnique", async () => ({ id: "store", status: "ACTIVE", deletedAt: null }));
  stub(prisma.user, "findUnique", async () => ({
    id: "owner",
    role: "USER",
    isActive: true,
    deletedAt: null,
  }));
  stub(prisma.organizationMember, "findFirst", async () => ({
    id: "member",
    organizationId: "store",
    role: "OWNER",
    capabilities: [],
  }));
  stub(prisma.branch, "findUnique", async () => ({ organizationId: "store" }));
}

test("POS returns the full active in-stock catalog without a product count or positive-stock limit", async () => {
  stubPosAccess();
  stub(prisma.product, "findMany", async (args: Prisma.ProductFindManyArgs) => {
    assert.equal(args.take, undefined);
    assert.equal(args.skip, undefined);
    assert.equal(args.where?.stock, undefined);
    assert.equal(args.where?.organizationId, "store");
    assert.equal(args.where?.isActive, true);
    assert.equal(args.where?.supplyType, "IN_STOCK");
    return products.filter((product) => product.isActive);
  });
  const response = await fetch(`${base}/pos/products?branchId=branch`, {
    headers,
  });
  assert.equal(response.status, 200);
  const rows: { id: string }[] = await response.json();
  assert.equal(rows.length, products.length - 1);
  assert.ok(rows.some((product) => product.id === "product-0304"));
  assert.ok(!rows.some((product) => product.id === "product-0493"));
});

test("catalog validation sends no duplicate payload, detects stock changes, and always checks access", async () => {
  stubPosAccess();
  let stock = 10;
  stub(prisma.product, "findMany", async (args: Prisma.ProductFindManyArgs) => {
    assert.equal(args.where?.organizationId, "store");
    assert.equal(args.take, undefined);
    return products.filter((product) => product.isActive).map((product) => ({ ...product, stock }));
  });
  const url = `${base}/pos/products?organizationId=store`;
  const initial = await fetch(url, { headers });
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get("X-MGL-Catalog-Count"), "493");
  assert.match(initial.headers.get("Cache-Control") || "", /private/);
  const etag = initial.headers.get("ETag");
  assert.ok(etag);
  await initial.arrayBuffer();
  const conditional = { ...headers, "If-None-Match": etag };
  const unchanged = await fetch(url, { headers: conditional });
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), "");

  stock = 9;
  const changed = await fetch(url, { headers: conditional });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get("ETag"), etag);
  const rows: { stockQty: number }[] = await changed.json();
  assert.equal(rows[0]?.stockQty, 9);
  const unauthorized = await fetch(url, { headers: { "If-None-Match": etag } });
  assert.equal(unauthorized.status, 401);
  const mismatched = await fetch(`${base}/pos/products?branchId=branch&organizationId=other-store`, { headers: conditional });
  assert.equal(mismatched.status, 403);
});

test("public new-product searches preserve newest order instead of reordering by relevance", async () => {
  stub(prisma.siteSetting, "findUnique", async () => ({ value: "true" }));
  stub(prisma.siteSetting, "findMany", async () => [{ key: "web-products-enabled-store", value: "true" }]);
  stub(prisma.organization, "findMany", async () => [{ id: "store" }]);
  const rows = [
    { ...products[0], name: "Latte 2026", createdAt: new Date("2026-10-30"), images: [{ id: "photo-new", url: "https://example.com/new.jpg" }] },
    { ...products[1], name: "Latte", createdAt: new Date("2025-01-01"), images: [{ id: "photo-old", url: "https://example.com/old.jpg" }] },
  ];
  stub(prisma.product, "count", async () => rows.length);
  stub(prisma.product, "findMany", async (args: Prisma.ProductFindManyArgs) => {
    assert.ok(Array.isArray(args.orderBy));
    assert.deepEqual(args.orderBy[0], { createdAt: "desc" });
    return rows;
  });
  const response = await fetch(`${base}/products?search=latte&sort=newest&meta=1&limit=24`);
  assert.equal(response.status, 200);
  const page = await response.json() as ProductPage;
  assert.deepEqual(page.products.map((product) => product.name), ["Latte 2026", "Latte"]);
});


test("recommended feed prioritizes connected sellers before pagination without exposing connection data", async () => {
  stub(prisma.siteSetting, "findUnique", async () => ({ value: "true" }));
  stub(prisma.siteSetting, "findMany", async () => ["ready", "other"].map((id) => ({ key: `web-products-enabled-${id}`, value: "true" })));
  stub(prisma.organization, "findMany", async () => [
    { id: "ready", email: "shop@example.com", phone: "99112233", qpayEnabled: true, qpayMerchantId: "private-merchant" },
    { id: "other", email: null, phone: null },
  ]);
  const ready = { ...products[0], id: "connected-product", organization: { id: "ready", name: "Ready" }, images: [{ id: "photo", url: "/photo.jpg" }] };
  const other = { ...products[1], id: "other-product", marketplacePriority: 100, organization: { id: "other", name: "Other" }, images: ready.images };
  stub(prisma.product, "count", async () => 2);
  stub(prisma.orderItem, "groupBy", async () => []);
  stub(prisma.productInteraction, "groupBy", async () => []);
  stub(prisma.product, "findMany", async (args: Prisma.ProductFindManyArgs) => {
    assert.equal(args.skip, undefined);
    assert.ok(Array.isArray(args.where?.AND));
    const scope = args.where.AND[1]?.organizationId;
    assert.ok(scope && typeof scope === "object");
    if (scope.in) {
      assert.deepEqual(scope.in, ["ready"]);
      assert.equal(args.take, 10_000);
      return [ready];
    }
    assert.deepEqual(scope.notIn, ["ready"]);
    assert.equal(args.take, 9_999);
    return [other];
  });
  for (const [offset, expected] of [[0, ready.id], [1, other.id]] as const) {
    const response = await fetch(`${base}/products?sort=recommended&meta=1&limit=1&offset=${offset}`);
    assert.equal(response.status, 200);
    const page = await response.json() as ProductPage;
    assert.deepEqual(page.products.map(({ id }) => id), [expected]);
    assert.equal(page.total, 2);
    assert.ok(!JSON.stringify(page).includes("private-merchant"));
    assert.ok(!JSON.stringify(page).includes("shop@example.com"));
  }
});

test("consumer catalog price sort ranks all matches and hydrates each page once", async () => {
  const catalog = products.slice(0, 60).map((row, index) => ({
    ...row,
    price: 100 + index,
    discounts: index === 59 ? [{ percent: 90, validUntil: new Date("2099-01-01") }] : [],
  }));
  stub(prisma.product, "findMany", async (args: Prisma.ProductFindManyArgs) => {
    if (args.select) {
      assert.equal(args.take, undefined, "global sorting cannot truncate candidates");
      return catalog;
    }
    assert.equal(args.skip, undefined, "ranked IDs already represent a page");
    assert.equal(args.take, undefined);
    const conditions = args.where?.AND;
    assert.ok(Array.isArray(conditions));
    const idFilter = conditions[1]?.id;
    assert.ok(idFilter && typeof idFilter === "object" && Array.isArray(idFilter.in));
    const ids = new Set(idFilter.in);
    assert.equal(ids.size, 30);
    // Deliberately return in database order so the route must restore ranked IDs.
    return catalog.filter((row) => ids.has(row.id));
  });
  const pages = [];
  for (const offset of [0, 30]) {
    const response = await fetch(`${base}/products?organizationId=store&catalogSort=priceAsc&meta=1&limit=30&offset=${offset}`, { headers });
    assert.equal(response.status, 200);
    pages.push(await response.json() as ProductPage);
  }
  assert.equal(pages[0].products[0].id, "product-0059");
  assert.equal(pages[0].total, 60);
  assert.equal(pages[0].hasMore, true);
  assert.equal(pages[1].hasMore, false);
  assert.equal(new Set(pages.flatMap((page) => page.products.map((row) => row.id))).size, 60);
});
