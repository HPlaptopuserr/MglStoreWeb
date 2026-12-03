import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express, { type Request, type RequestHandler } from "express";
import { createReelSocialRouter } from "./reel-social.routes";
import type { AuthPayload } from "../../middleware/auth";

test("moderation rejects anonymous writes and binds report/block identity to the session", async (t) => {
  const auth: RequestHandler = (req, res, next) => {
    if (!req.headers.authorization) {
      res.sendStatus(401);
      return;
    }
    (req as Request & { user: AuthPayload }).user = {
      userId: "viewer",
      email: "",
      role:
        req.headers.authorization === "admin"
          ? "CONTENT_ADMIN"
          : req.headers.authorization === "hr"
            ? "HR_ADMIN"
            : "CUSTOMER",
    };
    next();
  };
  const reports: unknown[] = [];
  const blocks: unknown[] = [];
  const reviews: unknown[] = [];
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createReelSocialRouter({
      authenticate: auth,
      report: async (input) => {
        reports.push(input);
        return { id: "report", ok: true };
      },
      block: async (...input) => {
        blocks.push(input);
        return { ok: true };
      },
      blocks: async (id) => ({ items: [{ userId: id, name: "Person" }] }),
      reports: async () => ({ items: [] }),
      review: async (...input) => {
        reviews.push(input);
        return { ok: true };
      },
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const request = (
    path: string,
    body: unknown,
    method = "POST",
    token = "user",
  ) =>
    fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: token } : {}),
      },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await request("/reels/r/reports", { reason: "SPAM" }, "POST", "")).status,
    401,
  );
  assert.equal(
    (await request("/me/reels/blocks/author", {}, "PUT", "")).status,
    401,
  );
  for (const body of [
    { reason: "INVALID" },
    { reason: "SPAM", commentId: "bad" },
    { reason: "SPAM", details: "x".repeat(1001) },
  ]) {
    assert.equal((await request("/reels/r/reports", body)).status, 400);
  }
  const result = await request("/reels/r/reports", {
    reason: "HARASSMENT",
    details: " help ",
    reporterId: "spoof",
  });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(reports, [
    {
      reelId: "r",
      reporterId: "viewer",
      reason: "HARASSMENT",
      details: "help",
      commentId: undefined,
    },
  ]);
  assert.equal(
    (await request("/me/reels/blocks/author", { blockerId: "spoof" }, "PUT"))
      .status,
    200,
  );
  assert.equal(
    (await request("/me/reels/blocks/author", {}, "DELETE")).status,
    200,
  );
  assert.deepEqual(blocks, [
    ["viewer", "author", true],
    ["viewer", "author", false],
  ]);
  assert.equal(
    (
      await fetch(base + "/admin/reels/reports", {
        headers: { authorization: "user" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/admin/reels/reports/report",
        { status: "RESOLVED" },
        "PATCH",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(base + "/admin/reels/reports", {
        headers: { authorization: "hr" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/admin/reels/reports/report",
        { status: "RESOLVED", removeContent: true },
        "PATCH",
        "hr",
      )
    ).status,
    403,
  );
  assert.equal(reviews.length, 0);
  assert.equal(
    (
      await request(
        "/admin/reels/reports/report",
        { status: "OPEN" },
        "PATCH",
        "admin",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        "/admin/reels/reports/report",
        { status: "RESOLVED", removeContent: true, reviewerId: "spoof" },
        "PATCH",
        "admin",
      )
    ).status,
    200,
  );
  assert.deepEqual(reviews, [["report", "viewer", "RESOLVED", true]]);
});
