import assert from "node:assert/strict";
import test from "node:test";
import type { ProductRecipe } from "@mgl/types";
import {
  compareSupplyNames,
  inferMaterialCategories,
  matchesSupplyFilter,
  menuSalesForReport,
  productCategory,
} from "./supply-categories";
import { newMaterial } from "./supply-draft";

test("inventory names use Mongolian order and numeric suffixes", () => {
  const materials = ["Үзэм", "Овьёос", "Өндөг", "Ус", "А 12", "а 2"].map(
    (name) => ({ name }),
  );
  assert.deepEqual(
    materials.sort(compareSupplyNames).map(({ name }) => name),
    ["а 2", "А 12", "Овьёос", "Өндөг", "Ус", "Үзэм"],
  );
});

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
  const sold = {
    productId: "coffee",
    productName: "Latte",
    recipe,
    recipeVersion: 1,
    servings: 2,
    bindings: null,
  };
  const report = menuSalesForReport(
    [sold, { ...sold, recipeVersion: 2 }, { ...sold, productId: "retired" }],
    [{ ...products[0], isActive: false }],
  );
  assert.equal(report.length, 1);
  assert.equal(report[0].servings, 4);
  assert.equal(report[0].category, "COFFEE_SHOP");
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
