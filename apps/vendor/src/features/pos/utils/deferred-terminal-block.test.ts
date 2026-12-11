import assert from "node:assert/strict";
import test from "node:test";
import { isDeferredTerminalBlocked } from "./deferred-terminal-block";

const pending = [{ terminalId: "terminal", status: "PENDING" as const }];
test("a released terminal can serve a new checkout while the original payment stays pending", () => {
  assert.equal(isDeferredTerminalBlocked({ terminalStateKnown: true, terminalBlock: null,
    terminalId: "terminal", checkouts: pending }), false);
  assert.equal(pending[0].status, "PENDING");
});
test("a server guard blocks even when no saved basket is available", () => {
  assert.equal(isDeferredTerminalBlocked({ terminalStateKnown: true,
    terminalBlock: { attemptId: "attempt", amount: 9950 }, terminalId: "terminal", checkouts: [] }), true);
});
test("an older API or failed initial load preserves the existing terminal's pending-payment protection", () => {
  assert.equal(isDeferredTerminalBlocked({ terminalStateKnown: false, terminalBlock: null,
    terminalId: "terminal", checkouts: pending }), true);
  assert.equal(isDeferredTerminalBlocked({ terminalStateKnown: false, terminalBlock: null,
    terminalId: "other-terminal", checkouts: pending }), false);
});
test("settled saved orders do not block card payments", () => {
  for (const status of ["APPROVED", "DECLINED"] as const)
    assert.equal(isDeferredTerminalBlocked({ terminalStateKnown: false, terminalBlock: null,
      terminalId: "terminal", checkouts: [{ terminalId: "terminal", status }] }), false);
});
