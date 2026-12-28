import restaurantSupplyRoutes from "./restaurant-supply.routes";
import { parseProductImportInventory } from "../../lib/product-import-inventory";
import productRecipeRoutes from "./product-recipes.routes";
import { lockOrganizationInventory } from "../../services/vendor-inventory-warehouse.service";
import {
  assertProductInventoryOwnership,
  WarehouseProductOwnershipError,
} from "../../services/warehouse-product-ownership";
import { readOrganizationInventorySummary } from "../../services/organization-inventory-summary";
import {
  parseStockCheckInput,
  saveBusinessStockCheck,
  StockCheckError,
} from "../../services/business-stock-check.service";
import { vendorProductReadScope } from "../../services/warehouse-product-scope";
import { syncProductStock } from "../../services/inventory.service";
import { productMutationErrorResponse } from "../../lib/product-mutation-errors";
import { resolveProductInventoryWarehouse } from "../../services/vendor-inventory-warehouse.service";
import { enrichMasterCatalog } from "../../services/catalog-enrichment/service";
import { findMasterCatalogIds } from "../../services/master-catalog-search.service";
import {
  CatalogEditError,
  catalogEditSelect,
  saveCatalogEdit,
} from "../../services/master-catalog-editor.service";
import { Prisma } from "@mgl/database";
import { Router, type Response, type Router as ExpressRouter } from "express";
import multer from "multer";
import * as XLSX from "xlsx";
import crypto from "crypto";
import JSZip from "jszip";
import { InventoryReason, prisma } from "@mgl/database";
import type { PrismaClient } from "@prisma/client";
import {
  EBARIMT_GROCERY_FALLBACK_CLASSIFICATION_CODE,
  EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE,
  EBARIMT_VAT_FREE_PRODUCT_CODES,
  EBARIMT_VAT_ZERO_PRODUCT_CODES,
  calculateProductTierPrice,
  isProductPriceTier,
  Permission,
  isRestaurantProductType,
  hasPlatformPermission,
  isEbarimtTaxType,
  isFullAdmin,
  isValidEbarimtClassificationCode,
  isValidEbarimtTaxProductCode,
  fromPosStoredStockQuantity,
  normalizePosMeasureUnit,
  requiresEbarimtTaxProductCode,
  SELF_SERVICE_TAKEAWAY_PACKAGING_FEE,
  SELF_SERVICE_TAKEAWAY_PACKAGING_SKU,
  toPosStoredStockQuantity,
} from "@mgl/types";
import { optionalAuth, requireAuth } from "../../middleware/auth";
import {
  requireOrgPermission,
  assertOrgPermission,
  resolvePermissionsForOrg,
} from "../../services/permission.service";
import {
  areWebProductsGloballyEnabled,
  canBypassAllWebProductsVisibility,
  canBypassWebProductsVisibility,
  getWebProductsEnabledOrganizationIds,
  hasPublicProductCatalogQuality,
  hasPublicProductState,
  PUBLIC_PRODUCT_STATE_FILTER,
} from "../../services/product-visibility.service";
import { getReviewStatusForVendorMutation } from "../../services/vendor-content-review.service";
import {
  buildProductSearchWhere,
  scoreProductSimilarity,
  scoreProductForSearch,
} from "../../services/product-discovery.service";
import {
  getProductInterestProfile,
  ProductInteractionType,
  recordProductInteraction,
  scoreProductForInterest,
} from "../../services/product-personalization.service";
import {
  addMasterProductAlias,
  normalizeMasterBarcode,
  normalizeMasterName,
  resolveMasterProduct,
} from "../../services/master-product.service";
import {
  productImageOrderBy,
  toOrderedProductImages,
} from "../../lib/product-images";
import { ProductImageDeliveryError } from "../../lib/product-image-errors";
import { loadProductImage } from "../../services/product-image-delivery.service";
import { getPreorderCapacityProgress } from "../../services/preorder-capacity.service";
import {
  getKhanBankPreorderRates,
  InvalidPreorderPriceError,
  PREORDER_MARKUP_PERCENT,
  resolvePreorderPrice,
  toPreorderPriceMetadata,
} from "../../services/khan-bank-exchange-rate.service";
import {
  extractExcelImages,
  optimizeProductImageBuffer,
  uploadBufferToSupabase,
  PRODUCT_COL_MAP,
  PRODUCT_IMPORT_FILE_SIZE_LIMIT_BYTES,
  normalizeExcelRow,
  getExcelRowIndex,
  resolveCol,
  addCategoryDropdownToWorkbook,
  buildBusinessCategoryChoices,
  resolveBusinessCategoryIdFromChoices,
} from "../../lib/excel-import";
import { TtlCache } from "../../lib/ttl-cache";
import {
  hasConnectedStorefront,
  orderRecommendedProductFeed,
  storefrontConnectionSelect,
} from "../../services/product-feed-ordering.service";
import {
  invalidatePublicProductListCache,
  productListCache,
} from "../../services/product-list-cache.service";
import { findOrganizationCatalogSearchPage } from "../../services/organization-catalog-search.service";
import { findStoreCatalogSortPage, parseStoreCatalogSort } from "../../services/store-catalog-sort.service";
import { normalizeLowStockThreshold } from "../../lib/low-stock";

const router: ExpressRouter = Router();
const PRODUCT_IMAGE_CACHE_CONTROL =
  "public, max-age=3600, stale-while-revalidate=86400";

router.get(
  "/vendor/preorder-exchange-rates",
  requireAuth,
  async (_req, res) => {
    try {
      const { rates, fetchedAt } = await getKhanBankPreorderRates();
      return res.json({
        rates,
        fetchedAt: fetchedAt.toISOString(),
        source: "KHAN_BANK_SELL_RATE",
        markupPercent: PREORDER_MARKUP_PERCENT,
      });
    } catch (error) {
      console.error("[preorder exchange rates]", error);
      return res
        .status(502)
        .json({ message: "ХААН Банкны ханш татаж чадсангүй" });
    }
  },
);
type RecommendationSignals = {
  purchasedQuantityByProductId: Map<string, number>;
  recentInteractionsByProductId: Map<string, number>;
};
const recommendationSignalCache = new TtlCache<Promise<RecommendationSignals>>(
  100,
  5 * 60_000,
);

function getRecommendationSignals(
  productIds: string[],
): Promise<RecommendationSignals> {
  const cacheKey = crypto
    .createHash("sha1")
    .update([...productIds].sort().join(","))
    .digest("hex");
  const cached = recommendationSignalCache.get(cacheKey);
  if (cached) return cached;

  const pending = Promise.all([
    prisma.orderItem.groupBy({
      by: ["productId"],
      where: {
        productId: { in: productIds },
        order: { deletedAt: null, status: { not: "CANCELLED" } },
      },
      _sum: { quantity: true },
    }),
    prisma.productInteraction.groupBy({
      by: ["productId"],
      where: {
        productId: { in: productIds },
        createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) },
      },
      _count: { _all: true },
    }),
  ]).then(([purchases, interactions]) => ({
    purchasedQuantityByProductId: new Map(
      purchases.map((item) => [item.productId, item._sum.quantity || 0]),
    ),
    recentInteractionsByProductId: new Map(
      interactions.map((item) => [item.productId || "", item._count._all]),
    ),
  }));

  recommendationSignalCache.set(cacheKey, pending);
  return pending;
}

function getProductListCacheKey(req: Parameters<typeof optionalAuth>[0]) {
  const identity =
    (req as typeof req & { user?: { userId?: string } }).user?.userId ||
    String(req.query.visitorId || "guest");
  return `${identity}:${req.originalUrl}`;
}

function setProductCacheHeaders(res: Response, isPersonalized: boolean) {
  res.setHeader("Vary", "Authorization, Cookie");
  res.setHeader(
    "Cache-Control",
    isPersonalized
      ? "private, max-age=30, stale-while-revalidate=30"
      : "public, max-age=30, s-maxage=45, stale-while-revalidate=60",
  );
}

router.use("/products", (req, res, next) => {
  const isTrackingEvent = req.path === "/events";
  if (req.method !== "GET" && !isTrackingEvent) {
    res.once("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        invalidatePublicProductListCache();
        recommendationSignalCache.clear();
      }
    });
  }
  next();
});

function canAccessMasterCatalogAdmin(req: Parameters<typeof requireAuth>[0]) {
  const role = (req as typeof req & { user?: { role?: string } }).user?.role;
  return Boolean(
    role &&
    (isFullAdmin(role) ||
      hasPlatformPermission(role, Permission.MANAGE_SITE_SETTINGS) ||
      hasPlatformPermission(role, Permission.MANAGE_WAREHOUSES)),
  );
}

async function buildMasterCatalogDataset(
  search = "",
  take?: number,
  scopeIds?: string[],
) {
  const since = new Date();
  since.setDate(since.getDate() - 90);
  const orderedIds =
    scopeIds ??
    (search.trim() ? await findMasterCatalogIds(search) : undefined);
  const masters = await prisma.masterProduct.findMany({
    where: {
      status: "ACTIVE",
      ...(orderedIds ? { id: { in: orderedIds } } : {}),
    },
    select: {
      id: true,
      canonicalName: true,
      barcode: true,
      brand: true,
      unit: true,
      categoryName: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      products: {
        where: { deletedAt: null },
        select: { id: true, organizationId: true, isActive: true },
      },
      aliases: { select: { value: true }, take: 20 },
    },
    orderBy: { canonicalName: "asc" },
    ...(take ? { take } : {}),
  });
  if (orderedIds) {
    const ranks = new Map(orderedIds.map((id, index) => [id, index]));
    masters.sort((a, b) => (ranks.get(a.id) ?? 0) - (ranks.get(b.id) ?? 0));
  }
  const productToMaster = new Map<string, string>();
  masters.forEach((master) =>
    master.products.forEach((product) =>
      productToMaster.set(product.id, master.id),
    ),
  );
  const productIds = [...productToMaster.keys()];
  const [onlineSales, posSales, stockRequests, inventory] = productIds.length
    ? await Promise.all([
        prisma.orderItem.groupBy({
          by: ["productId"],
          where: {
            productId: { in: productIds },
            order: {
              status: { not: "CANCELLED" },
              deletedAt: null,
              createdAt: { gte: since },
            },
          },
          _sum: { quantity: true },
        }),
        prisma.posSaleLine.groupBy({
          by: ["productId"],
          where: {
            productId: { in: productIds },
            sale: { status: "COMPLETED", createdAt: { gte: since } },
          },
          _sum: { qty: true },
        }),
        prisma.warehouseStockRequestItem.groupBy({
          by: ["productId"],
          where: {
            productId: { in: productIds },
            request: {
              status: { notIn: ["CANCELLED", "REJECTED"] },
              createdAt: { gte: since },
            },
          },
          _sum: { quantity: true },
        }),
        prisma.warehouseInventory.groupBy({
          by: ["productId"],
          where: { productId: { in: productIds } },
          _sum: { quantity: true },
        }),
      ])
    : [[], [], [], []];
  const aggregate = (rows: Array<{ productId: string; quantity: number }>) => {
    const totals = new Map<string, number>();
    rows.forEach((row) => {
      const masterId = productToMaster.get(row.productId);
      if (masterId)
        totals.set(masterId, (totals.get(masterId) || 0) + row.quantity);
    });
    return totals;
  };
  const sales = aggregate([
    ...onlineSales.map((row) => ({
      productId: row.productId,
      quantity: row._sum.quantity || 0,
    })),
    ...posSales.map((row) => ({
      productId: row.productId,
      quantity: Number(row._sum.qty || 0),
    })),
  ]);
  const requests = aggregate(
    stockRequests.map((row) => ({
      productId: row.productId,
      quantity: row._sum.quantity || 0,
    })),
  );
  const stock = aggregate(
    inventory.map((row) => ({
      productId: row.productId,
      quantity: row._sum.quantity || 0,
    })),
  );

  return masters.map((master) => ({
    id: master.id,
    canonicalName: master.canonicalName,
    barcode: master.barcode,
    brand: master.brand,
    unit: master.unit,
    categoryName: master.categoryName,
    aliases: master.aliases.map((alias) => alias.value),
    linkedProductCount: master.products.length,
    organizationCount: new Set(
      master.products.flatMap((product) =>
        product.organizationId ? [product.organizationId] : [],
      ),
    ).size,
    activeProductCount: master.products.filter((product) => product.isActive)
      .length,
    systemSoldQuantity90d: sales.get(master.id) || 0,
    systemRequestedQuantity90d: requests.get(master.id) || 0,
    systemStock: stock.get(master.id) || 0,
    createdAt: master.createdAt.toISOString(),
    updatedAt: master.updatedAt.toISOString(),
  }));
}

async function assertProductMutationPermission(
  req: Parameters<typeof assertOrgPermission>[0],
  res: Parameters<typeof assertOrgPermission>[1],
  product: {
    organizationId: string | null;
    managedByWarehouseId: string | null;
  },
) {
  if (!product.managedByWarehouseId) {
    if (!product.organizationId) {
      res.status(403).json({ message: "Барааны эзэмшигч олдсонгүй" });
      return false;
    }
    return assertOrgPermission(
      req,
      res,
      product.organizationId,
      Permission.MANAGE_PRODUCTS,
    );
  }

  if (product.organizationId) {
    res.status(409).json({
      message:
        "Vendor болон агуулахын барааны эзэмшил зөрсөн байна. Эхлээд бүртгэлийг тулгана уу.",
    });
    return false;
  }

  const user = (
    req as typeof req & {
      user?: { userId?: string; role?: string };
    }
  ).user;
  const platformAllowed =
    Boolean(user?.role) &&
    (isFullAdmin(user!.role!) ||
      hasPlatformPermission(user!.role!, Permission.MANAGE_WAREHOUSES));
  const operatorAllowed = user?.userId
    ? Boolean(
        await prisma.warehouseSetupToken.findFirst({
          where: {
            userId: user.userId,
            warehouseId: product.managedByWarehouseId,
            usedAt: { not: null },
          },
          select: { id: true },
        }),
      )
    : false;

  if (!platformAllowed && !operatorAllowed) {
    res.status(403).json({
      code: "WAREHOUSE_MANAGED_PRODUCT",
      message: "Энэ барааг зөвхөн бүртгэсэн агуулах өөрчлөх боломжтой",
    });
    return null;
  }
  return { warehouseManaged: true };
}

type Tx = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

interface ProductMutationIdentity {
  id: string;
  organizationId: string | null;
  managedByWarehouseId: string | null;
}

/** Lock and revalidate ownership after the request's permission check. */
async function assertProductInventoryMutation(
  tx: Tx,
  expected: ProductMutationIdentity,
  allowArchived = false,
) {
  await lockOrganizationInventory(tx, expected.organizationId);
  await assertProductInventoryOwnership(tx, [expected.id]);
  const current = await tx.product.findUniqueOrThrow({
    where: { id: expected.id },
    select: {
      organizationId: true,
      managedByWarehouseId: true,
      deletedAt: true,
    },
  });
  if (
    current.organizationId !== expected.organizationId ||
    current.managedByWarehouseId !== expected.managedByWarehouseId ||
    (!allowArchived && current.deletedAt !== null)
  ) {
    throw new WarehouseProductOwnershipError();
  }
}

const normalizeSupplyType = (value: unknown) =>
  String(value || "")
    .trim()
    .toUpperCase() === "CHINA_PREORDER"
    ? "CHINA_PREORDER"
    : "IN_STOCK";

const normalizePreorderLeadTimeDays = (value: unknown) => {
  if (value === undefined || value === null || value === "") return null;
  const parsed = parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 365) return undefined;
  return parsed;
};

const normalizePreorderCapacity = (value: unknown) => {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1_000_000) {
    return undefined;
  }
  return parsed;
};

const normalizeSupplierDocumentImage = (value: unknown) => {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const normalized = String(value).trim();
  return normalized || null;
};

const PREORDER_PRODUCTS_FEATURE_KEY = "preorder-products-enabled";
const TRUE_VALUES = new Set(["1", "true", "on", "yes"]);
const TAX_TYPES = new Set(["VAT_ABLE", "VAT_FREE", "VAT_ZERO", "NOT_VAT"]);
const RESTAURANT_MENU_CATEGORY_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const KITCHEN_STATIONS = new Set(["HOT_KITCHEN", "COLD_KITCHEN", "BAR"]);

const normalizeTaxType = (value: unknown) => {
  const normalized = String(value || "VAT_ABLE")
    .trim()
    .toUpperCase();
  return isEbarimtTaxType(normalized) ? normalized : "VAT_ABLE";
};

const normalizePercent = (value: unknown, fallback = 0) => {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 2) return undefined;
  return parsed;
};

const normalizeClassificationCode = (
  value: unknown,
  fallback = EBARIMT_GROCERY_FALLBACK_CLASSIFICATION_CODE,
) => String(value || fallback).trim() || fallback;

const normalizeOptionalText = (value: unknown) => {
  const text = String(value ?? "").trim();
  return text || null;
};

const normalizeTaxProductCode = (taxType: unknown, value: unknown) =>
  requiresEbarimtTaxProductCode(taxType) ? normalizeOptionalText(value) : null;

const getEbarimtTaxValidationError = (
  taxType: unknown,
  classificationCode: unknown,
  taxProductCode: unknown,
) => {
  if (!isValidEbarimtClassificationCode(classificationCode)) {
    return "Нэгдсэн ангиллын код 7 оронтой тоо байна";
  }
  if (!isValidEbarimtTaxProductCode(taxType, taxProductCode)) {
    return `${taxType} төрөлд албан жагсаалтын 3 оронтой татварын код шаардлагатай`;
  }
  return null;
};

const normalizeRestaurantMenuCategory = (value: unknown) => {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  return RESTAURANT_MENU_CATEGORY_CODE.test(normalized) ? normalized : null;
};

const normalizeKitchenStation = (value: unknown) => {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  return KITCHEN_STATIONS.has(normalized) ? normalized : null;
};

const normalizePreparationMinutes = (value: unknown) => {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 1440) {
    return undefined;
  }
  return parsed;
};

const normalizeTakeawayPackagingFee = (value: unknown, fallback = 0) => {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10_000_000) {
    return undefined;
  }
  return parsed;
};

const normalizePiecePackSize = (value: unknown, fallback: number) => {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10_000) {
    return undefined;
  }
  return parsed;
};

function emptyProductInterestProfile() {
  return {
    productScores: new Map<string, number>(),
    categoryScores: new Map<string, number>(),
    organizationScores: new Map<string, number>(),
    keywordScores: new Map<string, number>(),
    hasSignals: false,
  };
}

async function getSafeProductInterestProfile(input: {
  userId?: string | null;
  visitorId?: string | null;
}) {
  try {
    return await getProductInterestProfile(input);
  } catch (error) {
    console.warn("[products] personalization skipped", error);
    return emptyProductInterestProfile();
  }
}

const getExpirySortValue = (value?: Date | string | null) => {
  if (!value) return Number.POSITIVE_INFINITY;
  const time =
    value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
};

function deterministicRecommendationNoise(seed: string, productId: string) {
  const digest = crypto
    .createHash("sha256")
    .update(`${seed}:${productId}`)
    .digest();
  return digest.readUInt32BE(0) / 0xffffffff;
}

