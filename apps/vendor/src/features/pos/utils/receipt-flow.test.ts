import assert from "node:assert/strict";
import test from "node:test";
import { receiptAction } from "./receipt-flow";

const paid = { enabled: true, creditSale: false, alreadyIssued: false, recoveryPending: false };

test("a fresh paid sale asks for the buyer before issuing any eBarimt", () => {
  assert.equal(receiptAction(paid), "ASK_BUYER");
});

test("disabled eBarimt and credit sales skip buyer selection", () => {
  assert.equal(receiptAction({ ...paid, enabled: false }), "NONE");
  assert.equal(receiptAction({ ...paid, creditSale: true }), "NONE");
});

test("a recovered payment never asks again or creates a second receipt", () => {
  assert.equal(receiptAction({ ...paid, recoveryPending: true }), "RECOVER");
  assert.equal(receiptAction({ ...paid, alreadyIssued: true }), "NONE");
  assert.equal(receiptAction({ ...paid, alreadyIssued: true, recoveryPending: true }), "NONE");
});
