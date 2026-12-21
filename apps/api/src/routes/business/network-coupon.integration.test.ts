import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import coupons from "./network-coupon.routes";
import {
  campaignInput,
  couponAmounts,
  isExpired,
  purchaseInput,
} from "../../services/network-coupon-input";

const offer = {
  requestId: randomUUID(),
  networkWide: true,
  title: "Гутлын хөнгөлөлт",
  terms: "Гутлын үнийн дүнд үйлчилнэ.",
  tiers: [
    { percent: 50, quantity: 5 },
    { percent: 30, quantity: 3 },
  ],
};

test("offer conditions, unique percentage tiers, limits and network consent", () => {
  assert.deepEqual(campaignInput(offer).tiers, [...offer.tiers].reverse());
  for (const change of [
    { networkWide: false },
    { title: " " },
    { terms: "" },
    { tiers: [] },
    { tiers: [offer.tiers[0], offer.tiers[0]] },
    { tiers: [{ percent: 101, quantity: 2 }] },
    { tiers: [{ percent: 30, quantity: 1.5 }] },
    { validThrough: "2027-02-29" },
    { requestId: "" },
  ])
    assert.throws(() => campaignInput({ ...offer, ...change }));
});

test("eligible amounts use whole MNT, including half-tugrik rounding and the final Ulaanbaatar day", () => {
  assert.deepEqual(couponAmounts(10001, 50), {
    eligibleAmount: 10001,
    discountAmount: 5001,
    payableAmount: 5000,
  });
  assert.equal(couponAmounts(999, 100).payableAmount, 0);
  const code = "mgl-aabb-ccdd-eeff-0011-2233";
  assert.equal(
    purchaseInput({ code, eligibleAmount: 1 }).code,
    code.toUpperCase(),
  );
  for (const amount of [0, -1, 10.2, 2_000_000_001, "1000"]) {
    assert.throws(() => purchaseInput({ code, eligibleAmount: amount }));
  }
  const end = new Date("2026-12-21T00:00:00Z");
  assert.equal(isExpired(end, new Date("2026-12-21T15:59:59Z")), false);
  assert.equal(isExpired(end, new Date("2026-12-21T16:00:00Z")), true);
});

const testUrl = process.env.COUPON_TEST_DATABASE_URL;

