import type {
  ProductRecipe,
  RecipeSaleSource,
  SupplyMaterialCategory,
  SupplyPosBinding,
  SupplyUnit,
} from "@mgl/types";
import type { SupplyProductChoice } from "./PosRecipeBindings";
import type { MaterialDraft } from "./supply-draft";

export type SupplyFilter = "ALL" | "KITCHEN" | "COFFEE_SHOP" | "UNASSIGNED";
export const unitLabels: Record<SupplyUnit, string> = {
  kg: "кг",
  l: "л",
  pcs: "ширхэг",
};
export const supplyCategoryLabels: Record<SupplyMaterialCategory, string> = {
  KITCHEN: "Гал тогоо",
  COFFEE_SHOP: "Кофе шоп",
  SHARED: "Хоёуланд",
};

export function productCategory(product: {
  kitchenStation?: string | null;
  menuCategory?: string | null;
  recipe?: Pick<ProductRecipe, "kind"> | null;
}): "KITCHEN" | "COFFEE_SHOP" {
  if (product.kitchenStation === "BAR") return "COFFEE_SHOP";
  if (
    product.kitchenStation === "HOT_KITCHEN" ||
    product.kitchenStation === "COLD_KITCHEN"
  )
    return "KITCHEN";
  return [
    "COFFEE",
    "TEA",
    "COLD_DRINK",
    "HOT_DRINK",
    "BUBBLE_TEA",
    "DRINK",
  ].includes(product.menuCategory ?? "") ||
    product.recipe?.kind === "COFFEE" ||
    product.recipe?.kind === "BUBBLE_TEA"
    ? "COFFEE_SHOP"
    : "KITCHEN";
}

export function matchesSupplyFilter(
  category: SupplyMaterialCategory | undefined,
  filter: SupplyFilter,
) {
  if (filter === "ALL") return true;
  if (filter === "UNASSIGNED") return !category;
  return category === filter || category === "SHARED";
}

/** A material can be shared by both stations while retaining a single balance. */
export function inferMaterialCategories(
  materials: MaterialDraft[],
  products: SupplyProductChoice[],
  sources: RecipeSaleSource[],
  bindings: SupplyPosBinding[],
) {
  const categories = new Map<string, SupplyMaterialCategory>();
  const byProduct = new Map(products.map((p) => [p.id, productCategory(p)]));
  const add = (materialId: string | undefined, productId: string) => {
    const category = byProduct.get(productId);
    if (!category || !materialId) return;
    const existing = categories.get(materialId);
    categories.set(
      materialId,
      existing && existing !== category ? "SHARED" : category,
    );
  };
  for (const product of products) {
    for (const ingredient of product.recipe?.ingredients ?? [])
      add(ingredient.materialId, product.id);
  }
  for (const source of sources) {
    if (!byProduct.has(source.productId))
      byProduct.set(source.productId, productCategory(source));
    for (const binding of source.bindings ?? source.recipe.ingredients)
      add(binding.materialId, source.productId);
  }
  for (const binding of bindings) add(binding.materialId, binding.productId);
  for (const material of materials) {
    for (const usage of material.usages) {
      if (usage.productId) add(material.id, usage.productId);
    }
  }
  return categories;
}
