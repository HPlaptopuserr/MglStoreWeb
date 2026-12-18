import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ProductPriceTierField } from "./ProductPriceTierField";

test("new products offer six price tiers and optional manual pricing", () => {
  const html = renderToStaticMarkup(
    <ProductPriceTierField
      costPrice=""
      value={null}
      onChange={() => undefined}
    />,
  );
  assert.equal((html.match(/<option /g) ?? []).length, 7);
  assert.match(html, /Ангилал ашиглахгүй/);
  assert.match(html, /A\+ · \+200%/);
  assert.doesNotMatch(html, /role="alert"/);
});

test("editing restores the saved tier with its computed selling price", () => {
  const html = renderToStaticMarkup(
    <ProductPriceTierField
      costPrice="10000"
      value="A_PLUS"
      onChange={() => undefined}
    />,
  );
  assert.match(html, /<details open=""/);
  assert.match(html, /value="A_PLUS" selected=""/);
  assert.ok(html.includes((30_000).toLocaleString("mn-MN")));
  assert.match(html, /role="status"/);
});

test("a selected tier without a valid purchase price shows an accessible error", () => {
  for (const costPrice of ["", "0", "-1", "Infinity"]) {
    const html = renderToStaticMarkup(
      <ProductPriceTierField
        costPrice={costPrice}
        value="F"
        onChange={() => undefined}
      />,
    );
    assert.match(html, /aria-invalid="true"/);
    assert.match(html, /role="alert"/);
    assert.doesNotMatch(html, /role="status"/);
  }
});
