import type {
  ProductRecipe,
  RecipeSaleSource,
  SupplyMaterialCategory,
  SupplyPosBinding,
  SupplyUnit,
} from "@mgl/types";
import type { SupplyProductChoice } from "./supply-recipes";
import type { MaterialDraft } from "./supply-draft";

export type SupplyFilter = "ALL" | "KITCHEN" | "COFFEE_SHOP" | "UNASSIGNED";
const nameOrder = new Intl.Collator("mn-MN", {
  sensitivity: "base",
  numeric: true,
});

export function compareSupplyNames(a: { name: string }, b: { name: string }) {
  return nameOrder.compare(a.name.trim(), b.name.trim());
}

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

export type MenuSale = {
  product: SupplyProductChoice;
  servings: number;
  category: ReturnType<typeof productCategory>;
};

export function menuSalesForReport(
  sources: readonly RecipeSaleSource[],
  products: readonly SupplyProductChoice[],
): MenuSale[] {
  const byId = new Map(products.map((product) => [product.id, product]));
  const sold = new Map<string, MenuSale>();
  for (const source of sources) {
    // Archived dishes are absent from the product list. Their snapshots still count toward stock.
    const product = byId.get(source.productId);
    if (!product) continue;
    const previous = sold.get(source.productId);
    sold.set(source.productId, {
      product,
      servings: (previous?.servings ?? 0) + source.servings,
      category: productCategory(product),
    });
  }
  return [...sold.values()];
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
