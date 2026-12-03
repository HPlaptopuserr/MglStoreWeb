import test from "node:test";
import assert from "node:assert/strict";
import {
  bankLinks,
  billingPeriod,
  dueDate,
  encryptCredentials,
  decryptCredentials,
  money,
  parseHousehold,
  planBuilding,
} from "./policy";
import { monthlyDates, ulaanbaatarMonth } from "./reminders";

test("money, periods and due dates reject invalid or rounded financial inputs", () => {
  assert.equal(money("35000.50"), "35000.50");
  for (const value of [
    0,
    -1,
    "1.001",
    "1e4",
    Infinity,
    "1000000000",
    "NaN",
    null,
  ])
    assert.throws(() => money(value));
  assert.equal(billingPeriod("2026-11"), "2026-11");
  for (const value of ["2026-00", "2026-13", "2026-1", "1999-01"])
    assert.throws(() => billingPeriod(value));
  assert.throws(() => dueDate("2026-02-30", "2026-02"));
  assert.throws(() => dueDate("2026-12-01", "2026-11"));
  assert.equal(
    dueDate("2026-11-20", "2026-11").toISOString(),
    "2026-11-20T15:59:59.999Z",
  );
  assert.throws(() =>
    parseHousehold({
      building: "1",
      unitNumber: "2",
      residentName: "Resident",
      monthlyFee: "1",
      isActive: "false",
    }),
  );
});
test("merchant snapshots are authenticated encrypted and reject tampering", () => {
  const env = {
    SOH_MINU_ENCRYPTION_KEY: "test-key-with-at-least-32-characters-long",
  };
  const encrypted = encryptCredentials("merchant", "secret", env);
  assert.ok(!encrypted.includes("secret"));
  assert.deepEqual(decryptCredentials(encrypted, env), {
    username: "merchant",
    password: "secret",
  });
  const parts = encrypted.split(".");
  parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(() => decryptCredentials(parts.join("."), env));
  assert.throws(() => encryptCredentials("x", "y", {}));
});
test("month boundaries use Mongolia time and bank links reject unsafe schemes", () => {
  assert.deepEqual(ulaanbaatarMonth(new Date("2026-11-30T16:01:00Z")), {
    period: "2026-12",
    day: 1,
  });
  assert.equal(
    monthlyDates("2026-12", 20, 15).remindAt.toISOString(),
    "2026-12-15T01:00:00.000Z",
  );
  assert.deepEqual(
    bankLinks([
      { name: "Bad", link: "javascript:alert(1)" },
      { name: "Bad", link: "https://user:password@example.test" },
      { name: "Банк", link: "khanbank://payment?invoice=x" },
    ]),
    [{ name: "Банк", link: "khanbank://payment?invoice=x" }],
  );
});

test("building floors use their configured counts with both numbering methods", () => {
  const entrance = {
    label: "1",
    floors: 16,
    unitsPerFloor: 4,
    floorOverrides: [{ fromFloor: 1, toFloor: 4, unitsPerFloor: 3 }],
  };
  const layout = { name: "16 давхар байр", startNumber: 1, entrances: [entrance] };
  const sequential = planBuilding({ ...layout, numbering: "sequential" });
  assert.equal(sequential.building.unitCount, 60);
  assert.deepEqual(sequential.units.filter((unit) => unit.floor === 5).map((unit) => unit.unitNumber), ["13", "14", "15", "16"]);
  const byFloor = planBuilding({ ...layout, numbering: "floor" });
  assert.deepEqual(byFloor.units.filter((unit) => unit.floor === 4).map((unit) => unit.unitNumber), ["401", "402", "403"]);
  assert.deepEqual(byFloor.units.filter((unit) => unit.floor === 5).map((unit) => unit.unitNumber), ["501", "502", "503", "504"]);

  const emptyFloor = { fromFloor: 5, toFloor: 5, unitsPerFloor: 0 };
  const mixedFloors = planBuilding({
    ...layout,
    numbering: "floor",
    entrances: [{ ...entrance, floorOverrides: [...entrance.floorOverrides, emptyFloor], skip: ["403"] }],
  });
  assert.equal(mixedFloors.units.length, 55);
  assert.equal(mixedFloors.units.some((unit) => unit.floor === 5 || unit.unitNumber === "403"), false);

  for (const invalid of [
    { fromFloor: 4, toFloor: 5, unitsPerFloor: 3 },
    { fromFloor: 7, toFloor: 6, unitsPerFloor: 3 },
    { fromFloor: 16, toFloor: 17, unitsPerFloor: 3 },
    { fromFloor: 5, toFloor: 5, unitsPerFloor: -1 },
  ]) {
    assert.throws(() => planBuilding({
      ...layout,
      numbering: "floor",
      entrances: [{ ...entrance, floorOverrides: [...entrance.floorOverrides, invalid] }],
    }));
  }
});