function productRecommendationScore(
  product: {
    id: string;
    marketplacePriority?: number | null;
    createdAt: Date | string;
    stock?: number | null;
    supplyType?: string | null;
    interestScore?: number;
    discounts?: Array<{ percent: number }>;
    organization?: {
      rating?: number | null;
      reviewCount?: number | null;
    } | null;
  },
  signals: { purchasedQuantity: number; recentInteractions: number },
  seed: string,
) {
  const ageDays = Math.max(
    0,
    (Date.now() - new Date(product.createdAt).getTime()) / 86_400_000,
  );
  const priorityScore = Math.min(
    40,
    Math.log1p(product.marketplacePriority || 0) * 6,
  );
  const interestScore = Math.min(
    45,
    Math.log1p(Math.max(0, product.interestScore || 0)) * 9,
  );
  const purchaseScore = Math.min(
    18,
    Math.log1p(signals.purchasedQuantity) * 5.5,
  );
  const trendingScore = Math.min(
    16,
    Math.log1p(signals.recentInteractions) * 5,
  );
  const freshnessScore = Math.max(0, 12 * (1 - ageDays / 45));
  const discountScore = Math.min(
    10,
    Math.max(0, product.discounts?.[0]?.percent || 0) / 5,
  );
  const rating = product.organization?.rating ?? 5;
  const ratingScore =
    Math.max(0, rating - 3.5) * 4 +
    Math.min(3, Math.log1p(product.organization?.reviewCount || 0) * 0.45);
  const availabilityScore =
    product.supplyType === "CHINA_PREORDER" || (product.stock || 0) > 0 ? 2 : 0;
  const explorationScore =
    deterministicRecommendationNoise(seed, product.id) * 7;

  return (
    priorityScore +
    interestScore +
    purchaseScore +
    trendingScore +
    freshnessScore +
    discountScore +
    ratingScore +
    availabilityScore +
    explorationScore
  );
}

function normalizeMarketplacePriority(value: unknown, fallback = 0) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 1_000_000) {
    return undefined;
  }
  return parsed;
}

type ProductSpecificationInput = {
  label: string;
  value: string;
};

function normalizeProductSpecifications(
  value: unknown,
): ProductSpecificationInput[] | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return [];
  if (!Array.isArray(value) || value.length > 40) return undefined;

  const normalized: ProductSpecificationInput[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return undefined;
    const record = item as Record<string, unknown>;
    const label = typeof record.label === "string" ? record.label.trim() : "";
    const detailValue =
      typeof record.value === "string" ? record.value.trim() : "";
    if (!label && !detailValue) continue;
    if (
      !label ||
      !detailValue ||
      label.length > 80 ||
      detailValue.length > 500
    ) {
      return undefined;
    }
    normalized.push({ label, value: detailValue });
  }

  return normalized;
}

const getStartOfToday = () => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
};

const isTruthyQueryValue = (value: unknown) =>
  TRUE_VALUES.has(
    String(value ?? "")
      .trim()
      .toLowerCase(),
  );

const getInventoryExpiryFilter = (includeExpired: boolean) =>
  includeExpired ? { not: null } : { gte: getStartOfToday() };

const parseOptionalExpiryDate = (value: unknown) => {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return undefined;
    return new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
  }
  const date = new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
};

const MAX_PRODUCT_IMAGE_COUNT = 5;
const MAX_INLINE_PRODUCT_IMAGE_LENGTH = 2_500_000;

function normalizeProductImageUrls(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_PRODUCT_IMAGE_COUNT) {
    return null;
  }

  const urls: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const url = item.trim();
    const isRemoteUrl = /^https?:\/\//i.test(url) || url.startsWith("/api/");
    const isInlineImage = /^data:image\/(?:jpeg|png|gif|webp);base64,/i.test(
      url,
    );
    if (
      !url ||
      (!isRemoteUrl && !isInlineImage) ||
      (isInlineImage && url.length > MAX_INLINE_PRODUCT_IMAGE_LENGTH)
    ) {
      return null;
    }
    urls.push(url);
  }
  return urls;
}

async function getImportBusinessCategoryChoices() {
  const categories = await prisma.businessCategory.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, slug: true, parentId: true },
  });
  return buildBusinessCategoryChoices(categories);
}

async function findProductExpiryDate(
  tx: Tx,
  productId: string,
  includeExpired = true,
) {
  const inventory = await tx.warehouseInventory.findFirst({
    where: {
      productId,
      quantity: { gt: 0 },
      expiryDate: getInventoryExpiryFilter(includeExpired),
    },
    select: { expiryDate: true },
    orderBy: { expiryDate: "asc" },
  });

  return inventory?.expiryDate ?? null;
}

async function upsertVendorProductInventory(
  tx: Tx,
  input: {
    organizationId: string | null;
    productId: string;
    stock?: number;
    stockProvided: boolean;
    expiryDate?: Date | null;
    expiryDateProvided: boolean;
    createdById?: string | null;
  },
) {
  if (!input.stockProvided && !input.expiryDateProvided) {
    if (!input.organizationId) return;
    const sharedCatalog = await tx.warehouse.findUnique({
      where: { catalogOrganizationId: input.organizationId },
      select: { id: true },
    });
    if (!sharedCatalog) return;
  }

  const warehouseId = await resolveProductInventoryWarehouse(
    tx,
    input.organizationId,
    input.productId,
    input.createdById,
  );

  if (!warehouseId) return;

  const existing = await tx.warehouseInventory.findUnique({
    where: {
      warehouseId_productId: { warehouseId, productId: input.productId },
    },
    select: { quantity: true },
  });
  const oldQuantity = existing?.quantity ?? 0;
  const nextQuantity = input.stockProvided ? (input.stock ?? 0) : oldQuantity;

  if (!existing && nextQuantity <= 0 && !input.expiryDateProvided) return;

  if (existing) {
    await tx.warehouseInventory.update({
      where: {
        warehouseId_productId: { warehouseId, productId: input.productId },
      },
      data: {
        ...(input.stockProvided ? { quantity: nextQuantity } : {}),
        ...(input.expiryDateProvided
          ? { expiryDate: input.expiryDate ?? null }
          : {}),
        ...(input.stockProvided && nextQuantity > oldQuantity
          ? { lastRestockedAt: new Date() }
          : {}),
      },
    });
  } else {
    await tx.warehouseInventory.create({
      data: {
        warehouseId,
        productId: input.productId,
        quantity: nextQuantity,
        expiryDate: input.expiryDateProvided
          ? (input.expiryDate ?? null)
          : null,
        lastRestockedAt: nextQuantity > 0 ? new Date() : null,
      },
    });
  }

  const diff = nextQuantity - oldQuantity;
  if (input.stockProvided && diff !== 0) {
    await tx.inventoryLedger.create({
      data: {
        productId: input.productId,
        warehouseId,
        change: diff,
        reason: existing
          ? InventoryReason.RESTOCK
          : InventoryReason.INITIAL_STOCK,
        note: "Vendor барааны нөөц шинэчилсэн",
        createdById: input.createdById ?? null,
      },
    });
  }

  if (input.stockProvided) {
    await syncProductStock(tx, input.productId);
  }
}

async function isOrgFeatureEnabled(
  organizationId: string,
  featureKey: string,
  defaultEnabled = false,
) {
  const setting = await prisma.siteSetting.findUnique({
    where: { key: `${featureKey}-${organizationId}` },
    select: { value: true },
  });
  const raw = setting?.value;
  if (raw === undefined || raw === null || raw === "") return defaultEnabled;
  return TRUE_VALUES.has(String(raw).trim().toLowerCase());
}

async function getDefaultRestaurantClassificationCode(organizationId: string) {
  const setting = await prisma.siteSetting.findUnique({
    where: { key: `self-service-mode-${organizationId}` },
    select: { value: true },
  });
  return setting?.value.trim().toUpperCase() === "CAFE"
    ? "6340000"
    : EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE;
}

async function getDefaultTakeawayPackagingFee(organizationId: string) {
  const setting = await prisma.siteSetting.findUnique({
    where: { key: `self-service-mode-${organizationId}` },
    select: { value: true },
  });
  return setting?.value.trim().toUpperCase() === "CAFE"
    ? 0
    : SELF_SERVICE_TAKEAWAY_PACKAGING_FEE;
}

/* ─── GET /products/:id/primary-image ───────────────────────────────── */
router.get("/products/:id/primary-image", async (req, res) => {
  const requestId = crypto.randomUUID();
  try {
    const image = await prisma.productImage.findFirst({
      where: { productId: req.params.id },
      select: { url: true },
      orderBy: productImageOrderBy(),
    });
    const result = await loadProductImage(image?.url, process.env.SUPABASE_URL);
    res.setHeader("Cache-Control", PRODUCT_IMAGE_CACHE_CONTROL);
    res.type(result.contentType);
    return res.send(result.body);
  } catch (error) {
    const failure =
      error instanceof ProductImageDeliveryError
        ? error
        : new ProductImageDeliveryError("IMAGE_LOAD_FAILED");
    console.error("product primary image error", {
      requestId,
      productId: req.params.id,
      code: failure.code,
      status: failure.status,
      ...failure.diagnostics,
    });
    // Never cache an outage response after the storage service recovers.
    res.setHeader("Cache-Control", "no-store");
    return res.status(failure.status).json(failure.toResponse(requestId));
  }
});

router.get("/products/health", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  return res.json({
    supabaseUrl: process.env.SUPABASE_URL ? "set" : "MISSING",
    supabaseKey: process.env.SUPABASE_SERVICE_KEY ? "set" : "MISSING",
    nodeEnv: process.env.NODE_ENV || "not set",
    revision: String(
      process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT_SHA || "unknown",
    ).slice(0, 8),
  });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PRODUCT_IMPORT_FILE_SIZE_LIMIT_BYTES },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
      "text/csv",
    ];
    cb(
      null,
      allowed.includes(file.mimetype) ||
        file.originalname.endsWith(".xlsx") ||
        file.originalname.endsWith(".xls"),
    );
  },
});

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB per image
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Зөвхөн JPG, PNG, WebP, GIF зурагнууд зөвшөөрөгдөнө"));
    }
  },
});

async function resolveBusinessCategoryFilter(categoryIdOrSlug: string) {
  const category = await prisma.businessCategory.findFirst({
    where: {
      OR: [{ id: categoryIdOrSlug }, { slug: categoryIdOrSlug }],
      isActive: true,
    },
    select: { id: true },
  });
  if (!category) return [categoryIdOrSlug];

  const allCategories = await prisma.businessCategory.findMany({
    where: { isActive: true },
    select: { id: true, parentId: true },
  });
  const byParent = new Map<string, string[]>();
  for (const item of allCategories) {
    if (!item.parentId) continue;
    byParent.set(item.parentId, [
      ...(byParent.get(item.parentId) || []),
      item.id,
    ]);
  }

  const ids = new Set<string>([category.id]);
  const visit = (parentId: string) => {
    for (const childId of byParent.get(parentId) || []) {
      if (ids.has(childId)) continue;
      ids.add(childId);
      visit(childId);
    }
  };
  visit(category.id);
  return [...ids];
}

/* ─── GET /products/organization-catalog ────────────────────────────── */
router.get("/products/organization-catalog", optionalAuth, async (req, res) => {
  try {
    const limit = Math.min(
      30,
      Math.max(1, Number.parseInt(String(req.query.limit || "15"), 10) || 15),
    );
    if (!(await areWebProductsGloballyEnabled())) {
      return res.json({ organizations: [] });
    }

    const visibleOrganizationIds = await getWebProductsEnabledOrganizationIds();
    const organizations = await prisma.organization.findMany({
      where: {
        id: { in: visibleOrganizationIds },
        status: "ACTIVE",
        deletedAt: null,
        products: {
          some: {
            ...PUBLIC_PRODUCT_STATE_FILTER,
          },
        },
      },
      orderBy: { name: "asc" },
      select: {
        ...storefrontConnectionSelect,
        id: true,
        name: true,
        logoUrl: true,
        rating: true,
        reviewCount: true,
        soldCount: true,
        customerCount: true,
        _count: {
          select: {
            products: {
              where: {
                ...PUBLIC_PRODUCT_STATE_FILTER,
              },
            },
          },
        },
      },
    });

    const rows = await Promise.all(
      [...organizations]
        .sort(
          (a, b) =>
            Number(hasConnectedStorefront(b)) -
            Number(hasConnectedStorefront(a)),
        )
        .map(async (organization) => {
          const products = await prisma.product.findMany({
            where: {
              organizationId: organization.id,
              ...PUBLIC_PRODUCT_STATE_FILTER,
            },
            orderBy: [{ marketplacePriority: "desc" }, { createdAt: "desc" }],
            take: limit,
            include: {
              images: {
                select: { id: true, url: true },
                orderBy: productImageOrderBy(),
                take: 1,
              },
              businessCategory: {
                select: {
                  id: true,
                  name: true,
                  slug: true,
                  parent: { select: { id: true, name: true, slug: true } },
                },
              },
              organization: {
                select: {
                  id: true,
                  name: true,
                  logoUrl: true,
                  rating: true,
                  reviewCount: true,
                  soldCount: true,
                },
              },
              discounts: {
                where: { isActive: true, validUntil: { gte: new Date() } },
                select: { percent: true, validUntil: true },
                take: 1,
              },
            },
          });
          const preorderCapacityByProductId = await getPreorderCapacityProgress(
            prisma,
            products,
          );
          return {
            organization: {
              id: organization.id,
              name: organization.name,
              logoUrl: organization.logoUrl,
              rating: organization.rating,
              reviewCount: organization.reviewCount,
              soldCount: organization.soldCount,
              customerCount: organization.customerCount,
              productCount: organization._count.products,
            },
            products: products.map((product) => ({
              ...product,
              stock: fromPosStoredStockQuantity(product.stock, product.unit),
              ...preorderCapacityByProductId.get(product.id),
            })),
          };
        }),
    );

    return res.json({ organizations: rows });
  } catch (error) {
    console.error("organization product catalog error", error);
    return res
      .status(500)
      .json({ message: "Байгууллагын бараануудыг авахад алдаа гарлаа" });
  }
});

