import { strict as assert } from "node:assert";
import { test } from "node:test";
import { workforceRangeError } from "./date-range";

test("manual date entry rejects incomplete and impossible dates", () => {
  for (const from of [
    "",
    "2",
    "2026-12-",
    "02026-12-16",
    "2026-02-29",
    "2026-13-01",
    "0000-01-01",
  ]) {
    assert.match(workforceRangeError({ from, to: "2026-12-16" }), /бүрэн, зөв/);
  }
  assert.match(
    workforceRangeError({ from: "2026-12-16", to: "" }),
    /бүрэн, зөв/,
  );
});

test("transient years and reversed intervals cannot be submitted", () => {
  assert.match(
    workforceRangeError({ from: "0002-12-16", to: "2026-12-16" }),
    /93/,
  );
  assert.match(
    workforceRangeError({ from: "2027-01-01", to: "2026-12-16" }),
    /өмнө/,
  );
});

test("the 93 day limit counts both endpoints just like the API", () => {
  assert.equal(
    workforceRangeError({ from: "2026-01-01", to: "2026-04-03" }),
    "",
  );
  assert.match(
    workforceRangeError({ from: "2026-01-01", to: "2026-04-04" }),
    /93/,
  );
});

test("valid dates allow one day, leap days and crossing years", () => {
  for (const range of [
    { from: "2026-12-16", to: "2026-12-16" },
    { from: "2024-02-29", to: "2024-03-01" },
    { from: "2026-12-01", to: "2027-01-31" },
  ])
    assert.equal(workforceRangeError(range), "");
});
