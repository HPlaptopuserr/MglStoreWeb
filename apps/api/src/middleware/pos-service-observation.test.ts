import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import {
  buildPosServiceObservation,
  createPosServiceObservation,
  observePosService,
  setPosServiceFailureCode,
} from "./pos-service-observation";

test("service observations use fixed safe messages and machine codes, never supplied error text", () => {
  const event = buildPosServiceObservation(
    { organizationId: "org-a", service: "QR_MENU" },
    500,
    "password=secret",
  );
  assert.equal(event.code, "HTTP_500");
  assert.equal(event.severity, "ERROR");
  assert.equal(JSON.stringify(event).includes("secret"), false);
  const disabled = buildPosServiceObservation(
    { organizationId: "org-a", service: "QR_MENU" },
    503,
    "QR_MENU_DISABLED",
  );
  assert.equal(disabled.severity, "INFO");
  assert.equal(disabled.code, "QR_MENU_DISABLED");
});
test("HTTP observation requires server-verified scope and never persists request paths, query or bodies", async () => {
  const events: ReturnType<typeof buildPosServiceObservation>[] = [];
  const app = express();
  app.use(
    createPosServiceObservation(async (event) => {
      events.push(event);
    }),
  );
  app.use(
    createPosServiceObservation(async (event) => {
      events.push(event);
    }),
  );
  app.get("/unscoped", (_req, res) => {
    res.status(500).json({ message: "unscoped" });
  });
  app.get("/scoped/:token", (_req, res) => {
    observePosService(res, {
      organizationId: "verified-org",
      service: "QR_MENU",
    });
    setPosServiceFailureCode(res, "QR_MENU_DISABLED");
    res.status(503).json({ message: "internal sensitive detail" });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const get = (route: string) =>
    new Promise<void>((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${address.port}${route}`, (response) => {
          response.resume();
          response.once("end", resolve);
        })
        .once("error", reject);
    });
  try {
    await get("/unscoped?organizationId=spoofed");
    assert.equal(events.length, 0);
    await get("/scoped/private-table-token?password=do-not-store");
    assert.equal(events.length, 1);
    assert.equal(events[0].organizationId, "verified-org");
    assert.equal(events[0].code, "QR_MENU_DISABLED");
    for (const forbidden of [
      "private-table-token",
      "do-not-store",
      "internal sensitive detail",
      "spoofed",
    ])
      assert.equal(JSON.stringify(events).includes(forbidden), false);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
