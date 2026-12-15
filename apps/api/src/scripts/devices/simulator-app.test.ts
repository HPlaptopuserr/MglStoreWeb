import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createDeviceSimulatorApp } from "./simulator-app";

test("local simulator HTTP contract", async (t) => {
  const server = createDeviceSimulatorApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MGL-Simulator": "1" },
      body: JSON.stringify(body),
    });
  const command = {
    id: "http-command",
    organizationId: "demo-org",
    deviceId: "powerbank",
    slotId: "1",
    action: "DISPENSE",
    expectedItemId: "powerbank-item",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };

  await t.test("all responses identify simulation mode", async () => {
    const response = await fetch(base);
    assert.equal(response.headers.get("X-MGL-Mode"), "SIMULATION");
    const body: unknown = await response.json();
    assert.ok(
      body &&
        typeof body === "object" &&
        "payments" in body &&
        body.payments === false,
    );
    assert.equal((await fetch(`${base}/devices`)).status, 200);
  });
  await t.test("mutations require explicit simulation header", async () => {
    assert.equal(
      (await fetch(`${base}/commands`, { method: "POST" })).status,
      403,
    );
  });
  await t.test("invalid payloads and scope are rejected", async () => {
    assert.equal((await post("/commands", {})).status, 400);
    assert.equal(
      (await post("/commands", { ...command, organizationId: "other" })).status,
      403,
    );
  });
  await t.test(
    "lost response resolves through lookup, retries do not redispense",
    async () => {
      assert.equal(
        (
          await post("/devices/powerbank/scenario", {
            scenario: "RESPONSE_LOST",
          })
        ).status,
        200,
      );
      const result: unknown = await (await post("/commands", command)).json();
      assert.ok(
        result &&
          typeof result === "object" &&
          "status" in result &&
          result.status === "UNKNOWN",
      );
      const found: unknown = await (
        await fetch(`${base}/commands/http-command`)
      ).json();
      assert.ok(
        found &&
          typeof found === "object" &&
          "status" in found &&
          found.status === "SUCCEEDED",
      );
      assert.equal((await post("/commands", command)).status, 200);
      assert.equal(
        (await post("/commands", { ...command, slotId: "2" })).status,
        409,
      );
    },
  );
  await t.test("returns preserve event identity", async () => {
    const body = {
      eventId: "http-return",
      deviceId: "powerbank",
      slotId: "2",
      assetId: "powerbank-item",
    };
    assert.equal((await post("/returns", body)).status, 200);
    assert.equal((await post("/returns", body)).status, 200);
    assert.equal(
      (await post("/returns", { ...body, slotId: "1" })).status,
      409,
    );
  });
  await t.test("unknown resources return 404", async () => {
    assert.equal((await fetch(`${base}/devices/missing`)).status, 404);
    assert.equal((await fetch(`${base}/commands/missing`)).status, 404);
  });
});
