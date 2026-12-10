import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import {
  chargeClientBridge,
  TERMINAL_NOT_READY_MESSAGE,
  createCardAttempt,
  preflightCardPayment,
} from "./card-terminal";
import { PosApiError } from "./_pos-client";
import { PAYMENT_OFFLINE_MESSAGE } from "./payment-capabilities";

const navigatorDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  if (navigatorDescriptor)
    Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
  else Reflect.deleteProperty(globalThis, "navigator");
});
function network(online: boolean) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { onLine: online },
  });
}
const notStarted = (error: unknown) =>
  error instanceof PosApiError && error.code === "CARD_PAYMENT_NOT_STARTED";

test("browser offline stops before API, local claim or authorization", async () => {
  network(false);
  let requests = 0;
  let claimed = false;
  mock.method(globalThis, "fetch", async () => {
    requests++;
    return Response.json({});
  });
  await assert.rejects(
    (async () => {
      await preflightCardPayment({ provider: "MINU_AGENT" });
      claimed = true;
      await createCardAttempt({ amount: 100 });
    })(),
    (error: unknown) =>
      notStarted(error) &&
      error instanceof Error &&
      error.message === PAYMENT_OFFLINE_MESSAGE,
  );
  assert.equal(claimed, false);
  assert.equal(requests, 0);
});

test("API unreachable is not called Internet offline and never reaches authorization", async () => {
  network(true);
  const methods: string[] = [];
  mock.method(
    globalThis,
    "fetch",
    async (_url: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || "GET");
      throw new TypeError("failed to fetch");
    },
  );
  await assert.rejects(
    preflightCardPayment({ provider: "MINU_AGENT" }),
    (error: unknown) =>
      notStarted(error) &&
      error instanceof Error &&
      error.message.includes("API-тай холбогдож чадсангүй") &&
      !error.message.includes("Интернет холболтгүй"),
  );
  assert.deepEqual(methods, ["GET"]);
});

test("an unplugged Android terminal stops before local claim even when the API is available", async () => {
  network(true);
  const calls: string[] = [];
  let claimed = false;
  mock.method(
    globalThis,
    "fetch",
    async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(String(url));
      assert.equal(init?.method || "GET", "GET");
      return String(url).endsWith("/health")
        ? Response.json({
            ok: false,
            provider: "android-pgw",
            message: "POS унтарсан",
          })
        : Response.json({ paymentRecoveryVersion: 1 });
    },
  );
  await assert.rejects(
    (async () => {
      await preflightCardPayment({
        provider: "ANDROID_PGW",
        bridgeUrl: "http://127.0.0.1:7420",
      });
      claimed = true;
    })(),
    notStarted,
  );
  assert.equal(claimed, false);
  assert.ok(calls[0].endsWith("/pos/payments/capabilities"));
  assert.equal(calls[1], "http://127.0.0.1:7420/health");
});

test("healthy Android preflight reads actual health before claim and authorization, without charging the bridge", async () => {
  network(true);
  const order: string[] = [];
  mock.method(
    globalThis,
    "fetch",
    async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith("/health")) {
        order.push("health");
        return Response.json({ ok: true, provider: "android-pgw" });
      }
      if (init?.method === "POST") {
        order.push("authorize");
        return Response.json({ attemptId: "attempt", status: "PENDING" });
      }
      order.push("API");
      return Response.json({ paymentRecoveryVersion: 1 });
    },
  );
  await preflightCardPayment({
    provider: "ANDROID_PGW",
    bridgeUrl: "http://127.0.0.1:7420/",
  });
  order.push("claim");
  await createCardAttempt({
    amount: 100,
    attemptId: "attempt",
    clientBridge: true,
    cardFlowVersion: 2,
  });
  assert.deepEqual(order, ["API", "health", "claim", "authorize"]);
});

test("caller cancellation aborts pending local health without authorizing", async () => {
  network(true);
  const controller = new AbortController();
  let localSignal: AbortSignal | null | undefined;
  mock.method(
    globalThis,
    "fetch",
    async (url: string | URL | Request, init?: RequestInit) => {
      if (!String(url).endsWith("/health"))
        return Response.json({ paymentRecoveryVersion: 1 });
      localSignal = init?.signal;
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    },
  );
  const request = preflightCardPayment({
    provider: "ANDROID_PGW",
    bridgeUrl: "http://127.0.0.1:7420",
    signal: controller.signal,
  });
  for (let i = 0; i < 20 && !localSignal; i++) await Promise.resolve();
  assert.ok(localSignal);
  controller.abort(new Error("cashier cancelled"));
  await assert.rejects(request, /cashier cancelled/);
  assert.equal(localSignal.aborted, true);
});

