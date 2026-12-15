import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import {
  DeviceReporter,
  loopbackPosApiUrl,
  parseDeviceEnrollmentInput,
  posApiMerchantCheck,
  readPrinterCheck,
  writeDevicePrivateJson,
  type DeviceCredentials,
  type DeviceDesiredConfig,
} from "./device-diagnostics";

const desired: DeviceDesiredConfig = {
  configurationFingerprint: "config-1",
  ebarimtEnabled: true,
  posApiUrl: "http://localhost:7080",
  expectedPosNo: "10047934",
  expectedMerchantTin: "51200503203",
  printerRequired: true,
};
test("PosAPI checks exact POS/TIN, never operator TIN or reachability alone", () => {
  assert.equal(
    posApiMerchantCheck(
      { posNo: "10047934", merchants: [{ tin: "51200503203" }] },
      desired,
    ).result,
    "PASS",
  );
  assert.equal(
    posApiMerchantCheck(
      { posNo: "10047934", operatorTIN: "51200503203", merchants: [] },
      desired,
    ).result,
    "FAIL",
  );
  assert.equal(
    posApiMerchantCheck(
      { posNo: "10047935", merchants: [{ tin: "51200503203" }] },
      desired,
    ).result,
    "FAIL",
  );
  assert.equal(
    posApiMerchantCheck({}, { ...desired, expectedMerchantTin: null }).result,
    "WAITING",
  );
});
test("device diagnostics cannot probe remote hosts or arbitrary local endpoints", () => {
  assert.equal(
    loopbackPosApiUrl("http://127.0.0.1:7080").pathname,
    "/rest/info",
  );
  for (const url of [
    "https://localhost:7080",
    "http://192.168.1.1",
    "http://localhost:7080/rest/receipt",
    "http://localhost:7080/?target=x",
    "http://user:secret@localhost:7080",
  ])
    assert.throws(() => loopbackPosApiUrl(url));
});
test("activation accepts only HTTPS bootstrap links for the neutral endpoint", () => {
  const input = parseDeviceEnrollmentInput(
    "https://api.example.com/api/pos/devices/enroll#ABCDEF0123456789ABCD",
  );
  assert.equal(input.apiUrl, "https://api.example.com/api");
  assert.equal(input.code, "ABCDEF0123456789ABCD");
  assert.throws(() =>
    parseDeviceEnrollmentInput(
      "https://api.example.com/api/pos/bridge/pair#ABCDEF0123456789ABCD",
    ),
  );
  assert.throws(() =>
    parseDeviceEnrollmentInput(
      "http://api.example.com/api/pos/devices/enroll#ABCDEF0123456789ABCD",
    ),
  );
});
test("signed reporting persists sequence before send and never manufactures printer/payment evidence", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mgl-device-test-"));
  const bodies: Record<string, unknown>[] = [];
  let deny = false;
  const secret = "ab".repeat(32);
  const server = http.createServer((req, res) => {
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      text += chunk;
    });
    req.on("end", () => {
      const request = JSON.parse(text) as { body: string; signature: string };
      assert.equal(
        request.signature,
        crypto.createHmac("sha256", secret).update(request.body).digest("hex"),
      );
      bodies.push(JSON.parse(request.body) as Record<string, unknown>);
      res.writeHead(deny ? 401 : 202, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          accepted: !deny,
          desiredConfig: { ...desired, ebarimtEnabled: false },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const credentials: DeviceCredentials = {
    enrollmentId: "enrollment-a",
    organizationId: "org",
    registerId: "register",
    deviceId: "a".repeat(32),
    generation: 1,
    secret,
    apiUrl: `http://127.0.0.1:${address.port}/api`,
    enrolledAt: new Date().toISOString(),
    enrolledBootAt: Date.now(),
    enrolledSoftwareVersion: "1.0.0",
    desiredConfig: { ...desired, ebarimtEnabled: false },
  };
  writeDevicePrivateJson(
    path.join(directory, "device-credentials.json"),
    credentials,
  );
  try {
    const reporter = new DeviceReporter(directory, credentials);
    assert.equal(await reporter.sendNow(), true);
    assert.equal(bodies[0].sequence, 1);
    const checks = bodies[0].checks as Array<{ kind: string; result: string }>;
    assert.deepEqual(
      checks.map((item) => item.kind),
      ["DEVICE_HEALTH", "STARTUP_VERIFIED", "PRINTER_READY"],
    );
    assert.equal(checks[1].result, "WAITING");
    assert.equal(
      await new DeviceReporter(directory, credentials).sendNow(),
      true,
    );
    assert.equal(bodies[1].sequence, 2);
    deny = true;
    assert.equal(await reporter.sendNow(), false);
    assert.equal(await reporter.sendNow(), false);
    assert.equal(bodies.length, 3);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("read-only Windows printer checks require both default printer and running spooler", async () => {
  assert.equal(
    (
      await readPrinterCheck("win32", async () =>
        JSON.stringify({
          spoolerRunning: true,
          defaultPrinterConfigured: true,
        }),
      )
    ).result,
    "PASS",
  );
  assert.equal(
    (
      await readPrinterCheck("win32", async () =>
        JSON.stringify({
          spoolerRunning: false,
          defaultPrinterConfigured: true,
        }),
      )
    ).result,
    "FAIL",
  );
  assert.equal(
    (
      await readPrinterCheck("win32", async () =>
        JSON.stringify({
          spoolerRunning: true,
          defaultPrinterConfigured: false,
        }),
      )
    ).result,
    "FAIL",
  );
  assert.equal(
    (
      await readPrinterCheck("win32", async () => {
        throw new Error("timeout");
      })
    ).result,
    "UNKNOWN",
  );
  assert.equal(
    (await readPrinterCheck("win32", async () => "invalid")).result,
    "UNKNOWN",
  );
  assert.equal(
    (
      await readPrinterCheck("linux", async () => {
        throw new Error("must not run");
      })
    ).result,
    "UNKNOWN",
  );
});
