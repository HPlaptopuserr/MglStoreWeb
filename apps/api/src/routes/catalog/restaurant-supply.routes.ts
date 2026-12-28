import {
  resetNegativeSupplyStock,
  SupplyAdjustmentConflict,
} from "../../services/supply-stock-adjustment.service";
import { bindPendingRecipeSnapshots } from "../../services/pos-recipe-snapshot.service";
import { readSupplyPosSources } from "../../services/supply-pos-consumption.service";
import {
  ensureSupplyMonth,
  supplyMonthJson,
  SupplyCarryConflict,
} from "../../services/supply-month-carry.service";
import { Router, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import {
  Permission,
  parseProductRecipe,
  analyzePosRecipeConsumption,
  type RecipeSaleSource,
  isSupplyMonth,
  parseSupplyMonth,
  summarizeSupplyMonth,
  type SupplyMonth,
  type SupplyMonthResponse,
} from "@mgl/types";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import { requireOrgPermission } from "../../services/permission.service";

const router: ExpressRouter = Router();
const access = requireOrgPermission(
  { from: "query" },
  Permission.MANAGE_PRODUCTS,
);
class SupplyConflict extends Error {}
const responseData = (
  month: string,
  data: SupplyMonth,
  version: number,
  updatedAt: Date | null,
  posSources: RecipeSaleSource[] = [],
  uncapturedSaleLines = 0,
): SupplyMonthResponse => {
  const analysis = analyzePosRecipeConsumption(
    data.materials,
    data.posBindings ?? [],
    posSources,
  );
  const summary = summarizeSupplyMonth(data, analysis.consumptions);
  return {
    month,
    posSources,
    uncapturedSaleLines,
    data,
    version,
    updatedAt: updatedAt?.toISOString() ?? null,
    summary,
    totalPurchaseCost:
      summary.reduce(
        (sum, item) => sum + Math.round(item.purchaseCost * 100),
        0,
      ) / 100,
  };
};

router.get(
  "/restaurant/supply-month",
  requireAuth,
  access,
  async (req, res) => {
    try {
      const organizationId = String(req.query.organizationId);
      const month = req.query.month;
      if (!isSupplyMonth(month))
        return res
          .status(400)
          .json({ message: "Сараа YYYY-MM хэлбэрээр сонгоно уу" });
      const stored = await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
          return ensureSupplyMonth(tx, organizationId, month);
        },
        { timeout: 30_000 },
      );
      const [products, pos] = await Promise.all([
        prisma.product.findMany({
          where: {
            organizationId,
            restaurantProductType: "PREPARED",
            managedByWarehouseId: null,
            deletedAt: null,
          },
          select: {
            id: true,
            name: true,
            isActive: true,
            price: true,
            kitchenStation: true,
            menuCategory: true,
            recipe: { select: { data: true, version: true } },
          },
          orderBy: { name: "asc" },
          take: 1000,
        }),
        readSupplyPosSources(prisma, organizationId, month),
      ]);
      const parsed = parseSupplyMonth(month, stored?.data ?? { materials: [] });
      if (!parsed.ok) throw new Error("Stored monthly supply data is invalid");
      res.setHeader("Cache-Control", "no-store");
      return res.json({
        ...responseData(
          month,
          parsed.value,
          stored?.version ?? 0,
          stored?.updatedAt ?? null,
          pos.posSources,
          pos.uncapturedSaleLines,
        ),
        products: products.map((product) => {
          const recipe = product.recipe
            ? parseProductRecipe(product.recipe.data)
            : null;
          return {
            id: product.id,
            name: product.name,
            isActive: product.isActive,
            price: Number(product.price),
            kitchenStation: product.kitchenStation,
            menuCategory: product.menuCategory,
            recipe: recipe?.ok ? recipe.value : null,
            recipeVersion: product.recipe?.version ?? 0,
          };
        }),
      });
    } catch (error) {
      if (error instanceof SupplyCarryConflict)
        return res.status(409).json({ message: error.message });
      console.error("Read restaurant supply month failed", error);
      return res
        .status(500)
        .json({ message: "Сарын хангамжийн мэдээлэл авч чадсангүй" });
    }
  },
);