test("a terminal disconnect after preflight reaches the signed bridge decline without an unsigned health shortcut", async () => {
  network(true);
  const calls: string[] = [];
  const declined =
    '{"status":"DECLINED","message":"Terminal disconnected; payment not started"}';
  mock.method(
    globalThis,
    "fetch",
    async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url);
      calls.push(path);
      if (path.endsWith("/pos/payments/capabilities"))
        return Response.json({ paymentRecoveryVersion: 1 });
      if (path.endsWith("/health"))
        return Response.json({ ok: true, provider: "android-pgw" });
      if (path.endsWith("/capabilities"))
        return Response.json({
          ok: true,
          provider: "android-pgw",
          protocolVersion: 2,
          signingEnabled: true,
        });
      assert.ok(path.endsWith("/charge"));
      assert.equal(
        new Headers(init?.headers).get("x-mgl-bridge-signature"),
        "signed",
      );
      return new Response(declined, {
        headers: { "x-mgl-bridge-signature": "signed-decline-proof" },
      });
    },
  );
  await preflightCardPayment({
    provider: "ANDROID_PGW",
    bridgeUrl: "http://127.0.0.1:7420",
  });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { setTimeout, clearTimeout },
  });
  try {
    const result = await chargeClientBridge({
      bridgeUrl: "http://127.0.0.1:7420",
      attemptId: "attempt",
      terminalId: "terminal",
      amount: 100,
      requestSignature: "signed",
    });
    assert.equal(result.status, "DECLINED");
    assert.equal(result.bridgeResponse, declined);
    assert.equal(result.bridgeSignature, "signed-decline-proof");
    assert.equal(calls.filter((path) => path.endsWith("/health")).length, 1);
    assert.ok(calls.at(-1)?.endsWith("/charge"));
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

for (const code of ["CARD_PAYMENT_NOT_STARTED", "PAYMENT_NOT_STARTED"]) {
  test(`explicit ${code} never retries authorization despite its 503 HTTP status`, async () => {
    let calls = 0;
    mock.method(globalThis, "fetch", async () => {
      calls++;
      return Response.json({ message: "Not connected", code }, { status: 503 });
    });
    await assert.rejects(
      createCardAttempt({
        amount: 100,
        attemptId: "stable-attempt",
        cardFlowVersion: 2,
      }),
    );
    assert.equal(calls, 1);
  });
}

test("unreachable or timed-out local health shows a Mongolian terminal warning", async () => {
  network(true);
  mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    if (String(url).endsWith("/health"))
      throw new TypeError("Failed to fetch internal technical detail");
    return Response.json({ paymentRecoveryVersion: 1 });
  });
  await assert.rejects(
    preflightCardPayment({
      provider: "ANDROID_PGW",
      bridgeUrl: "http://127.0.0.1:7420",
    }),
    (error: unknown) =>
      notStarted(error) &&
      error instanceof Error &&
      error.message === TERMINAL_NOT_READY_MESSAGE,
  );
});

test("actual terminal health stops waiting at eight seconds before a claim or charge", async () => {
  network(true);
  mock.timers.enable({ apis: ["setTimeout"] });
  let started = false;
  mock.method(
    globalThis,
    "fetch",
    async (url: string | URL | Request, init?: RequestInit) => {
      if (!String(url).endsWith("/health"))
        return Response.json({ paymentRecoveryVersion: 1 });
      started = true;
      return await new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
    },
  );
  const request = preflightCardPayment({
    provider: "ANDROID_PGW",
    bridgeUrl: "http://127.0.0.1:7420",
  });
  for (let i = 0; i < 20 && !started; i++) await Promise.resolve();
  assert.equal(started, true);
  const rejected = assert.rejects(
    request,
    (error: unknown) =>
      notStarted(error) &&
      error instanceof Error &&
      error.message === TERMINAL_NOT_READY_MESSAGE,
  );
  mock.timers.tick(8_000);
  await rejected;
});

test("browser going offline during a read-only terminal check still stops before claim", async () => {
  network(true);
  mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    if (String(url).endsWith("/health")) {
      network(false);
      return Response.json({ ok: true, provider: "android-pgw" });
    }
    return Response.json({ paymentRecoveryVersion: 1 });
  });
  await assert.rejects(
    preflightCardPayment({
      provider: "ANDROID_PGW",
      bridgeUrl: "http://127.0.0.1:7420",
    }),
    (error: unknown) =>
      notStarted(error) &&
      error instanceof Error &&
      error.message === PAYMENT_OFFLINE_MESSAGE,
  );
});
