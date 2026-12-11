import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { releaseCardTerminal } from "./card-payment-recovery";
import { PosApiError } from "./_pos-client";

afterEach(() => mock.restoreAll());
test("terminal release sends the scoped cashier confirmation without charging again", async () => {
  let calls = 0;
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    calls++;
    assert.ok(String(input).endsWith("/pos/payments/card/terminal-block/attempt/release"));
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      registerId: "register", credential: "test-only-password", confirmedTerminalClosedAndUnpaid: true,
    });
    assert.ok(init?.signal);
    return Response.json({ attemptId: "attempt" });
  });
  assert.deepEqual(await releaseCardTerminal("register", "attempt", "test-only-password"), { attemptId: "attempt" });
  assert.equal(calls, 1);
});
test("wrong credentials and changed bank results are shown without retrying release", async () => {
  let calls = 0;
  mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ message: "Кассын нэвтрэх нууц үг буруу байна." }, { status: 403 });
  });
  await assert.rejects(releaseCardTerminal("register", "attempt", "wrong-password"),
    (error: unknown) => error instanceof PosApiError && error.status === 403);
  assert.equal(calls, 1);
});
