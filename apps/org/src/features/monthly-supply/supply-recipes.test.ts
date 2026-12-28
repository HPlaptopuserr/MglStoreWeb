import assert from "node:assert/strict";
import test from "node:test";
import type {
  ProductRecipe,
  RecipeSaleSource,
  SupplyPosBinding,
} from "@mgl/types";
import { lockedRecipeMaterialIds, recipeBindingRows } from "./supply-recipes";

const recipe: ProductRecipe = {
  kind: "FOOD",
  yieldQuantity: 1,
  servingLabel: "порц",
  laborCost: 0,
  overheadCost: 0,
  instructions: "",
  ingredients: [
    {
      name: "Мах",
      unit: "g",
      quantity: 150,
      packageUnit: "kg",
      packageQuantity: 1,
      packagePrice: null,
    },
  ],
};
const product = {
  id: "dish",
  name: "Цуйван",
  isActive: true,
  kitchenStation: "HOT_KITCHEN",
  menuCategory: "HOT",
  recipe,
};
const binding: SupplyPosBinding = {
  productId: product.id,
  ingredientIndex: 0,
  ingredientName: "Мах",
  materialId: "meat",
  unit: "kg",
};
const sale: RecipeSaleSource = {
  productId: product.id,
  productName: product.name,
  recipeVersion: 1,
  servings: 1,
  recipe,
  bindings: [binding],
};

test("only the current menu contributes editable recipes, even after an earlier sale", () => {
  const paused = { ...product, isActive: false };
  assert.equal(recipeBindingRows([product], [sale]).current.length, 1);
  assert.deepEqual(recipeBindingRows([paused], [sale]), {
    current: [],
    pending: [],
  });
  assert.deepEqual(recipeBindingRows([], [sale]), { current: [], pending: [] });
  assert.ok(lockedRecipeMaterialIds([paused], [], [binding]).has("meat"));
  assert.ok(lockedRecipeMaterialIds([], [sale], []).has("meat"));
  assert.equal(lockedRecipeMaterialIds([], [], [binding]).size, 0);
});

test("an unlinked sale remains actionable after removal without duplicating a current row", () => {
  const pending = { ...sale, bindings: null };
  assert.equal(recipeBindingRows([product], [pending]).pending.length, 0);
  const rows = recipeBindingRows([], [pending, pending]);
  assert.equal(rows.current.length, 0);
  assert.equal(rows.pending.length, 1);
  assert.equal(rows.pending[0].productId, product.id);
  assert.ok(lockedRecipeMaterialIds([], [pending], [binding]).has("meat"));
});
