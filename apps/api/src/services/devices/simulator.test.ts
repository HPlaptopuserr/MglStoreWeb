import assert from "node:assert/strict";
import test from "node:test";
import {
  DeviceError,
  parseDeviceCommand,
  type DeviceCommand,
} from "./contracts";
import { createDemoDevices, DeviceSimulator } from "./simulator";

const time = Date.parse("2026-11-20T00:00:00Z");
function command(overrides: Partial<DeviceCommand> = {}): DeviceCommand {
  return {
    id: "command-1",
    organizationId: "demo-org",
    deviceId: "powerbank",
    slotId: "1",
    action: "DISPENSE",
    expectedItemId: "powerbank-item",
    expiresAt: new Date(time + 60000).toISOString(),
    ...overrides,
  };
}
const create = () => new DeviceSimulator(createDemoDevices(time), () => time);
const code = (expected: DeviceError["code"]) => (error: unknown) =>
  error instanceof DeviceError && error.code === expected;

test("concurrent identical retries dispense exactly once", async () => {
  const simulator = create();
  const results = await Promise.all(
    Array.from({ length: 8 }, () =>
      simulator.execute(
        command({ deviceId: "vending", expectedItemId: "vending-item" }),
      ),
    ),
  );
  assert.ok(results.every((result) => result.status === "SUCCEEDED"));
  assert.equal((await simulator.snapshot("vending")).slots[0].quantity, 2);
});
test("command ID cannot be reused for a different slot or organization", async () => {
  const simulator = create();
  await simulator.execute(command());
  await assert.rejects(
    simulator.execute(command({ slotId: "2" })),
    code("COMMAND_CONFLICT"),
  );
  await assert.rejects(
    simulator.execute(command({ organizationId: "other" })),
    code("SCOPE_MISMATCH"),
  );
});
test("retry after command expiry recovers original result", async () => {
  let now = time;
  const simulator = new DeviceSimulator(createDemoDevices(time), () => now);
  const original = await simulator.execute(command());
  now += 120000;
  assert.deepEqual(await simulator.execute(command()), original);
});
for (const scenario of ["OFFLINE", "JAMMED"] as const)
  test(`${scenario} rejects without reducing inventory`, async () => {
    const simulator = create();
    simulator.setScenario("powerbank", scenario);
    const result = await simulator.execute(command());
    assert.equal(result.status, "REJECTED");
    if (result.status === "REJECTED") assert.equal(result.reason, scenario);
    assert.equal((await simulator.snapshot("powerbank")).slots[0].quantity, 1);
  });
