import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthUser } from "@/lib/auth-context";
import { canManageStorefrontProducts } from "./storefront-product-permissions";

const user: AuthUser = { id: "user", email: null, role: "USER" };

test("storefront deletion controls are hidden for guests and unrelated accounts", () => {
  assert.equal(canManageStorefrontProducts(null, "store"), false);
  assert.equal(canManageStorefrontProducts(user, "store"), false);
  assert.equal(
    canManageStorefrontProducts(
      {
        ...user,
        organizations: [{ id: "other", name: "Other", role: "OWNER" }],
      },
      "store",
    ),
    false,
  );
});

test("only owners and administrators of this storefront see deletion controls", () => {
  for (const role of ["OWNER", "ADMIN", "STAFF", "VIEWER"]) {
    const member: AuthUser = {
      ...user,
      organizations: [{ id: "store", name: "Store", role }],
    };
    assert.equal(
      canManageStorefrontProducts(member, "store"),
      role === "OWNER" || role === "ADMIN",
    );
  }
});

test("platform administrators can manage storefront products", () => {
  for (const role of ["SUPER_ADMIN", "ADMIN"]) {
    assert.equal(canManageStorefrontProducts({ ...user, role }, "store"), true);
  }
  assert.equal(
    canManageStorefrontProducts({ ...user, role: "HR_ADMIN" }, "store"),
    false,
  );
});

test("legacy primary membership is used only when the active membership list is absent", () => {
  const legacy: AuthUser = {
    ...user,
    organizationId: "store",
    orgRole: "OWNER",
  };
  assert.equal(canManageStorefrontProducts(legacy, "store"), true);
  assert.equal(canManageStorefrontProducts(legacy, "other"), false);
  assert.equal(
    canManageStorefrontProducts({ ...legacy, organizations: [] }, "store"),
    false,
  );
  assert.equal(
    canManageStorefrontProducts(
      {
        ...legacy,
        organizations: [{ id: "store", name: "Store", role: "VIEWER" }],
      },
      "store",
    ),
    false,
  );
});
