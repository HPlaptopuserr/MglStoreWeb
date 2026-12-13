import assert from "node:assert/strict";
import test from "node:test";
import { archivePaidCardCheckout, canArchivePaidCardCheckout, canArchivePendingCardCheckout } from "./paid-card-checkout-archive";
import { checkoutRecoveryStorageKey, type QPayCheckoutRecovery } from "./qpay-checkout-recovery";
class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
const recovery: QPayCheckoutRecovery = {
  clientSaleId: "sale", registerId: "register", updatedAt: 10, qpayModal: null, loyaltyRedeemSession: null,
  cart: [{ productId: "product", name: "Product", qty: 1, stockQty: 10, unitPrice: 25100,
    baseUnitPrice: 25100, priceType: "UNIT", taxRate: 0, discountAmount: 0 }],
  paymentEntries: [{ id: "entry", method: "CARD", status: "confirmed", amount: 25100, attemptId: "missing" }],
  loyalty: { mode: "NONE", phone: "", lookupLoading: false, lookupError: "", found: false, balance: 0, earnRate: 0,
    membershipBadge: "NONE", redeemPoints: 0 },
};
const key = checkoutRecoveryStorageKey("org", "register");
const prepare = () => {
  const storage = new MemoryStorage();
  storage.setItem(key, JSON.stringify(recovery));
  return storage;
};

const run = (storage: Storage, archive: (snapshot: string) => Promise<{ archiveId: string }> = async () => ({ archiveId: "proof" })) =>
  archivePaidCardCheckout({ organizationId: "org", registerId: "register", clientSaleId: "sale", storage, archive });
test("paid card basket is backed up exactly before releasing the active slot", async () => {
  const storage = prepare();
  const original = storage.getItem(key);
  await run(storage, async snapshot => {
    assert.equal(snapshot, original);
    assert.equal(storage.getItem(key), original);
    return { archiveId: "proof" };
  });
  assert.equal(storage.getItem(key), null);
  assert.equal(storage.getItem(`${key}:archived:proof`), original);
  assert.equal(storage.getItem(`${key}:deferred:sale`), "1");
});
test("failed acknowledgement, concurrent updates and failed backups preserve the active payment", async () => {
  for (const archive of [async () => { throw new Error("offline"); }, async () => ({ archiveId: "" })]) {
    const storage = prepare();
    const original = storage.getItem(key);
    await assert.rejects(run(storage, archive));
    assert.equal(storage.getItem(key), original);
  }
  const storage = prepare();
  const newer = JSON.stringify({ ...recovery, updatedAt: 11 });
  await assert.rejects(run(storage, async () => { storage.setItem(key, newer); return { archiveId: "proof" }; }));
  assert.equal(storage.getItem(key), newer);
  const failingStorage = prepare();
  const original = failingStorage.getItem(key);
  const set = failingStorage.setItem.bind(failingStorage);
  failingStorage.setItem = (name, value) => { if (name.includes(":archived:")) throw new Error("full"); set(name, value); };
  await assert.rejects(run(failingStorage));
  assert.equal(failingStorage.getItem(key), original);
});
test("only confirmed card payments can be set aside", () => {
  assert.equal(canArchivePaidCardCheckout(recovery.paymentEntries), true);
  assert.equal(canArchivePaidCardCheckout([]), false);
  assert.equal(canArchivePaidCardCheckout([{ ...recovery.paymentEntries[0], status: "pending" }]), false);
  assert.equal(canArchivePaidCardCheckout([{ ...recovery.paymentEntries[0], method: "CASH" }]), false);
});

test("a single pending card can release its active slot only after server archival", async () => {
  const storage = prepare();
  const saved = { ...recovery, paymentEntries: [{ ...recovery.paymentEntries[0]!, status: "pending" as const }] };
  const original = JSON.stringify(saved);
  storage.setItem(key, original);
  assert.equal(canArchivePendingCardCheckout(saved.paymentEntries), true);
  assert.equal(canArchivePendingCardCheckout(recovery.paymentEntries), false);
  assert.equal(canArchivePendingCardCheckout([...saved.paymentEntries, ...saved.paymentEntries]), false);
  const input = { organizationId: "org", registerId: "register", clientSaleId: "sale", storage, pending: true };
  await assert.rejects(archivePaidCardCheckout({ ...input, archive: async () => { throw new Error("offline"); } }));
  assert.equal(storage.getItem(key), original);
  await archivePaidCardCheckout({ ...input, archive: async snapshot => {
    assert.equal(snapshot, original);
    return { archiveId: "pending-proof" };
  } });
  assert.equal(storage.getItem(key), null);
  assert.equal(storage.getItem(`${key}:archived:pending-proof`), original);
});
