import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CardTerminalReleaseNotice } from "./CardTerminalReleaseNotice";

test("cashier sees one release button with no password or extra form", () => {
  const html = renderToStaticMarkup(<CardTerminalReleaseNotice registerId="register"
    block={{ attemptId: "attempt", amount: 8500 }} disabled={false}
    onReleased={() => {}} onRefresh={() => {}} />);
  assert.ok(html.includes("Түгжээ гаргах"));
  assert.ok(html.includes("Өмнөх төлбөрийн тулгалт үргэлжилнэ"));
  assert.equal((html.match(/<button/g) ?? []).length, 1);
  assert.ok(!html.includes("<input"));
  assert.ok(!html.includes("<form"));
});