router.put(
  "/restaurant/supply-month",
  requireAuth,
  access,
  async (req, res) => {
    try {
      const organizationId = String(req.query.organizationId);
      const month = req.query.month;
      if (!isSupplyMonth(month))
        return res.status(400).json({ message: "Сар буруу байна" });
      const input: unknown = req.body;
      if (!input || typeof input !== "object" || Array.isArray(input))
        return res
          .status(400)
          .json({ message: "Хангамжийн мэдээлэл буруу байна" });
      const body = input as Record<string, unknown>;
      if (
        typeof body.expectedVersion !== "number" ||
        !Number.isSafeInteger(body.expectedVersion) ||
        body.expectedVersion < 0
      )
        return res
          .status(400)
          .json({ message: "Мэдээллийн хувилбар буруу байна" });
      const parsed = parseSupplyMonth(month, body.data);
      if (!parsed.ok) return res.status(400).json({ message: parsed.message });
      // Carry state belongs to the server; clients cannot clear or invent it.
      let data: SupplyMonth = {
        ...parsed.value,
        pendingCarry: undefined,
        materials: parsed.value.materials.map(
          ({ adjustments: _adjustments, ...item }) => item,
        ),
      };
      const result = await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
          await ensureSupplyMonth(tx, organizationId, month);
          const current = await tx.restaurantSupplyMonth.findUnique({
            where: { organizationId_month: { organizationId, month } },
            select: { version: true, data: true },
          });
          if ((current?.version ?? 0) !== body.expectedVersion)
            throw new SupplyConflict(
              "Энэ сарын мэдээллийг өөр хэрэглэгч шинэчилсэн байна. Өөрчлөлтөө тэмдэглээд дахин ачаална уу.",
            );
          const existingPos = await readSupplyPosSources(
            tx,
            organizationId,
            month,
          );
          if (current) {
            const old = parseSupplyMonth(month, current.data);
            if (!old.ok)
              throw new SupplyConflict(
                "Өмнөх сарын мэдээлэл буруу байна. Дахин ачаална уу.",
              );
            const previousMaterials = new Map(
              old.value.materials.map((material) => [material.id, material]),
            );
            data.pendingCarry = old.value.pendingCarry;
            for (const material of data.materials) {
              const previous = previousMaterials.get(material.id);
              if (previous?.adjustments)
                material.adjustments = previous.adjustments;
              if (
                material.category === undefined &&
                previous?.category !== undefined
              )
                material.category = previous.category;
              if (
                old.value.pendingCarry &&
                (material.openingQuantity !==
                  (previous?.openingQuantity ?? 0) ||
                  (material.openingUnitPrice ?? null) !==
                    (previous?.openingUnitPrice ?? null))
              )
                throw new SupplyConflict(
                  "Өмнөх сарын тооцоо дуусахад эхний үлдэгдэл шилжинэ. Орлого, зарцуулалтаа бүртгэж болно.",
                );
              if (
                material.openingUnitPrice === undefined &&
                previous?.openingUnitPrice !== undefined
              )
                material.openingUnitPrice = previous.openingUnitPrice;
              if (
                previous &&
                (previous.name !== material.name ||
                  previous.unit !== material.unit)
              )
                throw new SupplyConflict(
                  "Хадгалсан материалын нэр, хэмжих нэгжийг өөрчлөх боломжгүй. Өөр материал бол шинэ мөрөөр нэмнэ үү.",
                );
            }
            const retainedIds = new Set(
              data.materials.map((material) => material.id),
            );
            const removedIds = new Set(
              old.value.materials
                .filter((material) => !retainedIds.has(material.id))
                .map((material) => material.id),
            );
            if (
              old.value.materials.some(
                (item) => removedIds.has(item.id) && item.adjustments?.length,
              )
            )
              throw new SupplyConflict(
                "Үлдэгдлийн тохируулгатай материалыг устгах боломжгүй.",
              );
            if (removedIds.size) {
              if (
                existingPos.posSources.some(
                  (source) =>
                    source.bindings === null &&
                    source.recipe.ingredients.some(
                      (ingredient) =>
                        ingredient.materialId &&
                        removedIds.has(ingredient.materialId),
                    ),
                )
              )
                throw new SupplyConflict(
                  "Борлуулалтад зарцуулагдсан материалыг устгах боломжгүй.",
                );
              const recipes = await tx.productRecipe.findMany({
                where: { product: { organizationId, deletedAt: null } },
                select: { data: true },
              });
              for (const stored of recipes) {
                const recipe = parseProductRecipe(stored.data);
                if (
                  recipe.ok &&
                  recipe.value.ingredients.some(
                    (ingredient) =>
                      ingredient.materialId &&
                      removedIds.has(ingredient.materialId),
                  )
                )
                  throw new SupplyConflict(
                    "Хоолны жорт холбосон материалыг устгах боломжгүй. Эхлээд бүтээгдэхүүний жорын холбоосоо өөрчилнө үү.",
                  );
              }
            }
            if (data.posBindings === undefined && old.value.posBindings) {
              const merged = parseSupplyMonth(month, {
                ...data,
                posBindings: old.value.posBindings,
              });
              if (!merged.ok) throw new SupplyConflict(merged.message);
              data = merged.value;
            }
          }
          const productIds = [
            ...new Set([
              ...data.materials.flatMap((item) =>
                item.usages.flatMap((usage) =>
                  usage.productId ? [usage.productId] : [],
                ),
              ),
              ...(data.posBindings ?? []).map((binding) => binding.productId),
            ]),
          ];
          if (productIds.length) {
            const owned = await tx.product.count({
              where: {
                id: { in: productIds },
                organizationId,
                restaurantProductType: "PREPARED",
                managedByWarehouseId: null,
              },
            });
            if (owned !== productIds.length)
              throw new SupplyConflict(
                "Зарим хоол энэ байгууллагын бүтээгдэхүүнд хамаарахгүй байна",
              );
          }
          const json = supplyMonthJson(data);
          const materialUnits = new Map(
            data.materials.map((material) => [material.id, material.unit]),
          );
          for (const source of existingPos.posSources) {
            for (const binding of source.bindings ?? []) {
              if (materialUnits.get(binding.materialId) !== binding.unit)
                throw new SupplyConflict(
                  "Борлуулалтад зарцуулагдсан материалыг устгах эсвэл нэгжийг солих боломжгүй",
                );
            }
          }
          await bindPendingRecipeSnapshots(tx, organizationId, month, data);
          const pos = await readSupplyPosSources(tx, organizationId, month);
          const stored = await tx.restaurantSupplyMonth.upsert({
            where: { organizationId_month: { organizationId, month } },
            create: { organizationId, month, data: json },
            update: { data: json, version: { increment: 1 } },
          });
          return { stored, pos };
        },
        { timeout: 30_000 },
      );
      const { stored, pos } = result;
      res.setHeader("Cache-Control", "no-store");
      return res.json(
        responseData(
          month,
          data,
          stored.version,
          stored.updatedAt,
          pos.posSources,
          pos.uncapturedSaleLines,
        ),
      );
    } catch (error) {
      if (
        error instanceof SupplyConflict ||
        error instanceof SupplyCarryConflict
      )
        return res.status(409).json({ message: error.message });
      console.error("Save restaurant supply month failed", error);
      return res.status(500).json({ message: "Сарын хангамж хадгалагдсангүй" });
    }
  },
);
router.post(
  "/restaurant/supply-month/reset-negative",
  requireAuth,
  access,
  async (req, res) => {
    const month = req.query.month;
    const body: unknown = req.body;
    if (
      !isSupplyMonth(month) ||
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    )
      return res
        .status(400)
        .json({ message: "Сар болон тохируулгын мэдээлэл буруу байна" });
    const input = body as Record<string, unknown>;
    if (
      typeof input.expectedVersion !== "number" ||
      !Number.isSafeInteger(input.expectedVersion) ||
      input.expectedVersion < 0 ||
      (input.materialId !== undefined &&
        (typeof input.materialId !== "string" || !input.materialId.trim()))
    )
      return res
        .status(400)
        .json({ message: "Мэдээллийн хувилбар эсвэл түүхий эд буруу байна" });
    try {
      const actor = Reflect.get(req, "user") as AuthPayload;
      const result = await prisma.$transaction(
        (tx) =>
          resetNegativeSupplyStock(tx, {
            organizationId: String(req.query.organizationId),
            month,
            expectedVersion: input.expectedVersion as number,
            actorId: actor.userId,
            ...(typeof input.materialId === "string"
              ? { materialId: input.materialId }
              : {}),
          }),
        { timeout: 30_000 },
      );
      res.setHeader("Cache-Control", "no-store");
      return res.json({
        ...responseData(
          month,
          result.data,
          result.stored?.version ?? 0,
          result.stored?.updatedAt ?? null,
          result.pos.posSources,
          result.pos.uncapturedSaleLines,
        ),
        resetCount: result.resetCount,
      });
    } catch (error) {
      if (
        error instanceof SupplyAdjustmentConflict ||
        error instanceof SupplyCarryConflict
      )
        return res.status(409).json({ message: error.message });
      console.error("Reset negative supply stock failed", error);
      return res
        .status(500)
        .json({ message: "Сөрөг үлдэгдлийг тэглэж чадсангүй" });
    }
  },
);
export default router;
