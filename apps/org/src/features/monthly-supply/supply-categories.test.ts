import assert from "node:assert/strict";
import test from "node:test";
import type { ProductRecipe } from "@mgl/types";
import {
  inferMaterialCategories,
  matchesSupplyFilter,
  productCategory,
} from "./supply-categories";
import { newMaterial } from "./supply-draft";

test("preparation station takes priority over legacy FOOD recipes and menu labels", () => {
  assert.equal(
    productCategory({ kitchenStation: "BAR", recipe: { kind: "FOOD" } }),
    "COFFEE_SHOP",
  );
  assert.equal(
    productCategory({ kitchenStation: "COLD_KITCHEN", menuCategory: "TEA" }),
    "KITCHEN",
  );
  assert.equal(productCategory({ menuCategory: "TEA" }), "COFFEE_SHOP");
  assert.equal(
    productCategory({ recipe: { kind: "BUBBLE_TEA" } }),
    "COFFEE_SHOP",
  );
});

test("a shared ingredient appears in both filters, including when a sale uses a historical binding", () => {
  const recipe: ProductRecipe = {
    kind: "FOOD",
    yieldQuantity: 1,
    servingLabel: "1",
    instructions: "",
    laborCost: 0,
    overheadCost: 0,
    ingredients: [
      {
        materialId: "milk",
        name: "Сүү",
        unit: "ml",
        quantity: 100,
        packageUnit: "l",
        packageQuantity: 1,
        packagePrice: null,
      },
    ],
  };
  const products = [
    {
      id: "coffee",
      name: "Latte",
      isActive: true,
      kitchenStation: "BAR",
      menuCategory: null,
      recipe,
    },
    {
      id: "food",
      name: "Зутан",
      isActive: true,
      kitchenStation: "HOT_KITCHEN",
      menuCategory: null,
    },
  ];
  const categories = inferMaterialCategories(
    [newMaterial()],
    products,
    [
      {
        productId: "food",
        productName: "Зутан",
        recipe,
        recipeVersion: 1,
        servings: 2,
        bindings: [
          {
            productId: "food",
            ingredientIndex: 0,
            ingredientName: "Сүү",
            materialId: "milk",
            unit: "l",
          },
        ],
      },
    ],
    [],
  );
  assert.equal(categories.get("milk"), "SHARED");
  assert.equal(matchesSupplyFilter(categories.get("milk"), "KITCHEN"), true);
  assert.equal(
    matchesSupplyFilter(categories.get("milk"), "COFFEE_SHOP"),
    true,
  );
  assert.equal(
    matchesSupplyFilter(categories.get("other"), "UNASSIGNED"),
    true,
  );
  assert.equal(
    matchesSupplyFilter(categories.get("other"), "COFFEE_SHOP"),
    false,
  );
});
