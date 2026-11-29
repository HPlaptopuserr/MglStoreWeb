import assert from "node:assert/strict";
import test from "node:test";
import { deferCurrentCardCheckout } from "./defer-current-card-checkout";

test("an unresolved bank request remains attached until its checkout is saved", async () => {
  const events: string[] = [];
  let finishSave!: (record: { attemptId: string }) => void;
  const saving = new Promise<{ attemptId: string }>(resolve => { finishSave = resolve; });
  const result = deferCurrentCardCheckout({
    persist: () => saving,
    isCurrentCheckout: () => true,
    stopBrowserWait: () => { events.push("stop-browser-wait"); },
    detachCheckout: record => { events.push(`detach:${record.attemptId}`); },
  });
  assert.deepEqual(events, []);
  finishSave({ attemptId: "original-bank-request" });
  await result;
  assert.deepEqual(events, ["stop-browser-wait", "detach:original-bank-request"]);
});

test("failed persistence leaves the original cart and browser wait intact", async () => {
  const unexpected = () => { assert.fail("must retain the current checkout"); };
  await assert.rejects(deferCurrentCardCheckout({
    persist: async () => { throw new Error("offline"); },
    isCurrentCheckout: () => true,
    stopBrowserWait: unexpected,
    detachCheckout: unexpected,
  }), /offline/);
});

test("a late server response cannot detach another customer's checkout", async () => {
  const unexpected = () => { assert.fail("must leave the new checkout untouched"); };
  await deferCurrentCardCheckout({
    persist: async () => ({ attemptId: "original-bank-request" }),
    isCurrentCheckout: () => false,
    stopBrowserWait: unexpected,
    detachCheckout: unexpected,
  });
});
