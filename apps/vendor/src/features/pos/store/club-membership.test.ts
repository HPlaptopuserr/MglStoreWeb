import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MGL_CLUB_POS_TIERS,
  type CartLine,
  type MglClubPosMembership,
} from "@mgl/types";
import { initialPosState, posReducer as vendorReducer } from "./pos.store";
import { posReducer as standaloneReducer } from "../../../../../pos/src/features/pos/store/pos.store";
import { calculateCartTotal } from "../utils/calculate-cart-total";
import { isCartLine } from "../utils/cart-line-validation";

const line: CartLine = {
  productId: "product",
  name: "Product",
  unitPrice: 100_000,
  baseUnitPrice: 100_000,
  priceType: "UNIT",
  stockQty: 10,
  qty: 1,
  taxRate: 10,
  discountAmount: 0,
};
const member: MglClubPosMembership = {
  phone: "99112233",
  name: "Member",
  tier: "GOLD",
  expiresAt: "2027-01-01T00:00:00Z",
};

for (const [portal, posReducer] of [
  ["vendor", vendorReducer],
  ["standalone", standaloneReducer],
] as const) {
  test(`${portal}: all three tiers calculate the expected 100,000 tugrik total`, () => {
    for (const tier of ["GOLD", "TIER_2", "TIER_3"] as const) {
      let state = posReducer(initialPosState, {
        type: "add-line",
        payload: line,
      });
      state = posReducer(state, {
        type: "set-club-membership",
        payload: { ...member, tier },
      });
      assert.equal(
        calculateCartTotal(state.cart).grandTotal,
        100_000 - MGL_CLUB_POS_TIERS[tier].percent * 1000,
      );
    }
  });
  test(`${portal}: new products, price changes and weighted quantities keep the selected benefit`, () => {
    let state = posReducer(initialPosState, {
      type: "add-line",
      payload: line,
    });
    state = posReducer(state, { type: "set-club-membership", payload: member });
    state = posReducer(state, {
      type: "add-line",
      payload: {
        ...line,
        productId: "weighted",
        measureUnit: "kg",
        qty: 0.125,
      },
    });
    assert.equal(state.cart[1]?.clubMembership?.phone, member.phone);
    assert.equal(calculateCartTotal(state.cart).grandTotal, 84_375);
    state = posReducer(state, {
      type: "set-price",
      payload: {
        productId: line.productId,
        priceType: "UNIT",
        unitPrice: 80_000,
      },
    });
    assert.equal(state.cart[0]?.discountAmount, 20_000);
    assert.equal(calculateCartTotal(state.cart).grandTotal, 69_375);
  });
  test(`${portal}: removing membership and clearing the cart cannot leak benefits to the next customer`, () => {
    let state = posReducer(initialPosState, {
      type: "add-line",
      payload: line,
    });
    state = posReducer(state, { type: "set-club-membership", payload: member });
    state = posReducer(state, { type: "set-club-membership", payload: null });
    assert.equal(state.cart[0]?.clubMembership, undefined);
    assert.equal(state.cart[0]?.discountAmount, 0);
    state = posReducer(state, { type: "set-club-membership", payload: member });
    state = posReducer(state, { type: "clear-cart" });
    state = posReducer(state, { type: "add-line", payload: line });
    assert.equal(state.cart[0]?.clubMembership, undefined);
    assert.equal(calculateCartTotal(state.cart).grandTotal, 100_000);
  });
  test(`${portal}: cart recovery preserves membership and rejects malformed membership data`, () => {
    const cart = [{ ...line, clubMembership: member, discountAmount: 25_000 }];
    const state = posReducer(initialPosState, {
      type: "restore-cart",
      payload: cart,
    });
    assert.deepEqual(state.cart, cart);
    assert.equal(isCartLine(cart[0]), true);
    assert.equal(
      isCartLine({ ...line, clubMembership: { ...member, tier: "INVALID" } }),
      false,
    );
  });
}