test("network coupons across organizations", { skip: !testUrl }, async (t) => {
  const url = new URL(testUrl!);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  assert.match(url.pathname, /^\/mgl_coupon_check_\w+$/);
  assert.equal(process.env.DATABASE_URL, testUrl);
  const app = express();
  app.use(express.json());
  app.use("/org/:organizationId/coupons", coupons);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const owner = randomUUID(),
    staff = randomUUID(),
    viewer = randomUUID(),
    manager = randomUUID();
  const issuer = randomUUID(),
    receiver = randomUUID();
  const users = [owner, staff, viewer, manager],
    orgs = [issuer, receiver];
  const call = (
    user: string | null,
    org: string,
    path = "",
    data?: unknown,
    tokenOrg = org,
  ) => {
    const token = jwt.sign(
      { userId: user, organizationId: tokenOrg, role: "USER" },
      process.env.JWT_SECRET || "dev-secret-change-me",
    );
    return fetch(
      "http://127.0.0.1:" + address.port + "/org/" + org + "/coupons" + path,
      {
        method: data === undefined ? "GET" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(user ? { Authorization: "Bearer " + token } : {}),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      },
    );
  };
  let tier = "",
    campaignId = "",
    code = "";
  const issuePath = () => "/tiers/" + tier + "/vouchers";
  try {
    await prisma.user.createMany({
      data: users.map((id) => ({ id, email: id + "@example.invalid" })),
    });
    await prisma.organization.createMany({
      data: orgs.map((id) => ({ id, name: id, slug: id, taxId: id })),
    });
    await prisma.organizationMember.createMany({
      data: [
        { userId: owner, organizationId: issuer, role: "OWNER" },
        { userId: owner, organizationId: receiver, role: "STAFF" },
        { userId: staff, organizationId: receiver, role: "STAFF" },
        { userId: viewer, organizationId: receiver, role: "VIEWER" },
        { userId: manager, organizationId: receiver, role: "ADMIN" },
      ],
    });
    await t.test(
      "active membership governs reading, issuing and redeeming",
      async () => {
        assert.equal((await call(null, issuer)).status, 401);
        assert.equal((await call(staff, issuer)).status, 403);
        assert.equal(
          (await call(owner, issuer, "", offer, receiver)).status,
          403,
        );
        assert.equal((await call(owner, receiver, "", offer)).status, 403);
        assert.equal((await call(staff, receiver, "", offer)).status, 403);
        assert.equal(
          (await call(viewer, receiver, "/preview", {})).status,
          403,
        );
        assert.equal(
          (
            await call(manager, receiver, "", {
              ...offer,
              requestId: randomUUID(),
            })
          ).status,
          201,
        );
      },
    );
    await t.test(
      "concurrent creation retries reuse one campaign with both tiers",
      async () => {
        const created = await Promise.all([
          call(owner, issuer, "", offer),
          call(owner, issuer, "", offer),
        ]);
        assert.deepEqual(
          created.map((r) => r.status),
          [201, 201],
        );
        const ids = await Promise.all(
          created.map(async (r) => (await r.json()).id as string),
        );
        assert.equal(ids[0], ids[1]);
        campaignId = ids[0];
        assert.equal(
          (await call(owner, issuer, "", { ...offer, title: "Өөр" })).status,
          409,
        );
        const page = await call(manager, receiver);
        assert.match(page.headers.get("cache-control") ?? "", /no-store/);
        const result = (await page.json()) as {
          items: {
            id: string;
            tiers: { id: string; percent: number; quantity: number }[];
          }[];
        };
        const saved = result.items.find((c) => c.id === campaignId)!;
        assert.deepEqual(
          saved.tiers.map((t) => [t.percent, t.quantity]),
          [
            [30, 3],
            [50, 5],
          ],
        );
        tier = saved.tiers[0].id;
        assert.ok(
          !(
            await (await call(manager, receiver, "?mine=true")).text()
          ).includes(campaignId),
        );
      },
    );
    await t.test(
      "numbered issues stay private to issuer, retries and concurrent requests respect the quota",
      async () => {
        assert.equal(
          (
            await call(manager, receiver, issuePath(), {
              requestId: randomUUID(),
            })
          ).status,
          404,
        );
        const key = { requestId: randomUUID() };
        const issued = await Promise.all([
          call(owner, issuer, issuePath(), key),
          call(owner, issuer, issuePath(), key),
        ]);
        assert.deepEqual(
          issued.map((r) => r.status),
          [201, 201],
        );
        const vouchers = await Promise.all(
          issued.map(
            async (r) => (await r.json()) as { code: string; ordinal: number },
          ),
        );
        assert.deepEqual(vouchers[0], vouchers[1]);
        code = vouchers[0].code;
        assert.equal(vouchers[0].ordinal, 1);
        const race = await Promise.all(
          Array.from({ length: 6 }, () =>
            call(owner, issuer, issuePath(), { requestId: randomUUID() }),
          ),
        );
        assert.equal(race.filter((r) => r.status === 201).length, 2);
        assert.equal(race.filter((r) => r.status === 409).length, 4);
        assert.equal((await call(manager, receiver, issuePath())).status, 404);
        assert.equal((await call(staff, receiver, issuePath())).status, 403);
        assert.ok(!(await (await call(staff, receiver)).text()).includes(code));
        const history = (await (
          await call(owner, issuer, issuePath())
        ).json()) as { items: { ordinal: number }[] };
        assert.deepEqual(
          history.items.map((v) => v.ordinal),
          [3, 2, 1],
        );
      },
    );
    await t.test(
      "preview in another company leaves stock intact; only one redemption and exact retries succeed",
      async () => {
        const purchase = { code, eligibleAmount: 10001 };
        const preview = await call(staff, receiver, "/preview", purchase);
        assert.equal(preview.status, 200);
        const quote = await preview.json();
        assert.deepEqual(
          [quote.discountAmount, quote.payableAmount, quote.redeemedAt],
          [3000, 7001, null],
        );
        const first = { ...purchase, requestId: randomUUID() },
          second = { ...purchase, requestId: randomUUID() };
        const taken = await Promise.all([
          call(staff, receiver, "/redeem", first),
          call(owner, issuer, "/redeem", second),
        ]);
        assert.deepEqual(taken.map((r) => r.status).sort(), [200, 409]);
        const winner = taken[0].ok
          ? ([staff, receiver, first] as const)
          : ([owner, issuer, second] as const);
        const retry = await call(winner[0], winner[1], "/redeem", winner[2]);
        assert.deepEqual(
          await retry.json(),
          await taken.find((r) => r.ok)!.json(),
        );
        assert.equal(
          (
            await call(winner[0], winner[1], "/redeem", {
              ...winner[2],
              eligibleAmount: 5,
            })
          ).status,
          409,
        );
        assert.equal(
          (await call(staff, receiver, "/preview", purchase)).status,
          409,
        );
        const page = (await (await call(viewer, receiver)).json()) as {
          items: { id: string; tiers: { issued: number; used: number }[] }[];
        };
        const counts = page.items.find((c) => c.id === campaignId)!.tiers;
        assert.deepEqual(
          counts.map((t) => [t.issued, t.used]),
          [
            [3, 1],
            [0, 0],
          ],
        );
      },
    );
    await t.test(
      "expired campaigns and disabled employees cannot transact",
      async () => {
        const record = await prisma.networkCouponVoucher.findFirstOrThrow({
          where: { tierId: tier, redeemedAt: null },
        });
        await prisma.networkCouponCampaign.update({
          where: { id: campaignId },
          data: { validThrough: new Date("2000-01-01") },
        });
        assert.equal(
          (
            await call(staff, receiver, "/redeem", {
              code: record.code,
              eligibleAmount: 200,
              requestId: randomUUID(),
            })
          ).status,
          409,
        );
        await prisma.organizationMember.updateMany({
          where: { userId: staff, organizationId: receiver },
          data: { isActive: false },
        });
        assert.equal((await call(staff, receiver)).status, 403);
      },
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    const campaign = { organizationId: { in: orgs } };
    await prisma.networkCouponVoucher.deleteMany({
      where: { tier: { campaign } },
    });
    await prisma.networkCouponTier.deleteMany({ where: { campaign } });
    await prisma.networkCouponCampaign.deleteMany({ where: campaign });
    await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  }
});
