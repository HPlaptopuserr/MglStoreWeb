import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { prisma } from "@mgl/database";
import {
  isClubPosStoreEnabled,
  readClubPosGrant,
  resolveClubPosMembership,
} from "./mgl-club-pos";

const restores: Array<() => void> = [];
function stub(target: object, key: string, replacement: unknown) {
  const previous: unknown = Reflect.get(target, key);
  Reflect.set(target, key, replacement);
  restores.push(() => {
    Reflect.set(target, key, previous);
  });
}
afterEach(() => {
  while (restores.length) restores.pop()?.();
});
const now = new Date("2026-12-09T00:00:00Z");
const grant = {
  phone: "99112233",
  name: "Гишүүн",
  tier: "TIER_2",
  expiresAt: "2027-01-01T00:00:00Z",
};

test("only explicit store activation enables club discounts", async () => {
  for (const value of [undefined, "false", "1", "true"]) {
    stub(
      prisma.siteSetting,
      "findUnique",
      async ({ where }: { where: { key: string } }) => {
        assert.equal(where.key, "mgl-club-pos-enabled-store");
        return value ? { value } : null;
      },
    );
    assert.equal(await isClubPosStoreEnabled("store"), value === "true");
  }
});

test("dedicated admin grants accept the three fixed tiers and reject malformed data", () => {
  assert.equal(readClubPosGrant(JSON.stringify(grant))?.tier, "TIER_2");
  assert.equal(
    readClubPosGrant(JSON.stringify({ ...grant, tier: "TIER_3" }))?.tier,
    "TIER_3",
  );
  assert.equal(
    readClubPosGrant(JSON.stringify({ ...grant, tier: "GOLD" }))?.tier,
    "GOLD",
  );
  for (const value of [
    "broken",
    JSON.stringify({ ...grant, tier: "__proto__" }),
    JSON.stringify({ ...grant, expiresAt: "invalid" }),
  ])
    assert.equal(readClubPosGrant(value), null);
});

test("expired, revoked and wrong-phone grants do not grant benefits", async () => {
  stub(prisma.formResponse, "findMany", async () => []);
  for (const data of [
    null,
    { ...grant, expiresAt: now.toISOString() },
    { ...grant, phone: "99887766" },
  ]) {
    stub(prisma.siteSetting, "findUnique", async () =>
      data ? { value: JSON.stringify(data) } : null,
    );
    assert.equal(
      await resolveClubPosMembership(grant.phone, prisma, now),
      null,
    );
  }
});

test("paid gold wins over a manual 15% grant; fake metadata and demos do not", async () => {
  stub(prisma.siteSetting, "findUnique", async () => ({
    value: JSON.stringify(grant),
  }));
  stub(
    prisma.formResponse,
    "findMany",
    async ({ where }: { where: { data: unknown } }) => {
      assert.deepEqual(where.data, { path: ["phone"], equals: grant.phone });
      return [
        {
          id: "company",
          data: {
            name: "Gold member",
            clubFeaturedGold: true,
            goldExpiresAt: "2099-01-01",
          },
        },
      ];
    },
  );
  stub(prisma.qPayInvoice, "findMany", async () => []);
  assert.equal(
    (await resolveClubPosMembership(grant.phone, prisma, now))?.tier,
    "TIER_2",
  );
  stub(prisma.qPayInvoice, "findMany", async () => [
    {
      saleReference: "MGL_CLUB_GOLD:company",
      status: "PAID",
      amount: 1_200_000,
      paidAt: new Date("2026-11-01T00:00:00Z"),
      webhookPayload: {
        kind: "MGL_CLUB_GOLD",
        accessExpiresAt: "2027-05-01T00:00:00Z",
      },
    },
  ]);
  const result = await resolveClubPosMembership(grant.phone, prisma, now);
  assert.equal(result?.tier, "GOLD");
  assert.equal(result?.name, "Gold member");
  stub(prisma.formResponse, "findMany", async () => [
    { id: "company", data: { isDemo: true } },
  ]);
  assert.equal(
    (await resolveClubPosMembership(grant.phone, prisma, now))?.tier,
    "TIER_2",
  );
});
