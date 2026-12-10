import assert from "node:assert/strict";
import test from "node:test";
import { fetchRegisterConfig } from "./register";

test("fresh register configuration forwards the caller's bounded abort signal", async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  let observed: AbortSignal | null | undefined;
  globalThis.fetch = async (_url, init) => {
    observed = init?.signal;
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    });
  };
  try {
    const request = fetchRegisterConfig("register", controller.signal);
    assert.equal(observed, controller.signal);
    controller.abort();
    await assert.rejects(
      request,
      (error: unknown) => error instanceof Error && error.name === "AbortError",
    );
  } finally {
    globalThis.fetch = original;
  }
});
