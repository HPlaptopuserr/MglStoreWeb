import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculateProductTierPrice,
  isProductPriceTier,
} from "../src/domain/product-price-tier";

test("all six markups add to cost rather than taking a percentage of sale price", () => {
  for (const [tier, expected] of [
    ["A_PLUS", 30_000],
    ["A", 20_000],
    ["B", 15_000],
    ["C", 13_000],
    ["D", 12_000],
    ["F", 11_000],
  ] as const) {
    assert.equal(calculateProductTierPrice(10_000, tier), expected);
    assert.equal(isProductPriceTier(tier), true);
  }
});

test("money is rounded to cents and invalid or missing acquisition costs cannot produce prices", () => {
  assert.equal(calculateProductTierPrice(100.55, "F"), 110.61);
  assert.equal(calculateProductTierPrice(0.01, "B"), 0.02);
  for (const cost of [
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_VALUE,
  ]) {
    assert.equal(calculateProductTierPrice(cost, "A_PLUS"), null);
  }
  for (const tier of [null, "", "A+", "E", "toString", "__proto__", 200]) {
    assert.equal(isProductPriceTier(tier), false);
  }
});
