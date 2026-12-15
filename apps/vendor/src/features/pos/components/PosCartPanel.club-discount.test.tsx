import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CartLine } from "@mgl/types";
import { PosCartPanel as VendorCartPanel } from "./PosCartPanel";
import { PosCartPanel as StandaloneCartPanel } from "../../../../../pos/src/features/pos/components/PosCartPanel";

// Standalone POS preserves JSX; its Node render uses the classic React binding.
const previousReact: unknown = Reflect.get(globalThis, "React");
before(() => {
  Reflect.set(globalThis, "React", React);
});
after(() => {
  if (previousReact === undefined) Reflect.deleteProperty(globalThis, "React");
  else Reflect.set(globalThis, "React", previousReact);
});

for (const [name, Panel] of [
  ["vendor", VendorCartPanel],
  ["standalone", StandaloneCartPanel],
] as const) {
  for (const [qty, measureUnit, expected] of [
    [2, "pcs", "₮150,000"],
    [0.125, "kg", "₮9,375"],
  ] as const) {
    test(`${name} cart row shows the discounted total for ${qty} ${measureUnit}`, () => {
      const line: CartLine = {
        productId: "club-test",
        name: "Club product",
        priceType: "UNIT",
        unitPrice: 100_000,
        baseUnitPrice: 100_000,
        qty,
        measureUnit,
        stockQty: 100,
        discountAmount: 25_000,
        taxRate: 10,
      };
      const html = renderToStaticMarkup(
        createElement(Panel, {
          lines: [line],
          onRemove: () => {},
          onSetQty: () => {},
        }),
      );
      assert.ok(html.includes(expected), `Expected row amount ${expected}`);
    });
  }
}
