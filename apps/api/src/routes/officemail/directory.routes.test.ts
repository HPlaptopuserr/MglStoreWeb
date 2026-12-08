import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import router from "./directory.routes";

test("internal office endpoints reject browser origins and invalid input before database or bank calls", async () => {
  const previous = process.env.OFFICEMAIL_DIRECTORY_TOKEN;
  const token = "d".repeat(64);
  process.env.OFFICEMAIL_DIRECTORY_TOKEN = token;
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal(
      (await fetch(`${origin}/users/lookup?phone=99112233`)).status,
      401,
    );
    assert.equal(
      (
        await fetch(`${origin}/users/lookup?phone=99112233`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Origin: "https://mglbusiness.mn",
          },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(`${origin}/users/lookup?phone=9911`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(`${origin}/billing/invoices`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ id: "123", amount: 1 }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(`${origin}/billing/check`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ paid: true }),
        })
      ).status,
      400,
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    if (previous === undefined) delete process.env.OFFICEMAIL_DIRECTORY_TOKEN;
    else process.env.OFFICEMAIL_DIRECTORY_TOKEN = previous;
  }
});