/* ─── GET /products ─────────────────────────────────────────────────── */
router.get("/products", optionalAuth, async (req, res) => {
  try {
    const { organizationId, businessCategoryId } = req.query as Record<
      string,
      string
    >;
    const restaurantMenuOnly = isTruthyQueryValue(req.query.restaurantMenu);
    const search = String(req.query.search ?? req.query.q ?? "").trim();
    const supplyType = String(
      req.query.type || req.query.supplyType || "",
    ).trim();
    const sort = String(req.query.sort || "newest").trim();
    const recommendationSeed =
      String(req.query.recommendationSeed || "")
        .trim()
        .slice(0, 128) || new Date().toISOString().slice(0, 10);
    const stockFilter = String(req.query.stock || "").trim();
    const productStatus = String(req.query.productStatus || "").trim();
    const taxSetup = String(req.query.taxSetup || "").trim();
    const discountOnly = isTruthyQueryValue(req.query.discount);
    const priceMin = Number(req.query.priceMin);
    const priceMax = Number(req.query.priceMax);
    const visitorId = String(req.query.visitorId || "").trim();
    const requestedProductIds = [
      ...new Set(
        String(req.query.ids || "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ].slice(0, 100);
    const requestedOrganizationIds = [
      ...new Set(
        String(req.query.organizationIds || "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ].slice(0, 20);
    const isPersonalized = Boolean(
      visitorId ||
      (req as typeof req & { user?: { userId?: string } }).user?.userId,
    );
    const exactBarcode =
      typeof req.query.barcode === "string" ? req.query.barcode.trim() : "";
    const inventorySummaryRequested = isTruthyQueryValue(
      req.query.inventorySummary,
    );
    const bypassProductCache = Boolean(
      exactBarcode || inventorySummaryRequested,
    );
    const productCacheKey = getProductListCacheKey(req);
    const cachedProducts = bypassProductCache
      ? undefined
      : productListCache.get(productCacheKey);
    if (cachedProducts !== undefined) {
      setProductCacheHeaders(res, isPersonalized);
      if (bypassProductCache) res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-MGL-Cache", "HIT");
      return res.json(cachedProducts);
    }
    const includeExpiredInventory = isTruthyQueryValue(
      req.query.includeExpiredInventory,
    );
    const requestedOrganizationId = organizationId
      ? String(organizationId)
      : "";
    const rawLimit = parseInt(String(req.query.limit || ""), 10);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 0;
    const rawOffset = parseInt(String(req.query.offset || ""), 10);
    const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;
    const includeMeta = isTruthyQueryValue(req.query.meta);
    const compact = isTruthyQueryValue(req.query.compact);
    const webEligibleOnly = isTruthyQueryValue(req.query.webEligibleOnly);
    const canBypassAllVisibility = canBypassAllWebProductsVisibility(req);
    const canBypassRequestedOrg = requestedOrganizationId
      ? await canBypassWebProductsVisibility(req, requestedOrganizationId)
      : false;
    const isOwnOrganizationCatalog =
      Boolean(requestedOrganizationId) && canBypassRequestedOrg;
    const includePosReceiptLots =
      isOwnOrganizationCatalog &&
      isTruthyQueryValue(req.query.includePosReceiptLots);
    const includeInactive =
      isTruthyQueryValue(req.query.includeInactive) &&
      (canBypassAllVisibility || canBypassRequestedOrg);

    const where: any = {
      ...vendorProductReadScope(),
      deletedAt: null,
      AND: [
        {
          OR: [
            { sku: null },
            { sku: { not: SELF_SERVICE_TAKEAWAY_PACKAGING_SKU } },
          ],
        },
      ],
      organization: { deletedAt: null, status: "ACTIVE" },
    };
    if (!isOwnOrganizationCatalog && !includeInactive) {
      Object.assign(where, PUBLIC_PRODUCT_STATE_FILTER);
    }
    if (exactBarcode) {
      where.AND.push({
        OR: [
          { barcode: exactBarcode },
          { barcodeAliases: { has: exactBarcode } },
          { sku: exactBarcode },
        ],
      });
    }
    if (organizationId) where.organizationId = organizationId;
    if (!organizationId && requestedOrganizationIds.length > 0) {
      where.organizationId = { in: requestedOrganizationIds };
    }
    if (requestedProductIds.length > 0) where.id = { in: requestedProductIds };
    if (restaurantMenuOnly) where.isRestaurantMenuItem = true;
    if (productStatus === "active") where.isActive = true;
    if (productStatus === "inactive") where.isActive = false;
    if (supplyType === "stock") where.supplyType = { not: "CHINA_PREORDER" };
    if (supplyType === "preorder") where.supplyType = "CHINA_PREORDER";
    const taxSetupFilter =
      taxSetup === "with-code"
        ? {
            AND: [
              { classificationCode: { not: "" } },
              {
                OR: [
                  { taxType: { notIn: ["VAT_FREE", "VAT_ZERO"] } },
                  {
                    AND: [
                      { taxProductCode: { not: null } },
                      { taxProductCode: { not: "" } },
                    ],
                  },
                ],
              },
            ],
          }
        : taxSetup === "without-code"
          ? {
              OR: [
                { classificationCode: "" },
                {
                  taxType: { in: ["VAT_FREE", "VAT_ZERO"] },
                  OR: [{ taxProductCode: null }, { taxProductCode: "" }],
                },
              ],
            }
          : null;
    if (taxSetupFilter) {
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        taxSetupFilter,
      ];
    }
    if (Number.isFinite(priceMin) || Number.isFinite(priceMax)) {
      where.price = {
        ...(Number.isFinite(priceMin) ? { gte: priceMin } : {}),
        ...(Number.isFinite(priceMax) ? { lte: priceMax } : {}),
      };
    }
    if (stockFilter === "in_stock") {
      where.OR = [
        ...(Array.isArray(where.OR) ? where.OR : []),
        { supplyType: "CHINA_PREORDER" },
        { stock: { gt: 0 } },
      ];
    } else if (stockFilter === "low_stock") {
      where.supplyType = { not: "CHINA_PREORDER" };
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        {
          OR: [
            { unit: "kg", stock: { gt: 0, lte: 5_000 } },
            { unit: null, stock: { gt: 0, lte: 5 } },
            { unit: { not: "kg" }, stock: { gt: 0, lte: 5 } },
          ],
        },
      ];
    } else if (stockFilter === "sold_out") {
      where.supplyType = { not: "CHINA_PREORDER" };
      where.stock = { lte: 0 };
    }
    if (discountOnly) {
      where.discounts = {
        some: { isActive: true, validUntil: { gte: new Date() } },
      };
    }
    if (businessCategoryId) {
      where.businessCategoryId = {
        in: await resolveBusinessCategoryFilter(businessCategoryId),
      };
    }

    if (search) {
      const searchWhere = buildProductSearchWhere(search);
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        { OR: searchWhere },
      ];
    }

    if (
      !canBypassAllVisibility &&
      !canBypassRequestedOrg &&
      !(await areWebProductsGloballyEnabled())
    ) {
      return res.json([]);
    }

    if (!canBypassAllVisibility || webEligibleOnly) {
      if (!canBypassRequestedOrg) {
        const visibleOrganizationIds =
          await getWebProductsEnabledOrganizationIds();
        if (requestedOrganizationId) {
          if (!visibleOrganizationIds.includes(requestedOrganizationId)) {
            return res.json([]);
          }
        } else {
          where.organizationId = {
            in:
              requestedOrganizationIds.length > 0
                ? requestedOrganizationIds.filter((id) =>
                    visibleOrganizationIds.includes(id),
                  )
                : visibleOrganizationIds,
          };
        }
      }
    }

    const consumerCatalogSort = parseStoreCatalogSort(req.query.catalogSort);
    const catalogSearchPage = consumerCatalogSort
      ? await findStoreCatalogSortPage({ where, sort: consumerCatalogSort, offset, limit })
      : isOwnOrganizationCatalog && search
        ? await findOrganizationCatalogSearchPage({
            where,
            search,
            limit,
            offset,
          })
        : null;
    const catalogSearchOrder = new Map(
      catalogSearchPage?.ids.map((id, index) => [id, index]),
    );
    const totalCountPromise = includeMeta
      ? catalogSearchPage
        ? Promise.resolve(catalogSearchPage.total)
        : prisma.product.count({ where })
      : null;
    const organizationTotalPromise =
      includeMeta && isOwnOrganizationCatalog
        ? prisma.product.count({
            where: {
              organizationId: requestedOrganizationId,
              deletedAt: null,
              OR: [
                { sku: null },
                { sku: { not: SELF_SERVICE_TAKEAWAY_PACKAGING_SKU } },
              ],
              organization: { deletedAt: null, status: "ACTIVE" },
            },
          })
        : null;
    const useRecommendationRanking = !consumerCatalogSort && sort === "recommended" && !search;
    const useDatabasePagination =
      limit > 0 && !search && !useRecommendationRanking && !catalogSearchPage;
    const productCandidateLimit =
      limit > 0
        ? useDatabasePagination
          ? limit
          : search
            ? Math.min(Math.max(offset + limit, limit * 3), 240)
            : useRecommendationRanking
              ? 10_000
              : offset + limit
        : 0;

    const connectedOrganizationIds = new Set<string>(
      useRecommendationRanking
        ? (
            await prisma.organization.findMany({
              where: { deletedAt: null, status: "ACTIVE" },
              select: { id: true, ...storefrontConnectionSelect },
            })
          )
            .filter(hasConnectedStorefront)
            .map(({ id }) => id)
        : [],
    );
    const findProducts = (
      candidateWhere: Prisma.ProductWhereInput,
      take = productCandidateLimit,
    ) =>
      prisma.product.findMany({
        where: candidateWhere,
        orderBy:
          sort === "price_asc"
            ? [
                { images: { _count: "desc" } },
                { marketplacePriority: "desc" },
                { price: "asc" },
              ]
            : sort === "price_desc"
              ? [
                  { images: { _count: "desc" } },
                  { marketplacePriority: "desc" },
                  { price: "desc" },
                ]
              : sort === "name_asc"
                ? [
                    { images: { _count: "desc" } },
                    { marketplacePriority: "desc" },
                    { name: "asc" },
                  ]
                : sort === "discount"
                  ? [
                      { images: { _count: "desc" } },
                      { marketplacePriority: "desc" },
                      { discounts: { _count: "desc" } },
                      { createdAt: "desc" },
                    ]
                  : [
                      { createdAt: "desc" },
                      { marketplacePriority: "desc" },
                      { id: "asc" },
                    ],
        ...(useDatabasePagination ? { skip: offset } : {}),
        ...(!catalogSearchPage && take > 0 ? { take } : {}),
        include: {
          images: {
            select: { id: true, url: true },
            orderBy: productImageOrderBy(),
            take: 1,
          },
          supplierDocument: {
            select: { frontImageUrl: true, backImageUrl: true },
          },
          businessCategory: {
            select: {
              id: true,
              name: true,
              slug: true,
              parent: { select: { id: true, name: true, slug: true } },
            },
          },
          organization: {
            select: {
              id: true,
              name: true,
              logoUrl: true,
              rating: true,
              reviewCount: true,
              soldCount: true,
            },
          },
          discounts: {
            where: { isActive: true, validUntil: { gte: new Date() } },
            select: { percent: true, validUntil: true },
            ...(consumerCatalogSort ? { orderBy: { id: "asc" as const } } : {}),
            take: 1,
          },
        },
      });

    // Fetch connected sellers first so the candidate cap cannot exclude them.
    const connectedProducts =
      useRecommendationRanking && connectedOrganizationIds.size > 0
        ? await findProducts({
            AND: [
              where,
              { organizationId: { in: [...connectedOrganizationIds] } },
            ],
          })
        : [];
    const remainingCandidateLimit =
      productCandidateLimit - connectedProducts.length;
    const otherProducts =
      productCandidateLimit > 0 && remainingCandidateLimit <= 0
        ? []
        : await findProducts(
            catalogSearchPage
              ? { AND: [where, { id: { in: catalogSearchPage.ids } }] }
              : useRecommendationRanking && connectedOrganizationIds.size > 0
                ? {
                    AND: [
                      where,
                      {
                        organizationId: {
                          notIn: [...connectedOrganizationIds],
                        },
                      },
                    ],
                  }
                : where,
            remainingCandidateLimit,
          );
    const products = [...connectedProducts, ...otherProducts];

    if (compact) {
      const totalCount = await totalCountPromise;
      if (catalogSearchPage) {
        products.sort(
          (a, b) =>
            (catalogSearchOrder.get(a.id) ?? 0) -
            (catalogSearchOrder.get(b.id) ?? 0),
        );
      }
      const compactProducts = products.map((product) => ({
        id: product.id,
        name: product.name,
        price: product.price,
        images: product.images,
        organization: product.organization,
        businessCategory: product.businessCategory,
      }));
      const payload = includeMeta
        ? {
            products: compactProducts,
            total: totalCount ?? compactProducts.length,
            limit,
            offset,
            hasMore:
              limit > 0
                ? offset + compactProducts.length <
                  (totalCount ?? compactProducts.length)
                : false,
          }
        : compactProducts;
      if (!bypassProductCache) productListCache.set(productCacheKey, payload);
      setProductCacheHeaders(res, isPersonalized);
      if (bypassProductCache) res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-MGL-Cache", "MISS");
      return res.json(payload);
    }

    const productIds = products.map((product) => product.id);
    const preorderCapacityByProductId = await getPreorderCapacityProgress(
      prisma,
      products,
    );
    const [inventoryExpiries, recommendationSignals, interestProfile] =
      productIds.length
        ? await Promise.all([
            prisma.warehouseInventory.findMany({
              where: {
                productId: { in: productIds },
                quantity: { gt: 0 },
                expiryDate: getInventoryExpiryFilter(includeExpiredInventory),
              },
              select: {
                productId: true,
                expiryDate: true,
              },
              orderBy: {
                expiryDate: "asc",
              },
            }),
            useRecommendationRanking
              ? getRecommendationSignals(productIds)
              : Promise.resolve({
                  purchasedQuantityByProductId: new Map<string, number>(),
                  recentInteractionsByProductId: new Map<string, number>(),
                }),
            getSafeProductInterestProfile({
              userId: (req as any).user?.userId,
              visitorId,
            }),
          ])
        : [
            [],
            {
              purchasedQuantityByProductId: new Map<string, number>(),
              recentInteractionsByProductId: new Map<string, number>(),
            },
            await getSafeProductInterestProfile({
              userId: (req as any).user?.userId,
              visitorId,
            }),
          ];

    const { purchasedQuantityByProductId, recentInteractionsByProductId } =
      recommendationSignals;

    const expiryByProductId = new Map<string, Date>();
    for (const item of inventoryExpiries) {
      if (!expiryByProductId.has(item.productId) && item.expiryDate) {
        expiryByProductId.set(item.productId, item.expiryDate);
      }
    }

    const posReceiptLots =
      productIds.length > 0 && includePosReceiptLots
        ? await prisma.posGoodsReceiptItem.findMany({
            where: {
              productId: { in: productIds },
              remainingQuantity: { gt: 0 },
            },
            select: {
              id: true,
              productId: true,
              quantity: true,
              remainingQuantity: true,
              unitCost: true,
              batchNumber: true,
              expiryDate: true,
              receipt: {
                select: {
                  receiptNo: true,
                  supplierName: true,
                  receivedAt: true,
                  branch: { select: { name: true } },
                },
              },
            },
            orderBy: [
              { expiryDate: { sort: "asc", nulls: "last" } },
              { createdAt: "asc" },
            ],
          })
        : [];

    const receiptLotsByProductId = new Map<
      string,
      Array<(typeof posReceiptLots)[number]>
    >();
    for (const lot of posReceiptLots) {
      receiptLotsByProductId.set(lot.productId, [
        ...(receiptLotsByProductId.get(lot.productId) || []),
        lot,
      ]);
    }

    let response = products
      .map((product) => {
        const { supplierDocument, ...visibleProduct } = product;
        const receiptLots = receiptLotsByProductId.get(product.id) || [];
        const expiryDate = [
          expiryByProductId.get(product.id),
          ...receiptLots.map((lot) => lot.expiryDate),
        ]
          .filter((value): value is Date => Boolean(value))
          .sort((a, b) => a.getTime() - b.getTime())[0];
        return {
          ...visibleProduct,
          stock: fromPosStoredStockQuantity(product.stock, product.unit),
          lowStockThreshold: Number(product.lowStockThreshold),
          ...preorderCapacityByProductId.get(product.id),
          ...(isOwnOrganizationCatalog
            ? {
                preorderSupplierFrontImageUrl:
                  supplierDocument?.frontImageUrl ?? null,
                preorderSupplierBackImageUrl:
                  supplierDocument?.backImageUrl ?? null,
              }
            : {}),
          images: product.images,
          expiryDate: expiryDate?.toISOString() ?? null,
          ...(includePosReceiptLots
            ? {
                receiptLots: receiptLots.map((lot) => ({
                  id: lot.id,
                  quantity: fromPosStoredStockQuantity(
                    lot.quantity,
                    product.unit,
                  ),
                  remainingQuantity: fromPosStoredStockQuantity(
                    lot.remainingQuantity,
                    product.unit,
                  ),
                  unitCost: lot.unitCost == null ? null : Number(lot.unitCost),
                  batchNumber: lot.batchNumber,
                  expiryDate: lot.expiryDate?.toISOString() ?? null,
                  receiptNo: lot.receipt.receiptNo,
                  supplierName: lot.receipt.supplierName,
                  receivedAt: lot.receipt.receivedAt.toISOString(),
                  branchName: lot.receipt.branch.name,
                })),
              }
            : {}),
          searchScore: search ? scoreProductForSearch(product, search) : 0,
          interestScore: scoreProductForInterest(product, interestProfile),
        };
      })
      .filter((product) => !search || product.searchScore > 0)
      .sort((a, b) => {
        if (catalogSearchPage) {
          return (
            (catalogSearchOrder.get(a.id) ?? 0) -
            (catalogSearchOrder.get(b.id) ?? 0)
          );
        }
        const aIsCatalogReady = a.images.length > 0 && Number(a.price) >= 100;
        const bIsCatalogReady = b.images.length > 0 && Number(b.price) >= 100;
        if (aIsCatalogReady !== bIsCatalogReady) {
          return bIsCatalogReady ? 1 : -1;
        }

        if (useRecommendationRanking) {
          const scoreA = productRecommendationScore(
            a,
            {
              purchasedQuantity: purchasedQuantityByProductId.get(a.id) || 0,
              recentInteractions: recentInteractionsByProductId.get(a.id) || 0,
            },
            recommendationSeed,
          );
          const scoreB = productRecommendationScore(
            b,
            {
              purchasedQuantity: purchasedQuantityByProductId.get(b.id) || 0,
              recentInteractions: recentInteractionsByProductId.get(b.id) || 0,
            },
            recommendationSeed,
          );
          if (scoreB !== scoreA) return scoreB - scoreA;
          return a.id.localeCompare(b.id);
        }
        if (!search || sort === "newest") return 0;
        const priorityDiff =
          (b.marketplacePriority || 0) - (a.marketplacePriority || 0);
        if (priorityDiff !== 0) return priorityDiff;
        const combinedA = a.searchScore + (a.interestScore || 0) * 0.18;
        const combinedB = b.searchScore + (b.interestScore || 0) * 0.18;
        if (combinedB !== combinedA) return combinedB - combinedA;
        if (b.searchScore !== a.searchScore) {
          return b.searchScore - a.searchScore;
        }
        const expiryDiff =
          getExpirySortValue(a.expiryDate) - getExpirySortValue(b.expiryDate);
        if (expiryDiff !== 0) return expiryDiff;
        return (
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      });

    if (useRecommendationRanking) {
      response = orderRecommendedProductFeed(
        response,
        (product) =>
          productRecommendationScore(
            product,
            {
              purchasedQuantity:
                purchasedQuantityByProductId.get(product.id) || 0,
              recentInteractions:
                recentInteractionsByProductId.get(product.id) || 0,
            },
            recommendationSeed,
          ),
        (product) =>
          connectedOrganizationIds.has(
            product.organizationId ?? product.organization?.id ?? "",
          ),
      );
    }

    if (!catalogSearchPage && limit > 0 && !useDatabasePagination) {
      response = response.slice(offset, offset + limit);
    } else if (!catalogSearchPage && offset > 0 && !useDatabasePagination) {
      response = response.slice(offset);
    }

    if (includeMeta) {
      const [totalCount, organizationTotal] = await Promise.all([
        totalCountPromise,
        organizationTotalPromise,
      ]);
      const payload = {
        products: response,
        ...(inventorySummaryRequested && isOwnOrganizationCatalog
          ? {
              inventorySummary: await readOrganizationInventorySummary(
                requestedOrganizationId,
              ),
            }
          : {}),
        total: totalCount ?? response.length,
        organizationTotal: organizationTotal ?? totalCount ?? response.length,
        limit,
        offset,
        hasMore:
          limit > 0
            ? offset + response.length < (totalCount ?? response.length)
            : false,
      };
      if (!bypassProductCache) productListCache.set(productCacheKey, payload);
      setProductCacheHeaders(res, isPersonalized);
      if (bypassProductCache) res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-MGL-Cache", "MISS");
      return res.json(payload);
    }

    if (!bypassProductCache) productListCache.set(productCacheKey, response);
    setProductCacheHeaders(res, isPersonalized);
    if (bypassProductCache) res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-MGL-Cache", "MISS");
    return res.json(response);
  } catch (error) {
    console.error("get products error", error);
    return res
      .status(500)
      .json({ message: "Бараа авахад алдаа гарлаа", error: String(error) });
  }
});

router.post("/products/events", optionalAuth, async (req, res) => {
  try {
    const rawType = String(req.body?.type || "")
      .trim()
      .toUpperCase();
    if (!(rawType in ProductInteractionType)) {
      return res
        .status(400)
        .json({ message: "Дэмжигдэхгүй event төрөл байна" });
    }

    await recordProductInteraction({
      userId: (req as any).user?.userId,
      visitorId: req.body?.visitorId,
      type: ProductInteractionType[
        rawType as keyof typeof ProductInteractionType
      ],
      productId: req.body?.productId,
      businessCategoryId: req.body?.businessCategoryId,
      organizationId: req.body?.organizationId,
      searchQuery: req.body?.searchQuery,
      source: req.body?.source,
      metadata: req.body?.metadata,
    });

    return res.status(202).json({ ok: true });
  } catch (error) {
    console.error("record product event error", error);
    return res.status(500).json({ message: "Event хадгалахад алдаа гарлаа" });
  }
});

router.get(
  "/products/recommendations/personalized",
  optionalAuth,
  async (req, res) => {
    try {
      const rawLimit = parseInt(String(req.query.limit || ""), 10);
      const limit =
        Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(40, rawLimit) : 16;
      const visitorId = String(req.query.visitorId || "").trim();
      const interestProfile = await getSafeProductInterestProfile({
        userId: (req as any).user?.userId,
        visitorId,
      });

      const candidateWhere: any = {
        deletedAt: null,
        organization: { deletedAt: null, status: "ACTIVE" },
        isActive: true,
        reviewStatus: "APPROVED",
      };

      if (!canBypassAllWebProductsVisibility(req)) {
        const visibleOrganizationIds =
          await getWebProductsEnabledOrganizationIds();
        candidateWhere.organizationId = { in: visibleOrganizationIds };
      }

      const candidates = await prisma.product.findMany({
        where: candidateWhere,
        take: 180,
        orderBy: { createdAt: "desc" },
        include: {
          images: {
            select: { id: true, url: true },
            orderBy: productImageOrderBy(),
          },
          businessCategory: {
            select: {
              id: true,
              name: true,
              slug: true,
              parent: { select: { id: true, name: true, slug: true } },
            },
          },
          organization: { select: { id: true, name: true, logoUrl: true } },
          discounts: {
            where: { isActive: true, validUntil: { gte: new Date() } },
            select: { percent: true, validUntil: true },
            take: 1,
          },
        },
      });

      const ranked = candidates
        .map((product) => ({
          ...product,
          interestScore: scoreProductForInterest(product, interestProfile),
        }))
        .sort((a, b) => {
          if (
            interestProfile.hasSignals &&
            b.interestScore !== a.interestScore
          ) {
            return b.interestScore - a.interestScore;
          }
          return (
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
        })
        .slice(0, limit);

      return res.json({
        products: ranked.map((product) => ({
          ...product,
          stock: fromPosStoredStockQuantity(product.stock, product.unit),
        })),
        personalized: interestProfile.hasSignals,
      });
    } catch (error) {
      console.error("get personalized recommendations error", error);
      return res
        .status(500)
        .json({ message: "Хувийн санал болгох бараа авахад алдаа гарлаа" });
    }
  },
);

router.get("/products/trending", optionalAuth, async (req, res) => {
  try {
    const rawLimit = parseInt(String(req.query.limit || ""), 10);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(18, rawLimit) : 6;
    const categoryId = String(req.query.businessCategoryId || "").trim();
    const period = String(req.query.period || "1d")
      .trim()
      .toLowerCase();
    const periodDays = period === "1m" ? 30 : period === "1w" ? 7 : 1;
    const since = new Date(Date.now() - periodDays * 86_400_000);

    const productWhere: any = {
      deletedAt: null,
      organization: { deletedAt: null, status: "ACTIVE" },
      isActive: true,
      reviewStatus: "APPROVED",
    };

    if (categoryId) {
      productWhere.businessCategoryId = {
        in: await resolveBusinessCategoryFilter(categoryId),
      };
    }

    if (!canBypassAllWebProductsVisibility(req)) {
      const visibleOrganizationIds =
        await getWebProductsEnabledOrganizationIds();
      productWhere.organizationId = { in: visibleOrganizationIds };
    }

    const trendingProductInclude = {
      images: {
        select: { id: true, url: true },
        orderBy: productImageOrderBy(),
        take: 1,
      },
      businessCategory: {
        select: {
          id: true,
          name: true,
          slug: true,
          parent: { select: { id: true, name: true, slug: true } },
        },
      },
      organization: { select: { id: true, name: true, logoUrl: true } },
      discounts: {
        where: { isActive: true, validUntil: { gte: new Date() } },
        select: { percent: true, validUntil: true },
        take: 1,
      },
    } as const;

    const viewedGroups = await prisma.productInteraction.groupBy({
      by: ["productId"],
      where: {
        productId: { not: null },
        type: "VIEW",
        createdAt: { gte: since },
        product: productWhere,
      },
      _sum: { weight: true },
      _count: { productId: true },
      orderBy: [{ _count: { productId: "desc" } }],
      take: limit,
    });

    const popularIds = viewedGroups
      .map((item) => item.productId)
      .filter((id): id is string => Boolean(id));
    const popularWeightById = new Map(
      viewedGroups
        .filter((item) => item.productId)
        .map((item) => [
          item.productId as string,
          (item._sum.weight || 0) + item._count.productId,
        ]),
    );

    const popularProducts = popularIds.length
      ? await prisma.product.findMany({
          where: { ...productWhere, id: { in: popularIds } },
          include: trendingProductInclude,
        })
      : [];

    const popularById = new Map(
      popularProducts.map((product) => [product.id, product]),
    );
    const rankedProducts = popularIds
      .map((id) => popularById.get(id))
      .filter((product): product is (typeof popularProducts)[number] =>
        Boolean(product),
      );

    const fallbackProducts =
      rankedProducts.length >= limit
        ? []
        : await prisma.product.findMany({
            where: {
              ...productWhere,
              ...(popularIds.length ? { id: { notIn: popularIds } } : {}),
            },
            orderBy: [{ marketplacePriority: "desc" }, { createdAt: "desc" }],
            take: limit - rankedProducts.length,
            include: trendingProductInclude,
          });

    const products = [...rankedProducts, ...fallbackProducts].map(
      (product) => ({
        ...product,
        stock: fromPosStoredStockQuantity(product.stock, product.unit),
        images: product.images,
        trendScore: popularWeightById.get(product.id) || 0,
      }),
    );

    return res.json({ products, period, categoryId: categoryId || null });
  } catch (error) {
    console.error("get trending products error", error);
    return res
      .status(500)
      .json({ message: "Их үзсэн бараа авахад алдаа гарлаа" });
  }
});

/* ─── GET /products/import-template ──────────────────────────────────── */
router.get("/products/import-template", async (req, res) => {
  try {
    const mode = String(req.query.mode || req.query.type || "")
      .trim()
      .toLowerCase();
    const isPreorderTemplate = mode === "preorder";
    const categoryChoices = await getImportBusinessCategoryChoices();
    const templateData = [
      {
        Зураг: "(зургаа энд оруулна)",
        "Нэр (name)": isPreorderTemplate
          ? "Жишээ захиалгын бараа 1"
          : "Жишээ бараа 1",
        "SKU (sku)": isPreorderTemplate ? "PRE-001" : "SKU-001",
        Ангилал: categoryChoices[0]?.label || "",
        "Баркод (barcode)": isPreorderTemplate
          ? "8650000000011"
          : "8650000000001",
        "Өртөг (costPrice)": 15000,
        "Бөөний үнэ (wholesalePrice)": 22000,
        "Захиалгын үнэ (orderPrice)": 20000,
        "Үнэ (price)": 25000,
        ...(isPreorderTemplate
          ? {
              "Ирэх хоног (preorderLeadTimeDays)": 14,
              "Захиалгын тайлбар (preorderNote)":
                "Хятадаас захиалгаар 14 хоногт ирнэ",
            }
          : {
              "Нөөц (stock)": 100,
              "Дуусах хугацаа (expiryDate)": "2026-12-31",
            }),
        "Татварын төрөл (taxType)": "VAT_ABLE",
        "Хотын татвар (cityTaxRate)": 0,
        "Ангиллын код (classificationCode)":
          EBARIMT_GROCERY_FALLBACK_CLASSIFICATION_CODE,
        "Татварын ангиллын код (taxProductCode)": "",
        "Marketplace дараалал (marketplacePriority)": 0,
        "Тайлбар (description)": "Барааны тайлбар энд бичнэ",
      },
      {
        Зураг: "(зургаа энд оруулна)",
        "Нэр (name)": isPreorderTemplate
          ? "Жишээ захиалгын бараа 2"
          : "Жишээ бараа 2",
        "SKU (sku)": isPreorderTemplate ? "PRE-002" : "SKU-002",
        Ангилал: categoryChoices[1]?.label || categoryChoices[0]?.label || "",
        "Баркод (barcode)": isPreorderTemplate
          ? "8650000000012"
          : "8650000000002",
        "Өртөг (costPrice)": 30000,
        "Бөөний үнэ (wholesalePrice)": 45000,
        "Захиалгын үнэ (orderPrice)": 42000,
        "Үнэ (price)": 50000,
        ...(isPreorderTemplate
          ? {
              "Ирэх хоног (preorderLeadTimeDays)": 21,
              "Захиалгын тайлбар (preorderNote)": "",
            }
          : {
              "Нөөц (stock)": 50,
              "Дуусах хугацаа (expiryDate)": "",
            }),
        "Татварын төрөл (taxType)": "VAT_ABLE",
        "Хотын татвар (cityTaxRate)": 0,
        "Ангиллын код (classificationCode)":
          EBARIMT_GROCERY_FALLBACK_CLASSIFICATION_CODE,
        "Татварын ангиллын код (taxProductCode)": "",
        "Marketplace дараалал (marketplacePriority)": 0,
        "Тайлбар (description)": "",
      },
    ];

    const ws = XLSX.utils.json_to_sheet(templateData);
    ws["!cols"] = [
      { wch: 18 },
      { wch: 25 },
      { wch: 15 },
      { wch: 28 },
      { wch: 20 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      ...(isPreorderTemplate
        ? [{ wch: 24 }, { wch: 36 }]
        : [{ wch: 12 }, { wch: 22 }]),
      { wch: 22 },
      { wch: 22 },
      { wch: 28 },
      { wch: 38 },
      { wch: 34 },
      { wch: 40 },
    ];
    ws["!autofilter"] = { ref: "A1:Q3" };
    // Make image column rows taller for pasting images
    ws["!rows"] = [{ hpt: 20 }, { hpt: 60 }, { hpt: 60 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Бараа");
    const categorySheet = XLSX.utils.json_to_sheet(
      categoryChoices.map((choice) => ({
        Ангилал: choice.label,
        Нэр: choice.name,
        Slug: choice.slug,
        ID: choice.id,
      })),
    );
    categorySheet["!cols"] = [
      { wch: 36 },
      { wch: 24 },
      { wch: 24 },
      { wch: 38 },
    ];
    XLSX.utils.book_append_sheet(wb, categorySheet, "Ангиллууд");
    const taxTypeSheet = XLSX.utils.aoa_to_sheet([
      ["Татварын төрөл", "Тайлбар"],
      ["VAT_ABLE", "НӨАТ-тай"],
      ["VAT_FREE", "НӨАТ-аас чөлөөлөгдсөн"],
      ["VAT_ZERO", "НӨАТ 0%"],
      ["NOT_VAT", "НӨАТ ногдохгүй"],
    ]);
    taxTypeSheet["!cols"] = [{ wch: 20 }, { wch: 30 }];
    XLSX.utils.book_append_sheet(wb, taxTypeSheet, "Татварын төрөл");
    const taxProductCodes = [
      ...EBARIMT_VAT_FREE_PRODUCT_CODES.map((entry) => ({
        Код: entry.code,
        Төрөл: "VAT_FREE",
        Тайлбар: entry.name,
      })),
      ...EBARIMT_VAT_ZERO_PRODUCT_CODES.map((entry) => ({
        Код: entry.code,
        Төрөл: "VAT_ZERO",
        Тайлбар: entry.name,
      })),
    ];
    const taxProductCodeSheet = XLSX.utils.json_to_sheet(taxProductCodes);
    taxProductCodeSheet["!cols"] = [{ wch: 12 }, { wch: 16 }, { wch: 100 }];
    XLSX.utils.book_append_sheet(wb, taxProductCodeSheet, "Татварын кодууд");

    const buf = await addCategoryDropdownToWorkbook(
      Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })),
      categoryChoices.length,
      "L",
      taxProductCodes.length,
      "O",
    );

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${isPreorderTemplate ? "preorder_product_import_template" : "product_import_template"}.xlsx"`,
    );
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    return res.send(buf);
  } catch (error) {
    console.error("template download error", error);
    return res.status(500).json({ message: "Template татахад алдаа гарлаа" });
  }
});

/* ─── POST /products/import ─────────────────────────────────────────── */
type ProductImportErrorRow = {
  rowNumber: number;
  error: string;
  name: string;
  sku: string;
  barcode: string;
  businessCategory: string;
  price: string;
  wholesalePrice: string;
  orderPrice: string;
  costPrice: string;
  stock: string;
  expiryDate: string;
  taxType: string;
  cityTaxRate: string;
  classificationCode: string;
  taxProductCode: string;
  marketplacePriority: string;
  preorderLeadTimeDays: string;
  preorderNote: string;
  description: string;
};

function importRowValue(row: Record<string, unknown>, keys: string[]): string {
  const value = resolveCol(row, keys);
  return value === undefined || value === null ? "" : String(value);
}

function toProductImportErrorRow(
  row: Record<string, unknown>,
  rowNumber: number,
  error: string,
  colMap: typeof PRODUCT_COL_MAP,
): ProductImportErrorRow {
  return {
    rowNumber,
    error,
    name: importRowValue(row, colMap.name),
    sku: importRowValue(row, colMap.sku),
    barcode: importRowValue(row, colMap.barcode),
    businessCategory: importRowValue(row, colMap.businessCategory),
    price: importRowValue(row, colMap.price),
    wholesalePrice: importRowValue(row, colMap.wholesalePrice),
    orderPrice: importRowValue(row, colMap.orderPrice),
    costPrice: importRowValue(row, colMap.costPrice),
    stock: importRowValue(row, colMap.stock),
    expiryDate: importRowValue(row, colMap.expiryDate),
    taxType: importRowValue(row, colMap.taxType),
    cityTaxRate: importRowValue(row, colMap.cityTaxRate),
    classificationCode: importRowValue(row, colMap.classificationCode),
    taxProductCode: importRowValue(row, colMap.taxProductCode),
    marketplacePriority: importRowValue(row, colMap.marketplacePriority),
    preorderLeadTimeDays: importRowValue(row, colMap.preorderLeadTimeDays),
    preorderNote: importRowValue(row, colMap.preorderNote),
    description: importRowValue(row, colMap.description),
  };
}

router.post(
  "/products/import",
  requireAuth,
  upload.single("file"),
  async (req, res) => {
    try {
      const organizationId = req.body.organizationId;
      if (!organizationId) {
        return res.status(400).json({ message: "organizationId шаардлагатай" });
      }

      const perm = await assertOrgPermission(
        req,
        res,
        organizationId,
        Permission.MANAGE_PRODUCTS,
      );
      if (!perm) return;

      const importMode = String(
        req.body.mode ||
          req.body.type ||
          req.query.mode ||
          req.query.type ||
          "",
      )
        .trim()
        .toLowerCase();
      const isPreorderImport = importMode === "preorder";

      // Auto-resolve businessCategoryId from organization's businessCategory string
      let orgBusinessCategoryId: string | null = null;
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { businessCategory: true },
      });
      if (org?.businessCategory) {
        const matched = await prisma.businessCategory.findFirst({
          where: {
            slug: { equals: org.businessCategory, mode: "insensitive" },
          },
          select: { id: true },
        });
        if (matched) orgBusinessCategoryId = matched.id;
      }

      let rows: Record<string, unknown>[] = [];
      let embeddedImages = new Map<number, Buffer[]>();
      let mediaFileCount = 0;
      let hasRichData = false;
      let hasDrawings = false;

      if (req.file) {
        const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
        const sheetName = workbook.SheetNames[0];
        if (!sheetName) {
          return res.status(400).json({ message: "Excel файл хоосон байна" });
        }

        rows = XLSX.utils
          .sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName])
          .map(normalizeExcelRow);

        // Extract embedded images from xlsx (row → image buffers)
        embeddedImages = await extractExcelImages(req.file.buffer);
        console.log(
          "[import] Embedded images map has",
          embeddedImages.size,
          "rows with images",
        );

        // Count media files and detect structure for debug
        try {
          const z = await JSZip.loadAsync(req.file.buffer);
          const files = Object.keys(z.files);
          mediaFileCount = files.filter((f) =>
            f.startsWith("xl/media/"),
          ).length;
          hasRichData = files.some((f) =>
            f.includes("richData/richValueRel.xml"),
          );
          hasDrawings = files.some((f) =>
            /xl\/drawings\/drawing\d+\.xml$/.test(f),
          );
        } catch {
          /* ignore */
        }
      } else if (req.body.rows) {
        let parsedRows: unknown;
        try {
          parsedRows =
            typeof req.body.rows === "string"
              ? JSON.parse(req.body.rows)
              : req.body.rows;
        } catch {
          return res.status(400).json({ message: "rows JSON буруу байна" });
        }
        if (!Array.isArray(parsedRows)) {
          return res.status(400).json({ message: "rows талбар буруу байна" });
        }
        rows = parsedRows.map((row) =>
          normalizeExcelRow(row as Record<string, unknown>),
        );
      } else {
        return res
          .status(400)
          .json({ message: "Excel файл эсвэл зассан мөр шаардлагатай" });
      }

      if (!rows.length) {
        return res
          .status(400)
          .json({ message: "Excel файлд мэдээлэл олдсонгүй" });
      }

      if (rows.length > 1000) {
        return res
          .status(400)
          .json({ message: "Нэг удаад 1000-аас олон бараа оруулах боломжгүй" });
      }

      // Enforce plan product limit during import
      const remainingSlots: number | undefined = (req as any)
        .remainingProductSlots;
      if (remainingSlots !== undefined && rows.length > remainingSlots) {
        return res.status(400).json({
          message: `Таны планд ${remainingSlots} бараа нэмэх зай үлдсэн байна. Файлд ${rows.length} бараа байна.`,
          code: "PRODUCT_LIMIT_WOULD_EXCEED",
          remaining: remainingSlots,
        });
      }

      // Column name mapping — supports both Mongolian & English headers
      const colMap = PRODUCT_COL_MAP;
      const categoryChoices = await getImportBusinessCategoryChoices();

      const results: {
        created: number;
        updated: number;
        skipped: number;
        errors: string[];
        errorRows: ProductImportErrorRow[];
        products: Array<{
          id: string;
          name: string;
          sku: string | null;
          price: number;
          stock: number;
        }>;
        _debug?: { embeddedImageRows: number; mediaFiles: number };
      } = {
        created: 0,
        updated: 0,
        skipped: 0,
        errors: [],
        errorRows: [],
        products: [],
      };
      const actorId = (req as any).user?.userId ?? null;
      const reviewData = await getReviewStatusForVendorMutation();

      // Pre-scan: detect duplicate identifiers within the file.
      const skusInFile = new Map<string, number>();
      const barcodesInFile = new Map<string, number>();
      const duplicateIdentifierRows = new Set<number>();
      for (let i = 0; i < rows.length; i++) {
        const rowNumber = getExcelRowIndex(rows[i], i) + 1;
        const sku = resolveCol(rows[i], colMap.sku);
        const barcode = resolveCol(rows[i], colMap.barcode);
        const normalizedSku = sku ? String(sku).trim().toLowerCase() : "";
        const normalizedBarcode = barcode ? String(barcode).trim() : "";
        let duplicateMessage = "";

        if (normalizedSku && skusInFile.has(normalizedSku)) {
          duplicateMessage = `Мөр ${rowNumber}: SKU "${String(sku).trim()}" файл дотор давхардсан (мөр ${skusInFile.get(normalizedSku)})`;
        } else if (normalizedBarcode && barcodesInFile.has(normalizedBarcode)) {
          duplicateMessage = `Мөр ${rowNumber}: Баркод "${normalizedBarcode}" файл дотор давхардсан (мөр ${barcodesInFile.get(normalizedBarcode)})`;
        }

        if (duplicateMessage) {
          results.errors.push(duplicateMessage);
          results.errorRows.push(
            toProductImportErrorRow(
              rows[i],
              rowNumber,
              duplicateMessage,
              colMap,
            ),
          );
          results.skipped++;
          duplicateIdentifierRows.add(i);
          continue;
        }

        if (normalizedSku) skusInFile.set(normalizedSku, rowNumber);
        if (normalizedBarcode) barcodesInFile.set(normalizedBarcode, rowNumber);
      }

      for (let i = 0; i < rows.length; i++) {
        // Skip rows already flagged as duplicates in pre-scan.
        if (duplicateIdentifierRows.has(i)) continue;

        const row = rows[i];
        const excelRowIndex = getExcelRowIndex(row, i);
        const rowNum = excelRowIndex + 1;

        const name = resolveCol(row, colMap.name);
        const sku = resolveCol(row, colMap.sku);
        const barcode = resolveCol(row, colMap.barcode);
        const businessCategoryRaw = resolveCol(row, colMap.businessCategory);
        const price = resolveCol(row, colMap.price);
        const wholesalePrice = resolveCol(row, colMap.wholesalePrice);
        const orderPrice = resolveCol(row, colMap.orderPrice);
        const costPrice = resolveCol(row, colMap.costPrice);
        const stock = resolveCol(row, colMap.stock);
        const expiryDate = resolveCol(row, colMap.expiryDate);
        const taxType = resolveCol(row, colMap.taxType);
        const cityTaxRate = resolveCol(row, colMap.cityTaxRate);
        const classificationCode = resolveCol(row, colMap.classificationCode);
        const taxProductCode = resolveCol(row, colMap.taxProductCode);
        const marketplacePriority = resolveCol(row, colMap.marketplacePriority);
        const description = resolveCol(row, colMap.description);
        const preorderLeadTimeDays = resolveCol(
          row,
          colMap.preorderLeadTimeDays,
        );
        const preorderNote = resolveCol(row, colMap.preorderNote);
        const imagesRaw = resolveCol(row, colMap.images);

        if (!name || price === undefined) {
          const message = `Мөр ${rowNum}: Нэр болон үнэ заавал шаардлагатай`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const priceNum = parseFloat(String(price));
        if (isNaN(priceNum) || priceNum < 0) {
          const message = `Мөр ${rowNum}: Үнэ буруу — "${price}"`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const costPriceNum =
          costPrice !== undefined ? parseFloat(String(costPrice)) : null;
        if (
          costPriceNum !== null &&
          (isNaN(costPriceNum) || costPriceNum < 0)
        ) {
          const message = `Мөр ${rowNum}: Өртөг үнэ буруу — "${costPrice}"`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const wholesalePriceNum =
          wholesalePrice === undefined || wholesalePrice === ""
            ? null
            : parseFloat(String(wholesalePrice));
        if (
          wholesalePriceNum !== null &&
          (isNaN(wholesalePriceNum) || wholesalePriceNum < 0)
        ) {
          const message = `Мөр ${rowNum}: Бөөний үнэ буруу — "${wholesalePrice}"`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const orderPriceNum =
          orderPrice === undefined || orderPrice === ""
            ? null
            : parseFloat(String(orderPrice));
        if (
          orderPriceNum !== null &&
          (isNaN(orderPriceNum) || orderPriceNum < 0)
        ) {
          const message = `Мөр ${rowNum}: Захиалгын үнэ буруу — "${orderPrice}"`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const importedInventory = parseProductImportInventory({
          stock,
          unit: resolveCol(row, colMap.unit),
          barcode,
          barcodeAliases: resolveCol(row, colMap.barcodeAliases),
        });
        if ("error" in importedInventory) {
          const message = `Мөр ${rowNum}: ${importedInventory.error}`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }
        const stockNum = importedInventory.stock;

        const parsedExpiryDate = isPreorderImport
          ? null
          : parseOptionalExpiryDate(expiryDate);
        if (expiryDate !== undefined && parsedExpiryDate === undefined) {
          const message = `Мөр ${rowNum}: Дуусах хугацаа буруу — "${expiryDate}"`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const rawTaxType = String(taxType ?? "")
          .trim()
          .toUpperCase();
        if (rawTaxType && !TAX_TYPES.has(rawTaxType)) {
          const message = `Мөр ${rowNum}: Татварын төрөл буруу — "${taxType}"`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }
        const normalizedTaxType = rawTaxType || "VAT_ABLE";
        const normalizedClassificationCode =
          normalizeClassificationCode(classificationCode);
        const normalizedTaxProductCode = normalizeTaxProductCode(
          normalizedTaxType,
          taxProductCode,
        );
        const taxValidationError = getEbarimtTaxValidationError(
          normalizedTaxType,
          normalizedClassificationCode,
          normalizedTaxProductCode,
        );
        if (taxValidationError) {
          const message = `Мөр ${rowNum}: ${taxValidationError}`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const normalizedCityTaxRate = normalizePercent(cityTaxRate, 0);
        if (normalizedCityTaxRate === undefined) {
          const message = `Мөр ${rowNum}: Хотын татвар 0-2% хооронд байх ёстой`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const normalizedMarketplacePriority =
          normalizeMarketplacePriority(marketplacePriority);
        if (normalizedMarketplacePriority === undefined) {
          const message = `Мөр ${rowNum}: Marketplace дараалал 0-1,000,000 хооронд бүхэл тоо байх ёстой`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const normalizedLeadTimeDays = isPreorderImport
          ? normalizePreorderLeadTimeDays(preorderLeadTimeDays ?? 14)
          : null;
        if (normalizedLeadTimeDays === undefined) {
          const message = `Мөр ${rowNum}: Ирэх хоног 0-365 хооронд байх ёстой`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        const normalizedSku = sku ? String(sku).trim() : null;
        const normalizedBarcode = barcode ? String(barcode).trim() : null;
        const rowBusinessCategoryId = resolveBusinessCategoryIdFromChoices(
          businessCategoryRaw,
          categoryChoices,
        );
        if (rowBusinessCategoryId === undefined) {
          const message = `Мөр ${rowNum}: Ангилал олдсонгүй — "${String(businessCategoryRaw).trim()}"`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
          continue;
        }

        if (normalizedBarcode) {
          const [sameSkuProduct, sameBarcodeProduct] = await Promise.all([
            normalizedSku
              ? prisma.product.findUnique({
                  where: {
                    organizationId_sku: {
                      organizationId,
                      sku: normalizedSku,
                    },
                  },
                  select: { id: true },
                })
              : null,
            prisma.product.findFirst({
              where: {
                organizationId,
                barcode: normalizedBarcode,
                deletedAt: null,
              },
              select: { id: true },
            }),
          ]);
          if (
            sameBarcodeProduct &&
            sameBarcodeProduct.id !== sameSkuProduct?.id
          ) {
            const message = `Мөр ${rowNum}: Баркод "${normalizedBarcode}" өөр бараанд бүртгэлтэй байна`;
            results.errors.push(message);
            results.errorRows.push(
              toProductImportErrorRow(row, rowNum, message, colMap),
            );
            results.skipped++;
            continue;
          }
        }

        try {
          // Parse image URLs (comma-separated) from text column
          let imageUrls: string[] = imagesRaw
            ? String(imagesRaw)
                .split(",")
                .map((u) => u.trim())
                .filter((u) => u.startsWith("http"))
                .slice(0, 5)
            : [];

          // If no URL images, check for embedded images in this row
          // Row index in the xlsx drawing/richData XML is 0-based.
          if (imageUrls.length === 0) {
            const rowBuffers = embeddedImages.get(excelRowIndex);
            console.log(
              `[import] Row ${rowNum}: embedded buffers = ${rowBuffers?.length ?? 0}`,
            );
            if (rowBuffers && rowBuffers.length > 0) {
              const uploadPromises = rowBuffers
                .slice(0, 5)
                .map((buf) => uploadBufferToSupabase(buf));
              const uploaded = await Promise.all(uploadPromises);
              imageUrls = uploaded.filter((u): u is string => u !== null);
              console.log(
                `[import] Row ${rowNum}: uploaded ${imageUrls.length} images`,
              );
            }
          }

          const productData = {
            name: String(name).trim(),
            ...(importedInventory.unit !== undefined ? { unit: importedInventory.unit } : {}),
            ...(importedInventory.barcodeAliases !== undefined ? { barcodeAliases: importedInventory.barcodeAliases } : {}),
            barcode: normalizedBarcode,
            description: description ? String(description).trim() : null,
            price: priceNum,
            wholesalePrice: wholesalePriceNum,
            orderPrice: orderPriceNum,
            costPrice: costPriceNum,
            taxType: normalizedTaxType,
            cityTaxRate: normalizedCityTaxRate,
            classificationCode: normalizedClassificationCode,
            taxProductCode: normalizedTaxProductCode,
            stock: isPreorderImport ? 0 : stockNum,
            supplyType: isPreorderImport
              ? ("CHINA_PREORDER" as const)
              : ("IN_STOCK" as const),
            preorderLeadTimeDays: isPreorderImport
              ? normalizedLeadTimeDays
              : null,
            preorderNote:
              isPreorderImport && preorderNote
                ? String(preorderNote).trim()
                : null,
            marketplacePriority: normalizedMarketplacePriority,
            businessCategoryId: rowBusinessCategoryId || orgBusinessCategoryId,
            isActive: true,
            submittedById: actorId,
            ...reviewData,
          };

          // Metadata and physical stock must roll back together on any conflict.
          const saveRow = async (tx: Tx) => {
            await lockOrganizationInventory(tx, organizationId);
            if (normalizedBarcode || importedInventory.barcodeAliases !== undefined) {
              const target = normalizedSku
                ? await tx.product.findUnique({
                    where: { organizationId_sku: { organizationId, sku: normalizedSku } },
                    select: { id: true },
                  })
                : null;
              const codes = [...(normalizedBarcode ? [normalizedBarcode] : []), ...(importedInventory.barcodeAliases ?? [])];
              if (codes.length) {
                const conflict = await tx.product.findFirst({
                  where: {
                    organizationId,
                    deletedAt: null,
                    ...(target ? { id: { not: target.id } } : {}),
                    OR: [{ barcode: { in: codes } }, { barcodeAliases: { hasSome: codes } }],
                  },
                  select: { id: true },
                });
                if (conflict) throw new Error("Үндсэн эсвэл нэмэлт баркод өөр бараанд бүртгэлтэй байна");
              }
            }
            let product;
            let wasUpdate = false;
            if (normalizedSku) {
              const matches = await tx.product.findMany({
                where: { organizationId, sku: normalizedSku },
                select: {
                  id: true,
                  organizationId: true,
                  managedByWarehouseId: true,
                },
              });
              for (const match of matches) {
                await assertProductInventoryMutation(tx, match, true);
                if (
                  match.managedByWarehouseId &&
                  !(await tx.warehouse.findFirst({
                    where: {
                      id: match.managedByWarehouseId,
                      catalogOrganizationId: organizationId,
                    },
                    select: { id: true },
                  }))
                )
                  throw new WarehouseProductOwnershipError();
              }
              // Free up SKU from any soft-deleted product first
              await tx.product.updateMany({
                where: {
                  organizationId,
                  sku: normalizedSku,
                  deletedAt: { not: null },
                },
                data: { sku: null },
              });
              // Check if active product with this SKU already exists
              const existing = await tx.product.findUnique({
                where: {
                  organizationId_sku: { organizationId, sku: normalizedSku },
                },
                select: {
                  id: true,
                  masterProductId: true,
                  managedByWarehouseId: true,
                },
              });
              if (existing?.managedByWarehouseId)
                throw new Error(
                  "Vendor болон агуулахын барааны эзэмшил зөрсөн байна",
                );
              wasUpdate = !!existing;
              const masterProduct = await resolveMasterProduct(tx, {
                masterProductId: existing?.masterProductId,
                name: productData.name,
                barcode: normalizedBarcode,
                description: productData.description,
                imageUrl: imageUrls[0] || null,
              });
              if (!masterProduct) throw new Error("MASTER_PRODUCT_NOT_FOUND");
              await addMasterProductAlias(
                tx,
                masterProduct.id,
                productData.name,
              );
              // Upsert: update if SKU exists, create if not
              product = await tx.product.upsert({
                where: {
                  organizationId_sku: { organizationId, sku: normalizedSku },
                },
                update: {
                  ...productData,
                  barcode: normalizedBarcode,
                  masterProductId: masterProduct.id,
                  deletedAt: null,
                  ...(imageUrls.length > 0 && {
                    images: {
                      deleteMany: {},
                      create: toOrderedProductImages(imageUrls),
                    },
                  }),
                },
                create: {
                  organizationId,
                  sku: normalizedSku,
                  ...productData,
                  barcode: normalizedBarcode,
                  masterProductId: masterProduct.id,
                  ...(imageUrls.length > 0 && {
                    images: { create: toOrderedProductImages(imageUrls) },
                  }),
                },
                select: {
                  id: true,
                  name: true,
                  sku: true,
                  price: true,
                  stock: true,
                },
              });
            } else {
              const masterProduct = await resolveMasterProduct(tx, {
                name: productData.name,
                barcode: normalizedBarcode,
                description: productData.description,
                imageUrl: imageUrls[0] || null,
              });
              if (!masterProduct) throw new Error("MASTER_PRODUCT_NOT_FOUND");
              await addMasterProductAlias(
                tx,
                masterProduct.id,
                productData.name,
              );
              product = await tx.product.create({
                data: {
                  organizationId,
                  sku: null,
                  ...productData,
                  barcode: normalizedBarcode,
                  masterProductId: masterProduct.id,
                  ...(imageUrls.length > 0 && {
                    images: { create: toOrderedProductImages(imageUrls) },
                  }),
                },
                select: {
                  id: true,
                  name: true,
                  sku: true,
                  price: true,
                  stock: true,
                },
              });
            }

            await upsertVendorProductInventory(tx, {
              organizationId,
              productId: product.id,
              stock: isPreorderImport ? 0 : stockNum,
              stockProvided: !isPreorderImport,
              expiryDate: parsedExpiryDate,
              expiryDateProvided: !isPreorderImport && expiryDate !== undefined,
              createdById: actorId,
            });
            const syncedProduct = await tx.product.findUnique({
              where: { id: product.id },
              select: {
                id: true,
                name: true,
                sku: true,
                price: true,
                stock: true,
              },
            });
            if (syncedProduct) product = syncedProduct;

            return { product, wasUpdate };
          };
          const { product, wasUpdate } = await prisma.$transaction(saveRow);

          results.products.push({
            id: product.id,
            name: product.name,
            sku: product.sku,
            price: Number(product.price),
            stock: product.stock,
          });
          if (wasUpdate) {
            results.updated++;
          } else {
            results.created++;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const message = `Мөр ${rowNum}: ${msg}`;
          results.errors.push(message);
          results.errorRows.push(
            toProductImportErrorRow(row, rowNum, message, colMap),
          );
          results.skipped++;
        }
      }

      return res.json({
        message: `${results.created} бараа шинээр, ${results.updated} бараа шинэчлэгдлээ${results.skipped > 0 ? `, ${results.skipped} алгасав` : ""}`,
        total: rows.length,
        ...results,
        _debug: {
          embeddedImageRows: embeddedImages.size,
          mediaFiles: mediaFileCount,
          hasRichData,
          hasDrawings,
        },
      });
    } catch (error) {
      console.error("import products error", error);
      return res.status(500).json({
        message: "Excel импорт хийхэд алдаа гарлаа",
        error: String(error),
      });
    }
  },
);

/* ─── GET /products/master-catalog/search ──────────────────────────── */
router.get(
  "/products/master-catalog/admin/export",
  requireAuth,
  async (req, res) => {
    if (!canAccessMasterCatalogAdmin(req)) {
      return res
        .status(403)
        .json({ message: "Нэгдсэн барааны сан экспортлох эрхгүй" });
    }
    try {
      const rows = await buildMasterCatalogDataset(
        String(req.query.search || ""),
      );
      const sheet = XLSX.utils.json_to_sheet(
        rows.map((row, index) => ({
          "№": index + 1,
          "Canonical ID": row.id,
          "Барааны нэр": row.canonicalName,
          Баркод: row.barcode || "",
          Брэнд: row.brand || "",
          Нэгж: row.unit || "",
          Ангилал: row.categoryName || "",
          "Өөр нэршлүүд": row.aliases.join(", "),
          "Холбогдсон бараа": row.linkedProductCount,
          "Байгууллагын тоо": row.organizationCount,
          "Системийн үлдэгдэл": row.systemStock,
          "90 хоногийн борлуулалт": row.systemSoldQuantity90d,
          "90 хоногийн татан авалт": row.systemRequestedQuantity90d,
          Шинэчилсэн: row.updatedAt,
        })),
      );
      sheet["!cols"] = [
        { wch: 6 },
        { wch: 38 },
        { wch: 34 },
        { wch: 18 },
        { wch: 18 },
        { wch: 12 },
        { wch: 22 },
        { wch: 45 },
        { wch: 18 },
        { wch: 18 },
        { wch: 20 },
        { wch: 22 },
        { wch: 22 },
        { wch: 24 },
      ];
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, "Нэгдсэн бараа");
      const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="master-products-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      );
      return res.send(Buffer.from(buffer));
    } catch (error) {
      console.error("master catalog export error", error);
      return res
        .status(500)
        .json({ message: "Excel экспорт хийхэд алдаа гарлаа" });
    }
  },
);

router.post(
  "/products/master-catalog/admin/enrich",
  requireAuth,
  async (req, res) => {
    if (!canAccessMasterCatalogAdmin(req))
      return res
        .status(403)
        .json({ message: "Нэгдсэн барааны сан шинэчлэх эрхгүй" });
    try {
      return res.json(await enrichMasterCatalog(req.body));
    } catch (error: unknown) {
      if (error instanceof CatalogEditError)
        return res.status(error.status).json({ message: error.message });
      console.error("master catalog enrichment error", error);
      return res.status(500).json({
        message:
          "Сан шинэчлэхэд алдаа гарлаа. Дууссан хэсгүүд хадгалагдсан; дахин тулгахад давхар нэмэгдэхгүй.",
      });
    }
  },
);

router.post(
  "/products/master-catalog/admin/sync",
  requireAuth,
  async (req, res) => {
    if (!canAccessMasterCatalogAdmin(req)) {
      return res
        .status(403)
        .json({ message: "Нэгдсэн барааны сан шинэчлэх эрхгүй" });
    }
    try {
      const products = await prisma.product.findMany({
        where: { masterProductId: null, deletedAt: null },
        select: {
          id: true,
          name: true,
          barcode: true,
          unit: true,
          description: true,
          businessCategory: { select: { name: true } },
          category: { select: { name: true } },
          images: {
            select: { url: true },
            orderBy: productImageOrderBy(),
            take: 1,
          },
        },
        orderBy: { createdAt: "asc" },
        take: 500,
      });
      let linked = 0;
      for (const product of products) {
        const master = await resolveMasterProduct(prisma, {
          name: product.name,
          barcode: product.barcode,
          unit: product.unit,
          description: product.description,
          imageUrl: product.images[0]?.url || null,
          categoryName:
            product.businessCategory?.name || product.category?.name || null,
        });
        if (!master) continue;
        await addMasterProductAlias(prisma, master.id, product.name);
        await prisma.product.update({
          where: { id: product.id },
          data: { masterProductId: master.id },
        });
        linked++;
      }
      const remaining = await prisma.product.count({
        where: { masterProductId: null, deletedAt: null },
      });
      return res.json({ linked, remaining, hasMore: remaining > 0 });
    } catch (error) {
      console.error("master catalog sync error", error);
      return res.status(500).json({
        message: "Нэгдсэн барааны сан шинэчлэхэд алдаа гарлаа",
      });
    }
  },
);

router.get(
  "/products/master-catalog/admin/ai-dataset",
  requireAuth,
  async (req, res) => {
    if (!canAccessMasterCatalogAdmin(req)) {
      return res.status(403).json({ message: "AI dataset авах эрхгүй" });
    }
    try {
      const products = await buildMasterCatalogDataset(
        String(req.query.search || ""),
      );
      return res.json({
        schemaVersion: "master-product-analytics.v1",
        generatedAt: new Date().toISOString(),
        periodDays: 90,
        privacy: "Aggregated metrics only; organization identities excluded",
        fields: {
          systemSoldQuantity90d: "Online + POS completed sales",
          systemRequestedQuantity90d: "Non-cancelled warehouse requests",
          systemStock: "Current stock across warehouses",
        },
        products,
      });
    } catch (error) {
      console.error("master catalog AI dataset error", error);
      return res
        .status(500)
        .json({ message: "AI dataset бэлтгэхэд алдаа гарлаа" });
    }
  },
);

router.get("/products/master-catalog/admin", requireAuth, async (req, res) => {
  if (!canAccessMasterCatalogAdmin(req)) {
    return res
      .status(403)
      .json({ message: "Нэгдсэн барааны сан харах эрхгүй" });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 50));
    const ids = await findMasterCatalogIds(
      String(req.query.search || "").slice(0, 200),
    );
    const start = (page - 1) * limit;
    const rows = await buildMasterCatalogDataset(
      "",
      undefined,
      ids.slice(start, start + limit),
    );
    return res.json({
      items: rows,
      total: ids.length,
      page,
      limit,
      hasMore: start + limit < ids.length,
      unlinkedProductCount: await prisma.product.count({
        where: { masterProductId: null, deletedAt: null },
      }),
    });
  } catch (error) {
    console.error("master catalog admin list error", error);
    return res
      .status(500)
      .json({ message: "Нэгдсэн барааны сан авахад алдаа гарлаа" });
  }
});

router.get(
  "/products/master-catalog/admin/:id",
  requireAuth,
  async (req, res) => {
    if (!canAccessMasterCatalogAdmin(req))
      return res
        .status(403)
        .json({ message: "Нэгдсэн барааны сан засах эрхгүй" });
    try {
      const item = await prisma.masterProduct.findUnique({
        where: { id: String(req.params.id) },
        select: catalogEditSelect,
      });
      if (!item) return res.status(404).json({ message: "Бараа олдсонгүй" });
      res.setHeader("Cache-Control", "no-store");
      return res.json(item);
    } catch {
      return res.status(500).json({ message: "Барааны мэдээлэл ачаалсангүй" });
    }
  },
);
router.patch(
  "/products/master-catalog/admin/:id",
  requireAuth,
  async (req, res) => {
    if (!canAccessMasterCatalogAdmin(req))
      return res
        .status(403)
        .json({ message: "Нэгдсэн барааны сан засах эрхгүй" });
    try {
      return res.json(await saveCatalogEdit(String(req.params.id), req.body));
    } catch (error: unknown) {
      if (error instanceof CatalogEditError)
        return res.status(error.status).json({ message: error.message });
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        return res
          .status(409)
          .json({ message: "Энэ баркод өөр нэгдсэн бараанд бүртгэлтэй байна" });
      return res.status(500).json({ message: "Барааны мэдээлэл хадгалсангүй" });
    }
  },
);

router.get("/products/master-catalog/search", requireAuth, async (req, res) => {
  try {
    const query = String(req.query.q || "").trim();
    const barcode = normalizeMasterBarcode(String(req.query.barcode || ""));
    if (!barcode && query.length < 2) return res.json([]);

    const normalizedQuery = normalizeMasterName(query);
    const products = await prisma.masterProduct.findMany({
      where: {
        status: "ACTIVE",
        ...(barcode
          ? { barcode }
          : {
              OR: [
                { normalizedName: { contains: normalizedQuery } },
                {
                  aliases: {
                    some: { normalizedValue: { contains: normalizedQuery } },
                  },
                },
              ],
            }),
      },
      select: {
        id: true,
        canonicalName: true,
        barcode: true,
        brand: true,
        unit: true,
        description: true,
        imageUrl: true,
        categoryName: true,
        _count: { select: { products: true } },
      },
      orderBy: [{ products: { _count: "desc" } }, { canonicalName: "asc" }],
      take: 40,
    });

    const categories = await prisma.businessCategory.findMany({
      where: {
        name: {
          in: products.flatMap((product) =>
            product.categoryName ? [product.categoryName] : [],
          ),
        },
      },
      select: { id: true, name: true },
    });
    const categoryIds = new Map(
      categories.map((category) => [category.name, category.id]),
    );

    const seen = new Set<string>();
    return res.json(
      products
        .filter((product) => {
          const key = product.barcode
            ? `barcode:${product.barcode}`
            : `name:${normalizeMasterName(product.canonicalName)}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 12)
        .map(({ _count, ...product }) => {
          return {
            ...product,
            businessCategoryId: product.categoryName
              ? (categoryIds.get(product.categoryName) ?? null)
              : null,
            suggestedSku: null,
            suggestedPrice: null,
            taxType: null,
            cityTaxRate: null,
            classificationCode: null,
            taxProductCode: null,
            sourceCompleteness: [
              product.canonicalName,
              product.barcode,
              product.unit,
              product.description,
              product.imageUrl,
              product.categoryName,
            ].filter(Boolean).length,
            usageCount: _count.products,
            exactBarcodeMatch: Boolean(barcode && product.barcode === barcode),
          };
        }),
    );
  } catch (error) {
    console.error("search master products error", error);
    return res
      .status(500)
      .json({ message: "Нэгдсэн барааны сан хайхад алдаа гарлаа" });
  }
});

/* ─── GET /products/:id ─────────────────────────────────────────────── */
router.get("/products/:id/recommendations", optionalAuth, async (req, res) => {
  try {
    const rawLimit = parseInt(String(req.query.limit || ""), 10);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(20, rawLimit) : 8;
    const visitorId = String(req.query.visitorId || "").trim();

    const source = await prisma.product.findUnique({
      where: { id: req.params.id, deletedAt: null },
      include: {
        images: {
          select: { id: true, url: true },
          orderBy: productImageOrderBy(),
          take: 1,
        },
        businessCategory: {
          select: {
            id: true,
            name: true,
            slug: true,
            parent: { select: { id: true, name: true, slug: true } },
          },
        },
        organization: {
          select: {
            id: true,
            name: true,
            status: true,
            deletedAt: true,
          },
        },
      },
    });

    if (!source?.organizationId || !source.organization)
      return res.status(404).json({ message: "Бараа олдсонгүй" });

    const canBypassVisibility = await canBypassWebProductsVisibility(
      req,
      source.organizationId,
    );
    if (!canBypassVisibility && !(await areWebProductsGloballyEnabled())) {
      return res.status(404).json({ message: "Бараа олдсонгүй" });
    }

    // Marketplace opt-in controls discovery, not links from the public storefront.
    const sourceIsPubliclyVisible =
      hasPublicProductState(source) &&
      hasPublicProductCatalogQuality(source);

    if (!canBypassVisibility && !sourceIsPubliclyVisible) {
      return res.status(404).json({ message: "Бараа олдсонгүй" });
    }

    const candidateWhere: any = {
      id: { not: source.id },
      ...PUBLIC_PRODUCT_STATE_FILTER,
      organization: { deletedAt: null, status: "ACTIVE" },
    };

    if (!canBypassAllWebProductsVisibility(req)) {
      const visibleOrganizationIds =
        await getWebProductsEnabledOrganizationIds();
      candidateWhere.organizationId = { in: visibleOrganizationIds };
    }

    const categoryIds = source.businessCategoryId
      ? await resolveBusinessCategoryFilter(source.businessCategoryId)
      : [];
    const parentCategoryId = source.businessCategory?.parent?.id;
    const categorySignals = [
      ...(categoryIds.length > 0
        ? [{ businessCategoryId: { in: categoryIds } }]
        : []),
      ...(parentCategoryId
        ? [{ businessCategory: { parentId: parentCategoryId } }]
        : []),
      { organizationId: source.organizationId },
    ];

    const candidates = await prisma.product.findMany({
      where: {
        ...candidateWhere,
        OR: categorySignals,
      },
      take: 80,
      orderBy: { createdAt: "desc" },
      include: {
        images: {
          select: { id: true, url: true },
          orderBy: productImageOrderBy(),
        },
        businessCategory: {
          select: {
            id: true,
            name: true,
            slug: true,
            parent: { select: { id: true, name: true, slug: true } },
          },
        },
        organization: { select: { id: true, name: true, logoUrl: true } },
        discounts: {
          where: { isActive: true, validUntil: { gte: new Date() } },
          select: { percent: true, validUntil: true },
          take: 1,
        },
      },
    });

    const interestProfile = await getSafeProductInterestProfile({
      userId: (req as any).user?.userId,
      visitorId,
    });

    const ranked = candidates
      .map((candidate) => ({
        ...candidate,
        similarityScore: scoreProductSimilarity(source, candidate),
        interestScore: scoreProductForInterest(candidate, interestProfile),
      }))
      .filter(
        (candidate) =>
          candidate.similarityScore > 0 || candidate.interestScore > 0,
      )
      .sort((a, b) => {
        const aScore = a.similarityScore + (a.interestScore || 0) * 0.28;
        const bScore = b.similarityScore + (b.interestScore || 0) * 0.28;
        if (bScore !== aScore) {
          return bScore - aScore;
        }
        return (
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      });

    const related = ranked.slice(0, limit);
    const relatedIds = new Set(related.map((candidate) => candidate.id));
    const vendor = ranked
      .filter(
        (candidate) =>
          candidate.organizationId === source.organizationId &&
          !relatedIds.has(candidate.id),
      )
      .slice(0, Math.min(6, limit));

    return res.json({
      relatedProducts: related.map((product) => ({
        ...product,
        stock: fromPosStoredStockQuantity(product.stock, product.unit),
      })),
      vendorProducts: vendor.map((product) => ({
        ...product,
        stock: fromPosStoredStockQuantity(product.stock, product.unit),
      })),
    });
  } catch (error) {
    console.error("get product recommendations error", error);
    return res.status(500).json({
      message: "Санал болгох бараа авахад алдаа гарлаа",
      error: String(error),
    });
  }
});

// Exact lookup is scoped to the authenticated store, including inactive products.
router.get(
  "/products/registration/barcode",
  requireAuth,
  requireOrgPermission({ from: "query" }, Permission.CREATE_PRODUCTS),
  async (req, res) => {
    const organizationId = String(req.query.organizationId || "").trim();
    const barcode = String(req.query.barcode || "").trim();
    if (!barcode || barcode.length > 128) {
      return res.status(400).json({ message: "Баркод 1–128 тэмдэгт байна." });
    }
    try {
      const product = await prisma.product.findFirst({
        where: {
          organizationId,
          barcode: { equals: barcode, mode: "insensitive" },
          deletedAt: null,
        },
        include: {
          images: true,
          businessCategory: { select: { id: true, name: true } },
        },
      });
      return res.json({ product });
    } catch {
      return res
        .status(500)
        .json({ message: "Баркод шалгаж чадсангүй. Дахин оролдоно уу." });
    }
  },
);

router.use(productRecipeRoutes);
router.use(restaurantSupplyRoutes);

router.get("/products/:id", optionalAuth, async (req, res) => {
  try {
    const product = await prisma.product.findUnique({
      where: { id: req.params.id, deletedAt: null },
      include: {
        images: {
          select: { id: true, url: true },
          orderBy: productImageOrderBy(),
        },
        supplierDocument: {
          select: { frontImageUrl: true, backImageUrl: true },
        },
        businessCategory: { select: { id: true, name: true, slug: true } },
        organization: {
          select: {
            id: true,
            name: true,
            logoUrl: true,
            status: true,
            deletedAt: true,
            qpayEnabled: true,
            qpayMerchantId: true,
          },
        },
        discounts: {
          where: { isActive: true, validUntil: { gte: new Date() } },
          select: { percent: true, validUntil: true },
          take: 1,
        },
      },
    });
    if (!product?.organizationId || !product.organization)
      return res.status(404).json({ message: "Бараа олдсонгүй" });
    const canBypassVisibility = await canBypassWebProductsVisibility(
      req,
      product.organizationId,
    );
    if (!canBypassVisibility && !(await areWebProductsGloballyEnabled())) {
      return res.status(404).json({ message: "Бараа олдсонгүй" });
    }

    // Match direct access to the public storefront, independently of discovery opt-in.
    const isPubliclyVisible =
      hasPublicProductState(product) &&
      hasPublicProductCatalogQuality(product);

    if (!canBypassVisibility && !isPubliclyVisible) {
      return res.status(404).json({ message: "Бараа олдсонгүй" });
    }

    const { organization, supplierDocument, ...safeProduct } = product;
    const preorderCapacityByProductId = await getPreorderCapacityProgress(
      prisma,
      [product],
    );
    return res.json({
      ...safeProduct,
      stock: fromPosStoredStockQuantity(product.stock, product.unit),
      lowStockThreshold: Number(product.lowStockThreshold),
      ...preorderCapacityByProductId.get(product.id),
      ...(canBypassVisibility
        ? {
            preorderSupplierFrontImageUrl:
              supplierDocument?.frontImageUrl ?? null,
            preorderSupplierBackImageUrl:
              supplierDocument?.backImageUrl ?? null,
          }
        : {}),
      organization: {
        id: organization.id,
        name: organization.name,
        logoUrl: organization.logoUrl,
        paymentConfigured: Boolean(
          organization.qpayEnabled && organization.qpayMerchantId,
        ),
      },
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Алдаа гарлаа", error: String(error) });
  }
});

/* ─── POST /products ────────────────────────────────────────────────── */
router.post(
  "/products",
  requireAuth,
  requireOrgPermission({ from: "body" }, Permission.CREATE_PRODUCTS),
  async (req, res) => {
    try {
      const {
        organizationId,
        masterProductId,
        name,
        description,
        specifications,
        sku,
        barcode,
        unit,
        price,
        wholesalePrice,
        orderPrice,
        costPrice,
        priceTier,
        taxType,
        cityTaxRate,
        classificationCode,
        taxProductCode,
        restaurantProductType,
        isRestaurantMenuItem,
        isTakeawayAvailable,
        takeawayPackagingFee,
        isSoldByPiece,
        pieceSmallPackSize,
        pieceSmallPackFee,
        pieceLargePackSize,
        pieceLargePackFee,
        menuCategory,
        kitchenStation,
        preparationMinutes,
        stock,
        lowStockThreshold,
        expiryDate,
        supplyType,
        preorderLeadTimeDays,
        preorderCapacity,
        preorderSupplierFrontImageUrl,
        preorderSupplierBackImageUrl,
        preorderNote,
        preorderPriceCurrency,
        preorderPriceAmount,
        marketplacePriority,
        businessCategoryId: inputCategoryId,
        images, // string[] — base64 or URL
      } = req.body;

      let businessCategoryId = inputCategoryId;
      let businessCategoryName: string | null = null;

      if (!organizationId || !name || (price === undefined && !priceTier)) {
        return res
          .status(400)
          .json({ message: "organizationId, name, price шаардлагатай" });
      }

      // Auto-resolve businessCategoryId from organization if not provided
      if (!businessCategoryId) {
        const org = await prisma.organization.findUnique({
          where: { id: organizationId },
          select: { businessCategory: true },
        });
        if (org?.businessCategory) {
          const matched = await prisma.businessCategory.findFirst({
            where: {
              slug: { equals: org.businessCategory, mode: "insensitive" },
            },
            select: { id: true },
          });
          if (matched) businessCategoryId = matched.id;
        }
      }

      const normalizedSupplyType = normalizeSupplyType(supplyType);
      const normalizedPriceTier = priceTier == null || priceTier === ""
        ? null
        : isProductPriceTier(priceTier) ? priceTier : undefined;
      if (normalizedPriceTier === undefined) {
        return res.status(400).json({ message: "Үнийн ангилал A+, A, B, C, D, F-ийн аль нэг байна" });
      }
      const costPriceNum = costPrice === undefined || costPrice === null || costPrice === ""
        ? null : Number(costPrice);
      if (costPriceNum !== null && (!Number.isFinite(costPriceNum) || costPriceNum < 0)) {
        return res.status(400).json({ message: "Өртөг үнэ буруу байна" });
      }
      const tierPrice = normalizedPriceTier
        ? calculateProductTierPrice(costPriceNum ?? 0, normalizedPriceTier)
        : null;
      if (normalizedPriceTier && tierPrice === null) {
        return res.status(400).json({ message: "Үнийн ангилал ашиглахын өмнө авсан үнийг 0-ээс их дүнгээр зөв оруулна уу" });
      }
      const normalizedUnit =
        normalizedSupplyType === "CHINA_PREORDER"
          ? "pcs"
          : normalizePosMeasureUnit(unit);
      let preorderConversion = null;
      if (normalizedSupplyType === "CHINA_PREORDER" && !normalizedPriceTier) {
        try {
          preorderConversion = await resolvePreorderPrice(
            preorderPriceAmount ?? price,
            preorderPriceCurrency,
          );
        } catch (error) {
          if (error instanceof InvalidPreorderPriceError) {
            return res.status(400).json({
              message: "Захиалгын барааны валют эсвэл үнэ буруу байна",
            });
          }
          console.error("[preorder price conversion]", error);
          return res
            .status(502)
            .json({ message: "ХААН Банкны ханшаар үнэ тооцож чадсангүй" });
        }
      }
      const priceNum =
        tierPrice ?? preorderConversion?.priceMnt ?? parseFloat(String(price));
      if (!Number.isFinite(priceNum) || priceNum < 0) {
        return res.status(400).json({ message: "Үнэ буруу байна" });
      }
      const parseOptionalPrice = (value: unknown) => {
        if (value === undefined || value === null || value === "") return null;
        const parsed = Number(value);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
      };
      const wholesalePriceNum = parseOptionalPrice(wholesalePrice);
      const orderPriceNum = parseOptionalPrice(orderPrice);
      if (wholesalePriceNum === undefined || orderPriceNum === undefined) {
        return res.status(400).json({ message: "Нэмэлт үнэ буруу байна" });
      }

      const displayStockNum =
        stock === undefined || stock === "" ? 0 : Number(stock);
      const stockNum = toPosStoredStockQuantity(
        displayStockNum,
        normalizedUnit,
      );
      if (
        !Number.isFinite(displayStockNum) ||
        displayStockNum < 0 ||
        (normalizedUnit === "pcs" && !Number.isInteger(displayStockNum)) ||
        (normalizedUnit === "kg" &&
          Math.abs(
            displayStockNum * 1_000 - Math.round(displayStockNum * 1_000),
          ) > 0.000001) ||
        stockNum > 2_147_483_647
      ) {
        return res
          .status(400)
          .json({ message: "Нөөц 0-2,147,483,647 хооронд байх ёстой" });
      }
      const normalizedLowStockThreshold = normalizeLowStockThreshold(
        lowStockThreshold,
        normalizedUnit,
      );
      if (normalizedLowStockThreshold === undefined) {
        return res.status(400).json({
          message:
            normalizedUnit === "kg"
              ? "Барааны доод үлдэгдэл 0.001 кг нарийвчлалтай зөв байх ёстой"
              : "Барааны доод үлдэгдэл бүхэл ширхэгээр зөв байх ёстой",
        });
      }

      const parsedExpiryDate =
        normalizedSupplyType === "CHINA_PREORDER"
          ? null
          : parseOptionalExpiryDate(expiryDate);
      if (expiryDate !== undefined && parsedExpiryDate === undefined) {
        return res.status(400).json({ message: "Дуусах хугацаа буруу байна" });
      }
      const normalizedTaxType = normalizeTaxType(taxType);
      const restaurantMenuEnabled = isTruthyQueryValue(isRestaurantMenuItem);
      const takeawayAvailable =
        isTakeawayAvailable === undefined
          ? true
          : isTruthyQueryValue(isTakeawayAvailable);
      const defaultTakeawayPackagingFee = restaurantMenuEnabled
        ? await getDefaultTakeawayPackagingFee(organizationId)
        : 0;
      const normalizedTakeawayPackagingFee = normalizeTakeawayPackagingFee(
        restaurantMenuEnabled && takeawayAvailable ? takeawayPackagingFee : 0,
        defaultTakeawayPackagingFee,
      );
      if (normalizedTakeawayPackagingFee === undefined) {
        return res.status(400).json({
          message: "Савны үнэ 0-10,000,000₮ бүхэл тоо байна",
        });
      }
      const soldByPiece =
        restaurantMenuEnabled && isTruthyQueryValue(isSoldByPiece);
      const normalizedPieceSmallPackSize = normalizePiecePackSize(
        soldByPiece ? pieceSmallPackSize : undefined,
        3,
      );
      const normalizedPieceLargePackSize = normalizePiecePackSize(
        soldByPiece ? pieceLargePackSize : undefined,
        6,
      );
      const normalizedPieceSmallPackFee = normalizeTakeawayPackagingFee(
        soldByPiece ? pieceSmallPackFee : undefined,
        300,
      );
      const normalizedPieceLargePackFee = normalizeTakeawayPackagingFee(
        soldByPiece ? pieceLargePackFee : undefined,
        800,
      );
      if (
        normalizedPieceSmallPackSize === undefined ||
        normalizedPieceLargePackSize === undefined ||
        normalizedPieceSmallPackFee === undefined ||
        normalizedPieceLargePackFee === undefined ||
        normalizedPieceSmallPackSize >= normalizedPieceLargePackSize
      ) {
        return res.status(400).json({
          message:
            "Ширхэгийн савны багтаамж, үнэ буруу байна. Жижиг савны багтаамж том саваас бага байна.",
        });
      }
      const restaurantClassificationFallback = restaurantMenuEnabled
        ? String(classificationCode ?? "").trim() ||
          (await getDefaultRestaurantClassificationCode(organizationId))
        : EBARIMT_GROCERY_FALLBACK_CLASSIFICATION_CODE;
      const normalizedClassificationCode = normalizeClassificationCode(
        classificationCode,
        restaurantClassificationFallback,
      );
      const normalizedTaxProductCode = normalizeTaxProductCode(
        normalizedTaxType,
        taxProductCode,
      );
      const taxValidationError = getEbarimtTaxValidationError(
        normalizedTaxType,
        normalizedClassificationCode,
        normalizedTaxProductCode,
      );
      if (taxValidationError) {
        return res.status(400).json({ message: taxValidationError });
      }
      const normalizedCityTaxRate = normalizePercent(cityTaxRate, 0);
      if (normalizedCityTaxRate === undefined) {
        return res
          .status(400)
          .json({ message: "Хотын татвар 0-2% хооронд байх ёстой" });
      }
      const normalizedPreparationMinutes =
        normalizePreparationMinutes(preparationMinutes);
      if (normalizedPreparationMinutes === undefined) {
        return res.status(400).json({
          message: "Бэлтгэх хугацаа 0-1440 минутын хооронд байх ёстой",
        });
      }
      const normalizedMenuCategory = restaurantMenuEnabled
        ? normalizeRestaurantMenuCategory(menuCategory)
        : null;
      const normalizedKitchenStation = restaurantMenuEnabled
        ? normalizeKitchenStation(kitchenStation)
        : null;
      if (
        restaurantMenuEnabled &&
        (!normalizedMenuCategory || !normalizedKitchenStation)
      ) {
        return res.status(400).json({
          message: "Хоолны ангилал болон гал тогооны хэсэг шаардлагатай",
        });
      }
      if (
        normalizedSupplyType === "CHINA_PREORDER" &&
        !(await isOrgFeatureEnabled(
          organizationId,
          PREORDER_PRODUCTS_FEATURE_KEY,
        ))
      ) {
        return res
          .status(403)
          .json({ message: "Захиалгын бараа бүртгэх эрх нээгдээгүй байна" });
      }
      const normalizedLeadTimeDays =
        normalizePreorderLeadTimeDays(preorderLeadTimeDays);
      if (normalizedLeadTimeDays === undefined) {
        return res
          .status(400)
          .json({ message: "Ирэх хоног 0-365 хооронд байх ёстой" });
      }
      const normalizedPreorderCapacity =
        normalizePreorderCapacity(preorderCapacity);
      if (normalizedPreorderCapacity === undefined) {
        return res.status(400).json({
          message: "Дүүрэх хүний тоо 1-1,000,000 хооронд бүхэл тоо байх ёстой",
        });
      }
      const normalizedSupplierFrontImage = normalizeSupplierDocumentImage(
        preorderSupplierFrontImageUrl,
      );
      const normalizedSupplierBackImage = normalizeSupplierDocumentImage(
        preorderSupplierBackImageUrl,
      );
      if (
        normalizedSupplyType === "CHINA_PREORDER" &&
        Boolean(normalizedSupplierFrontImage) !==
          Boolean(normalizedSupplierBackImage)
      ) {
        return res.status(400).json({
          message:
            "Нийлүүлэгчийн мэдээллийн урд болон ард талын зургийг хоёуланг оруулна уу",
        });
      }
      const normalizedMarketplacePriority =
        normalizeMarketplacePriority(marketplacePriority);
      if (normalizedMarketplacePriority === undefined) {
        return res.status(400).json({
          message:
            "Marketplace дараалал 0-1,000,000 хооронд бүхэл тоо байх ёстой",
        });
      }
      if (
        restaurantProductType !== undefined &&
        !isRestaurantProductType(restaurantProductType)
      ) {
        return res
          .status(400)
          .json({
            message: "Бүтээгдэхүүний бүртгэлийн төрлийг зөв сонгоно уу",
          });
      }
      const normalizedSpecifications =
        normalizeProductSpecifications(specifications);
      if (
        specifications !== undefined &&
        normalizedSpecifications === undefined
      ) {
        return res.status(400).json({
          message:
            "Үзүүлэлт хамгийн ихдээ 40 мөр, нэр 80, утга 500 тэмдэгт байна",
        });
      }

      const normalizedSku = sku ? String(sku).trim() : null;
      const normalizedBarcode = barcode ? String(barcode).trim() : null;
      if (normalizedSku) {
        const existingSku = await prisma.product.findFirst({
          where: {
            organizationId,
            sku: normalizedSku,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (existingSku) {
          return res.status(409).json({
            message: "Ижил SKU-тэй бараа аль хэдийн бүртгэлтэй байна",
          });
        }
      }

      if (normalizedBarcode) {
        const existingBarcode = await prisma.product.findFirst({
          where: {
            organizationId,
            barcode: normalizedBarcode,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (existingBarcode) {
          return res.status(409).json({
            message: "Ижил баркодтой бараа танай бүртгэлд байна",
          });
        }
      }

      if (businessCategoryId) {
        const category = await prisma.businessCategory.findUnique({
          where: { id: String(businessCategoryId) },
          select: { id: true, name: true },
        });
        if (!category) {
          return res
            .status(400)
            .json({ message: "Сонгосон ангилал олдсонгүй" });
        }
        businessCategoryName = category.name;
      }

      const imageUrls = normalizeProductImageUrls(images);
      if (!imageUrls) {
        return res.status(400).json({
          message:
            "Зураг буруу байна. 5 хүртэлх upload хийгдсэн зураг ашиглана уу.",
        });
      }
      const actorId = (req as any).user?.userId ?? null;
      const reviewData = await getReviewStatusForVendorMutation();

      const product = await prisma.$transaction(async (tx) => {
        await lockOrganizationInventory(tx, organizationId);
        const masterProduct = await resolveMasterProduct(tx, {
          masterProductId: masterProductId ? String(masterProductId) : null,
          name: String(name),
          barcode: normalizedBarcode,
          unit: normalizedUnit,
          description: description ? String(description) : null,
          imageUrl: imageUrls[0] || null,
          categoryName: businessCategoryName,
        });
        if (!masterProduct) {
          throw new Error("MASTER_PRODUCT_NOT_FOUND");
        }

        const created = await tx.product.create({
          data: {
            organizationId,
            masterProductId: masterProduct.id,
            submittedById: actorId,
            // Preserve the owner's submitted values; selecting a catalog entry only pre-fills the form.
            name: String(name).trim(),
            description: description ? String(description).trim() : null,
            specifications: normalizedSpecifications,
            sku: normalizedSku,
            barcode: normalizedBarcode,
            unit: normalizedUnit,
            price: priceNum,
            wholesalePrice: wholesalePriceNum,
            orderPrice: orderPriceNum,
            costPrice: costPriceNum,
            priceTier: normalizedPriceTier,
            taxType: normalizedTaxType,
            cityTaxRate: normalizedCityTaxRate,
            classificationCode: normalizedClassificationCode,
            taxProductCode: normalizedTaxProductCode,
            restaurantProductType: isRestaurantProductType(
              restaurantProductType,
            )
              ? restaurantProductType
              : null,
            isRestaurantMenuItem: restaurantMenuEnabled,
            isTakeawayAvailable: takeawayAvailable,
            takeawayPackagingFee: normalizedTakeawayPackagingFee,
            isSoldByPiece: soldByPiece,
            pieceSmallPackSize: normalizedPieceSmallPackSize,
            pieceSmallPackFee: normalizedPieceSmallPackFee,
            pieceLargePackSize: normalizedPieceLargePackSize,
            pieceLargePackFee: normalizedPieceLargePackFee,
            menuCategory: normalizedMenuCategory,
            kitchenStation: normalizedKitchenStation,
            preparationMinutes: restaurantMenuEnabled
              ? normalizedPreparationMinutes
              : null,
            stock: stockNum,
            lowStockThreshold: normalizedLowStockThreshold,
            supplyType: normalizedSupplyType,
            preorderLeadTimeDays:
              normalizedSupplyType === "CHINA_PREORDER"
                ? normalizedLeadTimeDays
                : null,
            preorderCapacity:
              normalizedSupplyType === "CHINA_PREORDER"
                ? normalizedPreorderCapacity
                : null,
            preorderNote:
              normalizedSupplyType === "CHINA_PREORDER" && preorderNote
                ? String(preorderNote).trim()
                : null,
            ...(preorderConversion
              ? toPreorderPriceMetadata(preorderConversion)
              : {
                  preorderPriceCurrency: null,
                  preorderPriceAmount: null,
                  preorderExchangeRate: null,
                  preorderMarkupPercent: null,
                  preorderRateSource: null,
                  preorderRateFetchedAt: null,
                }),
            marketplacePriority: normalizedMarketplacePriority,
            businessCategoryId: businessCategoryId || null,
            isActive: true,
            ...reviewData,
            images: {
              create: toOrderedProductImages(imageUrls),
            },
            supplierDocument:
              normalizedSupplyType === "CHINA_PREORDER" &&
              normalizedSupplierFrontImage &&
              normalizedSupplierBackImage
                ? {
                    create: {
                      frontImageUrl: normalizedSupplierFrontImage,
                      backImageUrl: normalizedSupplierBackImage,
                    },
                  }
                : undefined,
          },
          include: {
            images: {
              select: { id: true, url: true },
              orderBy: productImageOrderBy(),
            },
            supplierDocument: {
              select: { frontImageUrl: true, backImageUrl: true },
            },
            businessCategory: { select: { id: true, name: true, slug: true } },
          },
        });

        await addMasterProductAlias(tx, masterProduct.id, String(name));
        if (!masterProduct.sourceProductId) {
          await tx.masterProduct.update({
            where: { id: masterProduct.id },
            data: {
              sourceProductId: created.id,
              imageUrl: masterProduct.imageUrl || imageUrls[0] || null,
            },
          });
        }

        await upsertVendorProductInventory(tx, {
          organizationId,
          productId: created.id,
          stock: stockNum,
          stockProvided:
            normalizedSupplyType !== "CHINA_PREORDER" || stockNum > 0,
          expiryDate: parsedExpiryDate,
          expiryDateProvided:
            expiryDate !== undefined &&
            normalizedSupplyType !== "CHINA_PREORDER",
          createdById: actorId,
        });

        const currentExpiryDate = await findProductExpiryDate(tx, created.id);
        const { supplierDocument, ...createdProduct } = created;
        return {
          ...createdProduct,
          stock: fromPosStoredStockQuantity(created.stock, created.unit),
          lowStockThreshold: Number(created.lowStockThreshold),
          preorderSupplierFrontImageUrl:
            supplierDocument?.frontImageUrl ?? null,
          preorderSupplierBackImageUrl: supplierDocument?.backImageUrl ?? null,
          expiryDate: currentExpiryDate?.toISOString() ?? null,
        };
      });

      return res.status(201).json(product);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "MASTER_PRODUCT_NOT_FOUND"
      ) {
        return res.status(400).json({
          message: "Сонгосон нэгдсэн бараа олдсонгүй",
        });
      }
      const maybePrisma = error as {
        code?: string;
        meta?: { target?: unknown };
      };
      if (maybePrisma?.code === "P2002") {
        const target = Array.isArray(maybePrisma.meta?.target)
          ? maybePrisma.meta?.target.join(",")
          : String(maybePrisma.meta?.target || "");
        if (target.includes("organizationId") && target.includes("sku")) {
          return res.status(409).json({
            message: "Ижил SKU-тэй бараа аль хэдийн бүртгэлтэй байна",
          });
        }
        return res.status(409).json({
          message: target
            ? `Давхардсан утга байна (${target})`
            : "Давхардсан утга байна",
        });
      }
      if (maybePrisma?.code === "P2003") {
        return res.status(400).json({
          message:
            "Холбоотой өгөгдөл буруу байна (ангилал/байгууллага шалгана уу)",
        });
      }
      console.error("create product error", error);
      return res
        .status(500)
        .json({ message: "Бараа үүсгэхэд алдаа гарлаа", error: String(error) });
    }
  },
);

/* ─── POST /products/:id/preorder-cycle/restart ─────────────────────── */
router.post(
  "/products/:id/preorder-cycle/restart",
  requireAuth,
  async (req, res) => {
    try {
      const id = req.params.id as string;
      const existing = await prisma.product.findUnique({
        where: { id, deletedAt: null },
      });
      if (!existing) {
        return res.status(404).json({ message: "Бараа олдсонгүй" });
      }

      const permission = await assertProductMutationPermission(
        req,
        res,
        existing,
      );
      if (!permission) return;
      if (
        existing.supplyType !== "CHINA_PREORDER" ||
        existing.preorderCapacity === null
      ) {
        return res.status(409).json({
          message: "Зөвхөн багтаамжтай захиалгын барааг дахин эхлүүлнэ",
        });
      }

      const preorderCycleStartedAt = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ locked: number }>>`
          SELECT 1 AS locked
          FROM pg_advisory_xact_lock(hashtext(${`preorder-capacity:${id}`}))
        `;
        await assertProductInventoryMutation(tx, existing);
        await tx.product.update({
          where: { id },
          data: { preorderCycleStartedAt },
        });
      });

      return res.json({
        message: "Шинэ захиалгын мөчлөг эхэллээ",
        preorderCycleStartedAt,
        preorderParticipantCount: 0,
        preorderRemaining: existing.preorderCapacity,
        preorderIsFull: false,
      });
    } catch (error) {
      console.error("restart preorder cycle error", error);
      const failure = productMutationErrorResponse(error);
      return res.status(failure.status).json({ message: failure.message });
    }
  },
);

// Changing availability must not resubmit product content or run stock/price edits.
router.patch("/products/:id/availability", requireAuth, async (req, res) => {
  try {
    const id = String(req.params.id);
    const isActive: unknown = req.body?.isActive;
    if (typeof isActive !== "boolean")
      return res.status(400).json({ message: "Борлуулалтын төлөв буруу байна" });

    const existing = await prisma.product.findUnique({
      where: { id, deletedAt: null, managedByWarehouseId: null },
      select: { id: true, organizationId: true, managedByWarehouseId: true },
    });
    if (!existing || !existing.organizationId)
      return res.status(404).json({ message: "Бүтээгдэхүүн олдсонгүй" });
    if (!(await assertProductMutationPermission(req, res, existing))) return;

    const product = await prisma.$transaction(async (tx) => {
      await assertProductInventoryMutation(tx, existing);
      return tx.product.update({
        where: { id },
        data: { isActive },
        select: { id: true, isActive: true },
      });
    });
    return res.json(product);
  } catch (error) {
    const failure = productMutationErrorResponse(error);
    return res.status(failure.status).json({ message: failure.message });
  }
});

/* ─── PATCH /products/:id ───────────────────────────────────────────── */
router.patch("/products/:id", requireAuth, async (req, res) => {
  try {
    const id = req.params.id as string;
    const {
      name,
      description,
      specifications,
      sku,
      barcode,
      unit,
      price,
      wholesalePrice,
      orderPrice,
      costPrice,
      priceTier,
      taxType,
      cityTaxRate,
      classificationCode,
      taxProductCode,
      restaurantProductType,
      isRestaurantMenuItem,
      isTakeawayAvailable,
      takeawayPackagingFee,
      isSoldByPiece,
      pieceSmallPackSize,
      pieceSmallPackFee,
      pieceLargePackSize,
      pieceLargePackFee,
      menuCategory,
      kitchenStation,
      preparationMinutes,
      stock,
      lowStockThreshold,
      expiryDate,
      supplyType,
      preorderLeadTimeDays,
      preorderCapacity,
      preorderSupplierFrontImageUrl,
      preorderSupplierBackImageUrl,
      preorderNote,
      preorderPriceCurrency,
      preorderPriceAmount,
      marketplacePriority,
      businessCategoryId,
      isActive,
      images, // full replacement: string[]
    } = req.body;

    const existing = await prisma.product.findUnique({
      where: { id, deletedAt: null },
      include: {
        supplierDocument: {
          select: { frontImageUrl: true, backImageUrl: true },
        },
      },
    });
    if (!existing) return res.status(404).json({ message: "Бараа олдсонгүй" });

    const perm = await assertProductMutationPermission(req, res, existing);
    if (!perm) return;

    const nextSupplyType =
      supplyType !== undefined
        ? normalizeSupplyType(supplyType)
        : existing.supplyType;
    const nextPriceTier = priceTier === undefined
      ? existing.priceTier ?? null
      : priceTier === null || priceTier === ""
        ? null : isProductPriceTier(priceTier) ? priceTier : undefined;
    if (nextPriceTier === undefined) {
      return res.status(400).json({ message: "Үнийн ангилал A+, A, B, C, D, F-ийн аль нэг байна" });
    }
    const nextCostPrice = costPrice === undefined
      ? (existing.costPrice === null ? null : Number(existing.costPrice))
      : costPrice === null || costPrice === "" ? null : Number(costPrice);
    if (costPrice !== undefined && nextCostPrice !== null && (!Number.isFinite(nextCostPrice) || nextCostPrice < 0)) {
      return res.status(400).json({ message: "Өртөг үнэ буруу байна" });
    }
    const applyTierPricing = Boolean(nextPriceTier) &&
      (priceTier !== undefined || costPrice !== undefined || price !== undefined || supplyType !== undefined);
    const tierPrice = nextPriceTier && applyTierPricing
      ? calculateProductTierPrice(nextCostPrice ?? 0, nextPriceTier) : null;
    if (applyTierPricing && tierPrice === null) {
      return res.status(400).json({ message: "Үнийн ангилал ашиглахын өмнө авсан үнийг 0-ээс их дүнгээр зөв оруулна уу" });
    }
    const nextUnit =
      nextSupplyType === "CHINA_PREORDER"
        ? "pcs"
        : unit !== undefined
          ? normalizePosMeasureUnit(unit)
          : normalizePosMeasureUnit(existing.unit);
    const parsedExpiryDate =
      nextSupplyType === "CHINA_PREORDER"
        ? null
        : parseOptionalExpiryDate(expiryDate);
    if (expiryDate !== undefined && parsedExpiryDate === undefined) {
      return res.status(400).json({ message: "Дуусах хугацаа буруу байна" });
    }
    const supplierImagesProvided =
      preorderSupplierFrontImageUrl !== undefined ||
      preorderSupplierBackImageUrl !== undefined;
    const nextSupplierFrontImage =
      preorderSupplierFrontImageUrl !== undefined
        ? normalizeSupplierDocumentImage(preorderSupplierFrontImageUrl)
        : (existing.supplierDocument?.frontImageUrl ?? null);
    const nextSupplierBackImage =
      preorderSupplierBackImageUrl !== undefined
        ? normalizeSupplierDocumentImage(preorderSupplierBackImageUrl)
        : (existing.supplierDocument?.backImageUrl ?? null);
    if (
      nextSupplyType === "CHINA_PREORDER" &&
      supplierImagesProvided &&
      Boolean(nextSupplierFrontImage) !== Boolean(nextSupplierBackImage)
    ) {
      return res.status(400).json({
        message:
          "Нийлүүлэгчийн мэдээллийн урд болон ард талын зургийг хоёуланг оруулна уу",
      });
    }

    const nextTaxType =
      taxType !== undefined ? normalizeTaxType(taxType) : existing.taxType;
    const nextClassificationCode =
      classificationCode !== undefined
        ? normalizeClassificationCode(classificationCode)
        : existing.classificationCode;
    const nextTaxProductCode = normalizeTaxProductCode(
      nextTaxType,
      taxProductCode !== undefined ? taxProductCode : existing.taxProductCode,
    );
    const taxValidationError = getEbarimtTaxValidationError(
      nextTaxType,
      nextClassificationCode,
      nextTaxProductCode,
    );
    if (taxValidationError) {
      return res.status(400).json({ message: taxValidationError });
    }

    const data: Record<string, unknown> = {};
    let stockNumForInventory: number | undefined;
    if (name !== undefined) data.name = String(name).trim();
    if (description !== undefined)
      data.description = description ? String(description).trim() : null;
    if (restaurantProductType !== undefined) {
      if (!isRestaurantProductType(restaurantProductType))
        return res
          .status(400)
          .json({
            message: "Бүтээгдэхүүний бүртгэлийн төрлийг зөв сонгоно уу",
          });
      data.restaurantProductType = restaurantProductType;
    }
    if (specifications !== undefined) {
      const normalizedSpecifications =
        normalizeProductSpecifications(specifications);
      if (normalizedSpecifications === undefined) {
        return res.status(400).json({
          message:
            "Үзүүлэлт хамгийн ихдээ 40 мөр, нэр 80, утга 500 тэмдэгт байна",
        });
      }
      data.specifications = normalizedSpecifications;
    }
    if (sku !== undefined) data.sku = sku ? String(sku).trim() : null;
    if (barcode !== undefined)
      data.barcode = barcode ? String(barcode).trim() : null;
    if (unit !== undefined || nextSupplyType === "CHINA_PREORDER") {
      data.unit = nextUnit;
    }
    const shouldRefreshPreorderPrice =
      nextSupplyType === "CHINA_PREORDER" &&
      (price !== undefined ||
        preorderPriceCurrency !== undefined ||
        preorderPriceAmount !== undefined ||
        supplyType !== undefined);
    if (tierPrice !== null) {
      data.price = tierPrice;
      if (nextSupplyType === "CHINA_PREORDER") {
        Object.assign(data, {
          preorderPriceCurrency: null,
          preorderPriceAmount: null,
          preorderExchangeRate: null,
          preorderMarkupPercent: null,
          preorderRateSource: null,
          preorderRateFetchedAt: null,
        });
      }
    } else if (shouldRefreshPreorderPrice) {
      try {
        const conversion = await resolvePreorderPrice(
          preorderPriceAmount ??
            existing.preorderPriceAmount ??
            price ??
            existing.price,
          preorderPriceCurrency ?? existing.preorderPriceCurrency ?? "MNT",
        );
        data.price = conversion.priceMnt;
        Object.assign(data, toPreorderPriceMetadata(conversion));
      } catch (error) {
        if (error instanceof InvalidPreorderPriceError) {
          return res.status(400).json({
            message: "Захиалгын барааны валют эсвэл үнэ буруу байна",
          });
        }
        console.error("[preorder price conversion]", error);
        return res
          .status(502)
          .json({ message: "ХААН Банкны ханшаар үнэ тооцож чадсангүй" });
      }
    } else if (price !== undefined) {
      const p = parseFloat(String(price));
      if (isNaN(p) || p < 0)
        return res.status(400).json({ message: "Үнэ буруу байна" });
      data.price = p;
    }
    for (const [field, value] of [
      ["wholesalePrice", wholesalePrice],
      ["orderPrice", orderPrice],
    ] as const) {
      if (value === undefined) continue;
      if (value === null || value === "") {
        data[field] = null;
        continue;
      }
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return res.status(400).json({ message: "Нэмэлт үнэ буруу байна" });
      }
      data[field] = parsed;
    }
    if (costPrice !== undefined) data.costPrice = nextCostPrice;
    if (priceTier !== undefined || supplyType !== undefined) data.priceTier = nextPriceTier;
    if (taxType !== undefined) data.taxType = nextTaxType;
    if (cityTaxRate !== undefined) {
      const normalizedCityTaxRate = normalizePercent(cityTaxRate, 0);
      if (normalizedCityTaxRate === undefined) {
        return res
          .status(400)
          .json({ message: "Хотын татвар 0-2% хооронд байх ёстой" });
      }
      data.cityTaxRate = normalizedCityTaxRate;
    }
    if (classificationCode !== undefined)
      data.classificationCode = nextClassificationCode;
    if (taxType !== undefined || taxProductCode !== undefined)
      data.taxProductCode = nextTaxProductCode;
    const nextRestaurantMenuEnabled =
      isRestaurantMenuItem !== undefined
        ? isTruthyQueryValue(isRestaurantMenuItem)
        : existing.isRestaurantMenuItem;
    if (isRestaurantMenuItem !== undefined) {
      data.isRestaurantMenuItem = nextRestaurantMenuEnabled;
    }
    if (isTakeawayAvailable !== undefined) {
      data.isTakeawayAvailable = isTruthyQueryValue(isTakeawayAvailable);
    }
    const nextTakeawayAvailable =
      isTakeawayAvailable !== undefined
        ? isTruthyQueryValue(isTakeawayAvailable)
        : existing.isTakeawayAvailable;
    if (
      takeawayPackagingFee !== undefined ||
      !nextRestaurantMenuEnabled ||
      !nextTakeawayAvailable
    ) {
      const normalizedTakeawayPackagingFee = normalizeTakeawayPackagingFee(
        nextRestaurantMenuEnabled && nextTakeawayAvailable
          ? takeawayPackagingFee
          : 0,
        Number(existing.takeawayPackagingFee || 0),
      );
      if (normalizedTakeawayPackagingFee === undefined) {
        return res.status(400).json({
          message: "Савны үнэ 0-10,000,000₮ бүхэл тоо байна",
        });
      }
      data.takeawayPackagingFee = normalizedTakeawayPackagingFee;
    }
    const nextIsSoldByPiece =
      nextRestaurantMenuEnabled &&
      (isSoldByPiece !== undefined
        ? isTruthyQueryValue(isSoldByPiece)
        : existing.isSoldByPiece);
    if (
      isSoldByPiece !== undefined ||
      pieceSmallPackSize !== undefined ||
      pieceSmallPackFee !== undefined ||
      pieceLargePackSize !== undefined ||
      pieceLargePackFee !== undefined ||
      !nextRestaurantMenuEnabled ||
      !nextTakeawayAvailable
    ) {
      const normalizedPieceSmallPackSize = normalizePiecePackSize(
        nextIsSoldByPiece ? pieceSmallPackSize : undefined,
        existing.pieceSmallPackSize,
      );
      const normalizedPieceLargePackSize = normalizePiecePackSize(
        nextIsSoldByPiece ? pieceLargePackSize : undefined,
        existing.pieceLargePackSize,
      );
      const normalizedPieceSmallPackFee = normalizeTakeawayPackagingFee(
        nextIsSoldByPiece ? pieceSmallPackFee : undefined,
        Number(existing.pieceSmallPackFee || 0),
      );
      const normalizedPieceLargePackFee = normalizeTakeawayPackagingFee(
        nextIsSoldByPiece ? pieceLargePackFee : undefined,
        Number(existing.pieceLargePackFee || 0),
      );
      if (
        normalizedPieceSmallPackSize === undefined ||
        normalizedPieceLargePackSize === undefined ||
        normalizedPieceSmallPackFee === undefined ||
        normalizedPieceLargePackFee === undefined ||
        normalizedPieceSmallPackSize >= normalizedPieceLargePackSize
      ) {
        return res.status(400).json({
          message:
            "Ширхэгийн савны багтаамж, үнэ буруу байна. Жижиг савны багтаамж том саваас бага байна.",
        });
      }
      data.isSoldByPiece = nextIsSoldByPiece;
      data.pieceSmallPackSize = normalizedPieceSmallPackSize;
      data.pieceSmallPackFee = normalizedPieceSmallPackFee;
      data.pieceLargePackSize = normalizedPieceLargePackSize;
      data.pieceLargePackFee = normalizedPieceLargePackFee;
    }
    if (
      menuCategory !== undefined ||
      kitchenStation !== undefined ||
      preparationMinutes !== undefined ||
      isRestaurantMenuItem !== undefined
    ) {
      const nextMenuCategory = nextRestaurantMenuEnabled
        ? normalizeRestaurantMenuCategory(
            menuCategory !== undefined ? menuCategory : existing.menuCategory,
          )
        : null;
      const nextKitchenStation = nextRestaurantMenuEnabled
        ? normalizeKitchenStation(
            kitchenStation !== undefined
              ? kitchenStation
              : existing.kitchenStation,
          )
        : null;
      const nextPreparationMinutes = normalizePreparationMinutes(
        preparationMinutes !== undefined
          ? preparationMinutes
          : existing.preparationMinutes,
      );
      if (nextPreparationMinutes === undefined) {
        return res.status(400).json({
          message: "Бэлтгэх хугацаа 0-1440 минутын хооронд байх ёстой",
        });
      }
      if (
        nextRestaurantMenuEnabled &&
        (!nextMenuCategory || !nextKitchenStation)
      ) {
        return res.status(400).json({
          message: "Хоолны ангилал болон гал тогооны хэсэг шаардлагатай",
        });
      }
      data.menuCategory = nextMenuCategory;
      data.kitchenStation = nextKitchenStation;
      data.preparationMinutes = nextRestaurantMenuEnabled
        ? nextPreparationMinutes
        : null;
    }
    if (stock !== undefined) {
      const displayStock = Number(stock);
      const s = toPosStoredStockQuantity(displayStock, nextUnit);
      if (
        !Number.isFinite(displayStock) ||
        displayStock < 0 ||
        (nextUnit === "pcs" && !Number.isInteger(displayStock)) ||
        (nextUnit === "kg" &&
          Math.abs(displayStock * 1_000 - Math.round(displayStock * 1_000)) >
            0.000001) ||
        s > 2_147_483_647
      )
        return res
          .status(400)
          .json({ message: "Нөөц 0-2,147,483,647 хооронд байх ёстой" });
      data.stock = s;
      stockNumForInventory = s;
    } else if (
      (unit !== undefined || nextSupplyType === "CHINA_PREORDER") &&
      nextUnit !== normalizePosMeasureUnit(existing.unit)
    ) {
      const displayStock = fromPosStoredStockQuantity(
        existing.stock,
        existing.unit,
      );
      if (nextUnit === "pcs" && !Number.isInteger(displayStock)) {
        return res.status(400).json({
          message:
            "Жингийн үлдэгдлийг ширхэгийн нэгж рүү шилжүүлэхийн өмнө бүхэл тоо болгоно уу",
        });
      }
      const convertedStock = toPosStoredStockQuantity(displayStock, nextUnit);
      if (convertedStock > 2_147_483_647) {
        return res
          .status(400)
          .json({ message: "Нөөц зөвшөөрөгдөх хэмжээнээс их байна" });
      }
      data.stock = convertedStock;
      stockNumForInventory = convertedStock;
    }
    if (lowStockThreshold !== undefined) {
      const normalizedLowStockThreshold = normalizeLowStockThreshold(
        lowStockThreshold,
        nextUnit,
      );
      if (normalizedLowStockThreshold === undefined) {
        return res.status(400).json({
          message:
            nextUnit === "kg"
              ? "Барааны доод үлдэгдэл 0.001 кг нарийвчлалтай зөв байх ёстой"
              : "Барааны доод үлдэгдэл бүхэл ширхэгээр зөв байх ёстой",
        });
      }
      data.lowStockThreshold = normalizedLowStockThreshold;
    }
    if (supplyType !== undefined) {
      if (
        nextSupplyType === "CHINA_PREORDER" &&
        (!existing.organizationId ||
          !(await isOrgFeatureEnabled(
            existing.organizationId,
            PREORDER_PRODUCTS_FEATURE_KEY,
          )))
      ) {
        return res
          .status(403)
          .json({ message: "Захиалгын бараа бүртгэх эрх нээгдээгүй байна" });
      }
      data.supplyType = nextSupplyType;
      if (nextSupplyType !== "CHINA_PREORDER") {
        data.preorderLeadTimeDays = null;
        data.preorderCapacity = null;
        data.preorderNote = null;
        data.preorderPriceCurrency = null;
        data.preorderPriceAmount = null;
        data.preorderExchangeRate = null;
        data.preorderMarkupPercent = null;
        data.preorderRateSource = null;
        data.preorderRateFetchedAt = null;
      }
    }
    if (preorderLeadTimeDays !== undefined) {
      const leadTimeDays = normalizePreorderLeadTimeDays(preorderLeadTimeDays);
      if (leadTimeDays === undefined) {
        return res
          .status(400)
          .json({ message: "Ирэх хоног 0-365 хооронд байх ёстой" });
      }
      data.preorderLeadTimeDays = leadTimeDays;
    }
    if (preorderCapacity !== undefined) {
      const capacity = normalizePreorderCapacity(preorderCapacity);
      if (capacity === undefined) {
        return res.status(400).json({
          message: "Дүүрэх хүний тоо 1-1,000,000 хооронд бүхэл тоо байх ёстой",
        });
      }
      data.preorderCapacity =
        nextSupplyType === "CHINA_PREORDER" ? capacity : null;
    }
    if (preorderNote !== undefined)
      data.preorderNote = preorderNote ? String(preorderNote).trim() : null;
    if (marketplacePriority !== undefined) {
      const normalizedMarketplacePriority =
        normalizeMarketplacePriority(marketplacePriority);
      if (normalizedMarketplacePriority === undefined) {
        return res.status(400).json({
          message:
            "Marketplace дараалал 0-1,000,000 хооронд бүхэл тоо байх ёстой",
        });
      }
      data.marketplacePriority = normalizedMarketplacePriority;
    }
    if (businessCategoryId !== undefined)
      data.businessCategoryId = businessCategoryId || null;
    if (isActive !== undefined) data.isActive = Boolean(isActive);

    const actorId = (req as any).user?.userId ?? null;
    const reviewData = await getReviewStatusForVendorMutation();
    Object.assign(data, {
      ...reviewData,
      submittedById: actorId,
    });
    const product = await prisma.$transaction(async (tx) => {
      await assertProductInventoryMutation(tx, existing);
      if (Array.isArray(images)) {
        const imageUrls = images.slice(0, 5);
        await tx.productImage.deleteMany({ where: { productId: id } });
        data.images = { create: toOrderedProductImages(imageUrls) };
      }

      if (nextSupplyType !== "CHINA_PREORDER") {
        await tx.productSupplierDocument.deleteMany({
          where: { productId: id },
        });
      } else if (supplierImagesProvided) {
        if (nextSupplierFrontImage && nextSupplierBackImage) {
          await tx.productSupplierDocument.upsert({
            where: { productId: id },
            create: {
              productId: id,
              frontImageUrl: nextSupplierFrontImage,
              backImageUrl: nextSupplierBackImage,
            },
            update: {
              frontImageUrl: nextSupplierFrontImage,
              backImageUrl: nextSupplierBackImage,
            },
          });
        } else {
          await tx.productSupplierDocument.deleteMany({
            where: { productId: id },
          });
        }
      }

      const updated = await tx.product.update({
        where: { id },
        data,
        include: {
          images: {
            select: { id: true, url: true },
            orderBy: productImageOrderBy(),
          },
          supplierDocument: {
            select: { frontImageUrl: true, backImageUrl: true },
          },
          businessCategory: { select: { id: true, name: true, slug: true } },
        },
      });

      await upsertVendorProductInventory(tx, {
        organizationId: existing.organizationId,
        productId: id,
        stock: stockNumForInventory,
        stockProvided: stockNumForInventory !== undefined,
        expiryDate: parsedExpiryDate,
        expiryDateProvided: expiryDate !== undefined,
        createdById: actorId,
      });

      const currentExpiryDate = await findProductExpiryDate(tx, id);
      const { supplierDocument, ...updatedProduct } = updated;
      return {
        ...updatedProduct,
        stock: fromPosStoredStockQuantity(updated.stock, updated.unit),
        lowStockThreshold: Number(updated.lowStockThreshold),
        preorderSupplierFrontImageUrl: supplierDocument?.frontImageUrl ?? null,
        preorderSupplierBackImageUrl: supplierDocument?.backImageUrl ?? null,
        expiryDate: currentExpiryDate?.toISOString() ?? null,
      };
    });

    return res.json(product);
  } catch (error) {
    console.error("update product error", error);
    const failure = productMutationErrorResponse(error);
    return res.status(failure.status).json({ message: failure.message });
  }
});

/* Atomic count corrections; metadata/actor are written with the same inventory transaction. */
router.patch("/products/:id/stock-check", requireAuth, async (req, res) => {
  try {
    const input = parseStockCheckInput(req.body);
    const actor = (
      req as typeof req & {
        user: { userId: string; role: string; organizationId?: string | null };
      }
    ).user;
    if (actor.organizationId !== input.organizationId)
      return res
        .status(403)
        .json({ message: "Идэвхтэй байгууллага таарахгүй байна" });
    const { permissions } = await resolvePermissionsForOrg(
      actor.userId,
      actor.role,
      input.organizationId,
    );
    if (
      !permissions.has(Permission.MANAGE_STOCK) &&
      !permissions.has(Permission.MANAGE_PRODUCTS)
    )
      return res.status(403).json({ message: "Бараа засах эрхгүй байна" });
    const result = await prisma.$transaction(
      (tx) =>
        saveBusinessStockCheck(
          tx,
          String(req.params.id),
          actor.userId,
          permissions,
          input,
        ),
      { timeout: 15000 },
    );
    if (result.changed) productListCache.clear();
    res.setHeader("Cache-Control", "no-store");
    return res.json(result);
  } catch (error) {
    if (error instanceof StockCheckError)
      return res.status(error.status).json({ message: error.message });
    console.error("stock check correction failed", error);
    const failure = productMutationErrorResponse(error);
    return res.status(failure.status).json({ message: failure.message });
  }
});

/* ─── PATCH /products/:id/images ────────────────────────────────────── */
router.patch("/products/:id/images", requireAuth, async (req, res) => {
  try {
    const id = req.params.id as string;
    const { images } = req.body;

    if (!Array.isArray(images)) {
      return res
        .status(400)
        .json({ message: "images талбар шаардлагатай (string[])" });
    }

    const existing = await prisma.product.findUnique({
      where: { id, deletedAt: null },
    });
    if (!existing) return res.status(404).json({ message: "Бараа олдсонгүй" });

    const perm = await assertProductMutationPermission(req, res, existing);
    if (!perm) return;

    const imageUrls = normalizeProductImageUrls(images);
    if (!imageUrls) {
      return res.status(400).json({
        message:
          "Зураг буруу байна. 5 хүртэлх upload хийгдсэн зураг ашиглана уу.",
      });
    }
    const product = await prisma.$transaction(async (tx) => {
      await assertProductInventoryMutation(tx, existing);
      await tx.productImage.deleteMany({ where: { productId: id } });
      return tx.product.update({
        where: { id },
        data: {
          images: { create: toOrderedProductImages(imageUrls) },
        },
        include: {
          images: {
            select: { id: true, url: true },
            orderBy: productImageOrderBy(),
          },
        },
      });
    });

    return res.json(product);
  } catch (error) {
    console.error("update product images error", error);
    const failure = productMutationErrorResponse(error);
    return res.status(failure.status).json({ message: failure.message });
  }
});

/* ─── POST /products/upload-image ────────────────────────────────────── */
router.post(
  "/products/upload-image",
  requireAuth,
  imageUpload.single("image"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: "Зураг файл шаардлагатай" });
      }

      // Keep product entry usable in local/self-hosted environments without
      // object storage. Optimize first so the database fallback stays small.
      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
        const optimized = await optimizeProductImageBuffer(req.file.buffer);
        const dataUrl = `data:image/webp;base64,${optimized.toString("base64")}`;
        console.warn("upload-image: using optimized database image fallback");
        return res.json({
          url: dataUrl,
          storage: "database",
          optimized: true,
        });
      }

      const optimizedUrl = await uploadBufferToSupabase(req.file.buffer);
      if (!optimizedUrl) {
        return res.status(500).json({
          message: "Зураг боловсруулах эсвэл upload хийхэд алдаа гарлаа",
        });
      }

      console.log("upload-image: optimized WebP success", optimizedUrl);
      return res.json({ url: optimizedUrl, optimized: true });
    } catch (error) {
      console.error("upload image error", error);
      return res.status(500).json({
        message: "Зураг upload хийхэд алдаа гарлаа",
        error: String(error),
      });
    }
  },
);

/* ─── DELETE /products/:id ──────────────────────────────────────────── */
router.delete("/products/:id", requireAuth, async (req, res) => {
  try {
    const id = req.params.id as string;
    const existing = await prisma.product.findUnique({
      where: { id, deletedAt: null },
    });
    if (!existing) return res.status(404).json({ message: "Бараа олдсонгүй" });

    const perm = await assertProductMutationPermission(req, res, existing);
    if (!perm) return;

    await prisma.$transaction(async (tx) => {
      await assertProductInventoryMutation(tx, existing);
      await tx.product.update({
        where: { id },
        data: { deletedAt: new Date(), isActive: false, sku: null },
      });
    });

    return res.json({ message: "Бараа устгагдлаа" });
  } catch (error) {
    const failure = productMutationErrorResponse(error);
    return res.status(failure.status).json({ message: failure.message });
  }
});

export default router;
