import assert from "node:assert/strict";
import test from "node:test";
import { groupOfflineRegisters } from "./pos-monitor.policy";
test("offline symptoms group only after quiet period and at least three observed registers in one branch", () => {
  const now = Date.parse("2026-12-04T10:00:00Z");
  const row = {
    branchId: "a",
    branchName: "A",
    health: "OFFLINE",
    lastSeenAt: "2026-12-04T09:50:00Z",
    device: null,
  };
  const rows = [1, 2, 3].map((id) => ({ ...row, registerId: String(id) }));
  assert.equal(groupOfflineRegisters(rows, now)[0].count, 3);
  assert.equal(groupOfflineRegisters(rows.slice(0, 2), now).length, 0);
  assert.equal(
    groupOfflineRegisters(
      [...rows.slice(0, 2), { ...rows[2], branchId: "b" }],
      now,
    ).length,
    0,
  );
  assert.equal(
    groupOfflineRegisters(
      rows.map((r) => ({ ...r, lastSeenAt: "2026-12-04T09:59:00Z" })),
      now,
    ).length,
    0,
  );
  assert.equal(
    groupOfflineRegisters(
      rows.map((r) => ({ ...r, lastSeenAt: null })),
      now,
    ).length,
    0,
  );
});
