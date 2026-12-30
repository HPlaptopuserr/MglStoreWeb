import {
  recipeBindingKey,
  type ProductRecipe,
  type RecipeSaleSource,
  type SupplyPosBinding,
} from "@mgl/types";

export type SupplyProductChoice = {
  id: string;
  name: string;
  isActive: boolean;
  archived?: boolean;
  price?: number;
  kitchenStation: string | null;
  menuCategory: string | null;
  recipe?: ProductRecipe | null;
  recipeVersion?: number;
};

export type RecipeBindingRow = {
  key: string;
  productId: string;
  productName: string;
  ingredientIndex: number;
  ingredient: ProductRecipe["ingredients"][number];
  yieldQuantity: number;
};

function recipeRows(
  productId: string,
  productName: string,
  recipe: ProductRecipe,
) {
  return recipe.ingredients.map((ingredient, ingredientIndex) => ({
    key: recipeBindingKey(
      productId,
      ingredientIndex,
      ingredient.name,
      ingredient.unit,
    ),
    productId,
    productName,
    ingredientIndex,
    ingredient,
    yieldQuantity: recipe.yieldQuantity,
  }));
}

export function recipeBindingRows(
  products: SupplyProductChoice[],
  sources: RecipeSaleSource[],
) {
  const current = new Map<string, RecipeBindingRow>();
  const pending = new Map<string, RecipeBindingRow>();
  for (const product of products) {
    if (!product.isActive || !product.recipe) continue;
    for (const row of recipeRows(product.id, product.name, product.recipe)) {
      current.set(row.key, row);
    }
  }
  // A completed sale can still need a manual link after its dish leaves the menu.
  for (const source of sources) {
    if (source.bindings !== null) continue;
    for (const row of recipeRows(
      source.productId,
      source.productName,
      source.recipe,
    )) {
      if (row.ingredient.materialId) continue;
      const live = current.get(row.key);
      if (!live || live.ingredient.materialId) pending.set(row.key, row);
    }
  }
  return { current: [...current.values()], pending: [...pending.values()] };
}

export function lockedRecipeMaterialIds(
  products: SupplyProductChoice[],
  sources: RecipeSaleSource[],
  bindings: SupplyPosBinding[],
) {
  const locked = new Set<string>();
  const productIds = new Set(products.map((product) => product.id));
  const pendingKeys = new Set<string>();
  for (const product of products) {
    for (const ingredient of product.recipe?.ingredients ?? []) {
      if (ingredient.materialId) locked.add(ingredient.materialId);
    }
  }
  for (const source of sources) {
    if (source.bindings) {
      for (const binding of source.bindings) locked.add(binding.materialId);
      continue;
    }
    for (const row of recipeRows(
      source.productId,
      source.productName,
      source.recipe,
    )) {
      if (row.ingredient.materialId) locked.add(row.ingredient.materialId);
      else pendingKeys.add(row.key);
    }
  }
  for (const binding of bindings) {
    if (
      productIds.has(binding.productId) ||
      pendingKeys.has(
        recipeBindingKey(
          binding.productId,
          binding.ingredientIndex,
          binding.ingredientName,
          binding.unit,
        ),
      )
    )
      locked.add(binding.materialId);
  }
  return locked;
}
