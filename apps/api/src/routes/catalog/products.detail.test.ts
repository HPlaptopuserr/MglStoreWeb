import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { prisma, type Prisma } from "@mgl/database";
import router from "./products.routes";
import { invalidatePublicProductListCache } from "../../services/product-list-cache.service";

const storefrontProduct = {
  id: "6aa43734-48d2-4107-858e-5ac24d110b96",
  organizationId: "store",
  name: "MGL MALL",
  price: 6_000_000,
  stock: 1,
  lowStockThreshold: 5,
  unit: "pcs",
  supplyType: "IN_STOCK",
  preorderCapacity: null,
  isActive: true,
  deletedAt: null as Date | null,
  businessCategoryId: null,
  businessCategory: null,
  images: [{ id: "photo", url: "https://example.invalid/photo.jpg" }],
  discounts: [],
  supplierDocument: {
    frontImageUrl: "https://example.invalid/private-front.jpg",
    backImageUrl: "https://example.invalid/private-back.jpg",
  },
  organization: {
    id: "store",
    name: "MGL Plaza",
    logoUrl: null,
    status: "ACTIVE",
    deletedAt: null as Date | null,
    qpayEnabled: false,
    qpayMerchantId: null,
  },
};
type DetailProduct = Omit<typeof storefrontProduct, "organization"> & {
  organization: typeof storefrontProduct.organization | null;
};

interface ProductDetailResponse {
  id: string;
  name: string;
  organization: { name: string };
  supplierDocument?: unknown;
  preorderSupplierFrontImageUrl?: string;
  preorderSupplierBackImageUrl?: string;
}

let product: DetailProduct | null;
let marketplaceSetting: string | null;
let globallyEnabled: boolean;
let server: Server;
let base: string;
const restores: (() => void)[] = [];

function stub(target: object, key: string, implementation: unknown) {
  const previous: unknown = Reflect.get(target, key);
  Reflect.set(target, key, implementation);
  restores.push(() => Reflect.set(target, key, previous));
}

before(async () => {
  const app = express();
  app.use("/api", router);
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

beforeEach(() => {
  product = structuredClone(storefrontProduct);
  marketplaceSetting = null;
  globallyEnabled = true;
  invalidatePublicProductListCache();
  stub(prisma.product, "findUnique", async () => product);
  stub(prisma.product, "findMany", async () => []);
  stub(
    prisma.siteSetting,
    "findUnique",
    async (args: Prisma.SiteSettingFindUniqueArgs) => {
      if (args.where.key === "web-products-enabled") {
        return { value: String(globallyEnabled) };
      }
      assert.equal(args.where.key, "web-products-enabled-store");
      return marketplaceSetting === null ? null : { value: marketplaceSetting };
    },
  );
  stub(prisma.siteSetting, "findMany", async () => []);
});

afterEach(() => {
  while (restores.length) restores.pop()?.();
});

for (const setting of [null, "false", "true"]) {
  test(`public storefront detail opens with marketplace setting ${setting}`, async () => {
    marketplaceSetting = setting;
    const response = await fetch(`${base}/products/${storefrontProduct.id}`);
    assert.equal(response.status, 200);
    const body: ProductDetailResponse = await response.json();
    assert.equal(body.id, storefrontProduct.id);
    assert.equal(body.name, "MGL MALL");
    assert.equal(body.organization.name, "MGL Plaza");
    assert.equal(body.supplierDocument, undefined);
    assert.equal(body.preorderSupplierFrontImageUrl, undefined);
    assert.equal(body.preorderSupplierBackImageUrl, undefined);
  });

  test(`storefront recommendations load with marketplace setting ${setting}`, async () => {
    marketplaceSetting = setting;
    const response = await fetch(
      `${base}/products/${storefrontProduct.id}/recommendations`,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      relatedProducts: [],
      vendorProducts: [],
    });
  });
}

const hiddenStates: { name: string; value: DetailProduct | null }[] = [
  { name: "missing product", value: null },
  {
    name: "inactive product",
    value: { ...storefrontProduct, isActive: false },
  },
  {
    name: "deleted product",
    value: { ...storefrontProduct, deletedAt: new Date() },
  },
  {
    name: "warehouse product",
    value: { ...storefrontProduct, organization: null },
  },
  {
    name: "suspended store",
    value: {
      ...storefrontProduct,
      organization: { ...storefrontProduct.organization, status: "SUSPENDED" },
    },
  },
  {
    name: "deleted store",
    value: {
      ...storefrontProduct,
      organization: {
        ...storefrontProduct.organization,
        deletedAt: new Date(),
      },
    },
  },
];

for (const { name, value } of hiddenStates) {
  test(`public detail and recommendations reject ${name}`, async () => {
    product = value;
    for (const suffix of ["", "/recommendations"]) {
      const response = await fetch(
        `${base}/products/${storefrontProduct.id}${suffix}`,
      );
      assert.equal(response.status, 404);
    }
  });
}

test("global maintenance still hides public detail and recommendations", async () => {
  globallyEnabled = false;
  for (const suffix of ["", "/recommendations"]) {
    const response = await fetch(
      `${base}/products/${storefrontProduct.id}${suffix}`,
    );
    assert.equal(response.status, 404);
  }
});

test("direct storefront access does not opt the store into marketplace discovery", async () => {
  const response = await fetch(`${base}/products?organizationId=store`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
});