test("expired commands never actuate hardware", async () => {
  const simulator = create();
  const result = await simulator.execute(
    command({ expiresAt: new Date(time).toISOString() }),
  );
  assert.equal(result.status, "REJECTED");
  if (result.status === "REJECTED") assert.equal(result.reason, "EXPIRED");
  assert.equal((await simulator.snapshot("powerbank")).slots[0].quantity, 1);
});
test("lost acknowledgement reconciles actual dispense without executing again", async () => {
  const simulator = create();
  simulator.setScenario("powerbank", "RESPONSE_LOST");
  assert.equal((await simulator.execute(command())).status, "UNKNOWN");
  assert.equal((await simulator.execute(command())).status, "UNKNOWN");
  assert.equal((await simulator.lookup("command-1"))?.status, "SUCCEEDED");
  assert.equal((await simulator.snapshot("powerbank")).slots[0].quantity, 0);
});
test("competing commands cannot consume the same powerbank", async () => {
  const simulator = create();
  const results = await Promise.all([
    simulator.execute(command()),
    simulator.execute(command({ id: "command-2" })),
  ]);
  assert.deepEqual(
    results.map((result) => result.status),
    ["SUCCEEDED", "REJECTED"],
  );
});
test("stale item selection never dispenses a replacement item", async () => {
  const simulator = create();
  const result = await simulator.execute(
    command({ expectedItemId: "old-asset" }),
  );
  assert.equal(result.status, "REJECTED");
  if (result.status === "REJECTED") assert.equal(result.reason, "ITEM_CHANGED");
});
test("locker door events do not imply item collection", async () => {
  const simulator = create();
  const result = await simulator.execute(
    command({
      deviceId: "locker",
      expectedItemId: "locker-item",
      action: "OPEN_DOOR",
    }),
  );
  assert.equal(result.status, "SUCCEEDED");
  if (result.status === "SUCCEEDED")
    assert.equal(result.evidence, "DOOR_OPENED");
  assert.equal((await simulator.snapshot("locker")).slots[0].quantity, 1);
  assert.equal(simulator.closeDoor("locker", "1").type, "DOOR_CLOSED");
  assert.equal((await simulator.snapshot("locker")).slots[0].quantity, 1);
});
test("device kind restricts supported actions", async () => {
  await assert.rejects(
    create().execute(command({ action: "OPEN_DOOR" })),
    code("INVALID_ACTION"),
  );
});
test("powerbank can return to another station with idempotent return events", async () => {
  const devices = createDemoDevices(time);
  devices.push({
    ...structuredClone(devices[0]),
    id: "powerbank-other",
    slots: [{ id: "2", itemId: null, quantity: 0, doorOpen: false }],
  });
  const simulator = new DeviceSimulator(devices, () => time);
  await simulator.execute(command());
  const event = simulator.returnPowerbank(
    "return-1",
    "powerbank-other",
    "2",
    "powerbank-item",
  );
  assert.deepEqual(
    simulator.returnPowerbank(
      "return-1",
      "powerbank-other",
      "2",
      "powerbank-item",
    ),
    event,
  );
  assert.equal(
    (await simulator.snapshot("powerbank-other")).slots[0].quantity,
    1,
  );
  assert.throws(
    () =>
      simulator.returnPowerbank("return-2", "powerbank", "1", "powerbank-item"),
    code("INVALID_INPUT"),
  );
});
test("unknown assets and returns across organizations are rejected", async () => {
  const devices = createDemoDevices(time);
  devices.push({
    ...structuredClone(devices[0]),
    id: "other-org-station",
    organizationId: "other",
  });
  const simulator = new DeviceSimulator(devices, () => time);
  await simulator.execute(command());
  assert.throws(
    () => simulator.returnPowerbank("return-1", "powerbank", "2", "unknown"),
    code("INVALID_INPUT"),
  );
  assert.throws(
    () =>
      simulator.returnPowerbank(
        "return-2",
        "other-org-station",
        "2",
        "powerbank-item",
      ),
    code("INVALID_INPUT"),
  );
});
test("event ID reuse with changed parameters is rejected", async () => {
  const simulator = create();
  await simulator.execute(command());
  simulator.returnPowerbank("return-1", "powerbank", "2", "powerbank-item");
  assert.throws(
    () =>
      simulator.returnPowerbank("return-1", "powerbank", "1", "powerbank-item"),
    code("COMMAND_CONFLICT"),
  );
});
test("snapshots and results cannot mutate simulator state", async () => {
  const simulator = create();
  const snapshot = await simulator.snapshot("powerbank");
  snapshot.slots[0].quantity = 999;
  assert.equal((await simulator.snapshot("powerbank")).slots[0].quantity, 1);
  const result = await simulator.execute(command());
  result.commandId = "tampered";
  assert.equal((await simulator.lookup("command-1"))?.commandId, "command-1");
});
test("offline snapshots keep their last observation time", async () => {
  const simulator = new DeviceSimulator(
    createDemoDevices(time),
    () => time + 10000,
  );
  simulator.setScenario("powerbank", "OFFLINE");
  const snapshot = await simulator.snapshot("powerbank");
  assert.equal(snapshot.online, false);
  assert.equal(snapshot.observedAt, new Date(time).toISOString());
});
test("disconnect preserves the most recent successful observation", async () => {
  let now = time;
  const simulator = new DeviceSimulator(createDemoDevices(time), () => now);
  now += 10000;
  await simulator.snapshot("powerbank");
  simulator.setScenario("powerbank", "OFFLINE");
  now += 10000;
  assert.equal(
    (await simulator.snapshot("powerbank")).observedAt,
    new Date(time + 10000).toISOString(),
  );
});
test("malformed command payloads are rejected at the boundary", () => {
  for (const value of [
    null,
    [],
    {},
    command({ id: "../escape" }),
    command({ expiresAt: "tomorrow" }),
    command({ expiresAt: "2026-02-30T00:00:00Z" }),
    { ...command(), action: "RESET" },
  ])
    assert.throws(() => parseDeviceCommand(value), code("INVALID_INPUT"));
});
