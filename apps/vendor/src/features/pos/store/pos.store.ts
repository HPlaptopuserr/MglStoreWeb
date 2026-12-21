import type { CartLine, PosProduct } from "../types/pos.types";
import { POS_WEIGHT_STEP_KG, roundPosQuantity } from "@mgl/types";
import { mglClubPosUnitDiscount, type MglClubPosMembership } from "@mgl/types";

export type PosState = {
  branchId: string;
  shiftId: string;
  products: PosProduct[];
  cart: CartLine[];
  lastError: string | null;
};

export const initialPosState: PosState = {
  branchId: "",
  shiftId: "",
  products: [],
  cart: [],
  lastError: null,
};

export type PosAction =
  | { type: "set-club-membership"; payload: MglClubPosMembership | null }
  | { type: "set-branch"; payload: string }
  | { type: "set-shift"; payload: string }
  | { type: "set-products"; payload: PosProduct[] }
  | { type: "add-line"; payload: CartLine }
  | { type: "remove-line"; payload: string }
  | { type: "set-qty"; payload: { productId: string; qty: number } }
  | {
      type: "set-price";
      payload: {
        productId: string;
        priceType: CartLine["priceType"];
        unitPrice: number;
      };
    }
  | { type: "clear-cart" }
  | { type: "restore-cart"; payload: CartLine[] }
  | { type: "set-error"; payload: string | null };

function reducePosState(state: PosState, action: PosAction): PosState {
  switch (action.type) {
    case "set-branch":
      return { ...state, branchId: action.payload };
    case "set-shift":
      return { ...state, shiftId: action.payload };
    case "set-products":
      return { ...state, products: action.payload };
    case "add-line": {
      if (action.payload.stockQty <= 0) {
        return { ...state, lastError: "Нөөц дууссан бараа байна" };
      }

      const existing = state.cart.find(
        (line) => line.productId === action.payload.productId,
      );
      if (existing) {
        const maxQty = Math.max(0, action.payload.stockQty);
        const nextQty = Math.min(
          roundPosQuantity(
            existing.qty + action.payload.qty,
            existing.measureUnit,
          ),
          maxQty,
        );

        if (nextQty <= existing.qty) {
          return {
            ...state,
            lastError: `"${existing.name}" барааны нөөц хүрэлцэхгүй`,
          };
        }

        return {
          ...state,
          lastError: null,
          cart: state.cart.map((line) =>
            line.productId === action.payload.productId
              ? { ...line, qty: nextQty, stockQty: maxQty }
              : line,
          ),
        };
      }
      return {
        ...state,
        lastError: null,
        cart: [...state.cart, action.payload],
      };
    }
    case "remove-line":
      return {
        ...state,
        cart: state.cart.filter((line) => line.productId !== action.payload),
      };
    case "set-qty":
      return {
        ...state,
        lastError: null,
        cart: state.cart
          .map((line) => {
            if (line.productId !== action.payload.productId) return line;

            const maxQty = Math.max(0, line.stockQty);
            const minimumQty =
              line.measureUnit === "kg" ? POS_WEIGHT_STEP_KG : 1;
            if (maxQty === 0) {
              return { ...line, qty: 0 };
            }

            return {
              ...line,
              qty: Math.min(
                Math.max(
                  minimumQty,
                  roundPosQuantity(action.payload.qty, line.measureUnit),
                ),
                maxQty,
              ),
            };
          })
          .filter((line) => line.qty > 0),
      };
    case "set-price":
      return {
        ...state,
        lastError: null,
        cart: state.cart.map((line) =>
          line.productId === action.payload.productId
            ? {
                ...line,
                priceType: action.payload.priceType,
                unitPrice: action.payload.unitPrice,
              }
            : line,
        ),
      };
    case "clear-cart":
      return { ...state, cart: [] };
    case "restore-cart":
      return { ...state, cart: action.payload, lastError: null };
    case "set-error":
      return { ...state, lastError: action.payload };
    default:
      return state;
  }
}

export function posReducer(state: PosState, action: PosAction): PosState {
  if (state.cart[0]?.employeePricing && ["add-line", "remove-line", "set-qty", "set-price", "set-club-membership"].includes(action.type)) {
    return { ...state, lastError: "Сагсыг засахын өмнө ажилтны үнийг салгана уу." };
  }
  if (action.type === "set-club-membership") {
    return { ...state, cart: state.cart.map(({ clubMembership: _previous, ...line }) => ({
      ...line,
      ...(action.payload ? { clubMembership: action.payload } : {}),
      discountAmount: action.payload ? mglClubPosUnitDiscount(line.unitPrice, action.payload.tier) : 0,
    })) };
  }
  const next = reducePosState(state, action);
  const membership = next.cart.find(line => line.clubMembership)?.clubMembership;
  if (!membership) return next;
  return { ...next, cart: next.cart.map(line => ({
    ...line, clubMembership: membership,
    discountAmount: mglClubPosUnitDiscount(line.unitPrice, membership.tier),
  })) };
}
