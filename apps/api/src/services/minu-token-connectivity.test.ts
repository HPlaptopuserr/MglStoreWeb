import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getMinuAgentToken, MinuAgentAuthenticationError } from "./minu-pos-agent";

const context = () => ({ username: randomUUID(), password: "test-password", branchId: "branch", baseUrl: "https://minu.invalid" });

test("fresh Minu preflight bypasses a cached token and never sends a payment", async () => {
  const original = globalThis.fetch;
  const account = context();
  let calls = 0;
  globalThis.fetch = async input => {
    assert.equal(String(input), "https://minu.invalid/agent/login");
    return Response.json({ status: "000", entity: `token-${++calls}` });
  };
  try {
    assert.equal(await getMinuAgentToken(account), "token-1");
    assert.equal(await getMinuAgentToken(account), "token-1");
    assert.equal(calls, 1);
    assert.equal(await getMinuAgentToken(account, { forceRefresh: true, timeoutMs: 1000 }), "token-2");
    assert.equal(calls, 2);
    assert.equal(await getMinuAgentToken(account), "token-2");
  } finally { globalThis.fetch = original; }
});

test("simultaneous preflights share a login only for the exact provider account", async () => {
  const original = globalThis.fetch;
  const account = context();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 20));
    return Response.json({ status: "000", entity: `shared-token-${calls}` });
  };
  try {
    const tokens = await Promise.all([getMinuAgentToken(account, { forceRefresh: true }), getMinuAgentToken(account, { forceRefresh: true })]);
    assert.deepEqual(tokens, ["shared-token-1", "shared-token-1"]);
    assert.equal(calls, 1);
    await getMinuAgentToken({ ...account, username: randomUUID() }, { forceRefresh: true });
    assert.equal(calls, 2);
  } finally { globalThis.fetch = original; }
});

test("a shorter preflight deadline stays bounded when sharing a longer login", async () => {
  const original = globalThis.fetch;
  const account = context();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 80));
    return Response.json({ status: "000", entity: "late-token" });
  };
  try {
    const longer = getMinuAgentToken(account, { forceRefresh: true, timeoutMs: 1000 });
    await assert.rejects(getMinuAgentToken(account, { forceRefresh: true, timeoutMs: 10 }), (error: unknown) => error instanceof Error && error.name === "TimeoutError");
    assert.equal(await longer, "late-token");
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});

test("failed fresh login does not fall back to a cached token and permits a clean retry", async () => {
  const original = globalThis.fetch;
  const account = context();
  let fail = false;
  globalThis.fetch = async () => {
    if (fail) return new Response("Forbidden", { status: 403 });
    return Response.json({ status: "000", entity: "valid-token" });
  };
  try {
    await getMinuAgentToken(account);
    fail = true;
    await assert.rejects(getMinuAgentToken(account, { forceRefresh: true, timeoutMs: 1000 }), MinuAgentAuthenticationError);
    fail = false;
    assert.equal(await getMinuAgentToken(account, { forceRefresh: true, timeoutMs: 1000 }), "valid-token");
  } finally { globalThis.fetch = original; }
});
