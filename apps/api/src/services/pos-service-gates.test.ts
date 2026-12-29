import test from "node:test";
import assert from "node:assert/strict";
import {
  isPosServiceEnabled,
  posServiceSettingKey,
  readPosServiceEnabled,
} from "./pos-service-gates";

test("service controls default enabled for legacy tenants and disable only the stored explicit false", () => {
  assert.equal(readPosServiceEnabled(undefined), true);
  assert.equal(readPosServiceEnabled(null), true);
  assert.equal(readPosServiceEnabled("true"), true);
  assert.equal(readPosServiceEnabled("false"), false);
  assert.equal(readPosServiceEnabled(" FALSE "), false);
  assert.equal(readPosServiceEnabled(undefined, false), false);
  assert.equal(readPosServiceEnabled("true", false), true);
});
test("service gates look up the verified organization key without cross-tenant fallback", async () => {
  const lookedUp: string[] = [];
  const db = {
    siteSetting: {
      findUnique: async (input: {
        where: { key: string };
        select: { value: true };
      }) => {
        lookedUp.push(input.where.key);
        return input.where.key === "qr-menu-enabled-org-a"
          ? { value: "false" }
          : null;
      },
    },
  };
  assert.equal(await isPosServiceEnabled("org-a", "QR_MENU", db), false);
  assert.equal(await isPosServiceEnabled("org-b", "QR_MENU", db), true);
  assert.equal(await isPosServiceEnabled("org-a", "KITCHEN_DISPLAY", db), true);
  assert.deepEqual(lookedUp, [
    "qr-menu-enabled-org-a",
    "qr-menu-enabled-org-b",
    "kitchen-display-enabled-org-a",
  ]);
  assert.equal(
    posServiceSettingKey("org-a", "MOBILE_API"),
    "mobile-app-enabled-org-a",
  );
  assert.equal(
    posServiceSettingKey("org-a", "STAFF_INVITES"),
    "staff-invites-enabled-org-a",
  );
  assert.throws(() => posServiceSettingKey("", "QR_MENU"));
});
