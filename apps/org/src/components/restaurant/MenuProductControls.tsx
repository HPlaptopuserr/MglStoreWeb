"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { Pause, Play, Trash2 } from "lucide-react";
import {
  changeRestaurantMenuProduct,
  type MenuProductAction,
} from "@/lib/restaurant-pos-api";

export type MenuProduct = { id: string; name: string; isActive: boolean };
export type MenuStatus = "selling" | "paused";
export type MenuActions = {
  pending: MenuProductAction | null;
  change: (product: MenuProduct, action: MenuProductAction) => Promise<void>;
};

const successMessage: Record<MenuProductAction, string> = {
  pause: "бүтээгдэхүүний борлуулалтыг түр зогсоолоо.",
  resume: "дахин худалдаанд гарлаа.",
  remove: "менюгээс хасагдлаа.",
};

export function useMenuProductActions<T extends MenuProduct>(
  setProducts: Dispatch<SetStateAction<T[]>>,
  onChanged: (message: string) => void,
): MenuActions {
  const [pending, setPending] = useState<MenuProductAction | null>(null);

  async function change(product: MenuProduct, action: MenuProductAction) {
    if (pending) return;
    setPending(action);
    try {
      await changeRestaurantMenuProduct(product.id, action);
      setProducts((current) =>
        action === "remove"
          ? current.filter((item) => item.id !== product.id)
          : current.map((item) =>
              item.id === product.id
                ? { ...item, isActive: action === "resume" }
                : item,
            ),
      );
      onChanged(`“${product.name}” ${successMessage[action]}`);
    } finally {
      setPending(null);
    }
  }

  return { pending, change };
}

export function MenuStatusFilter({
  products,
  value,
  onChange,
}: {
  products: MenuProduct[];
  value: MenuStatus;
  onChange: (status: MenuStatus) => void;
}) {
  const selling = products.filter((product) => product.isActive).length;
  return (
    <div
      role="group"
      aria-label="Борлуулалтын төлөв"
      className="flex flex-wrap gap-2"
    >
      {(["selling", "paused"] as const).map((status) => (
        <button
          key={status}
          type="button"
          aria-pressed={value === status}
          onClick={() => onChange(status)}
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
            value === status
              ? "border-slate-900 bg-slate-900 text-white"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          {status === "selling" ? "Худалдаанд" : "Түр зогсоосон"}
          <span className="tabular-nums">
            {status === "selling" ? selling : products.length - selling}
          </span>
        </button>
      ))}
    </div>
  );
}

export function MenuProductActions({
  product,
  actions,
  dirty,
  disabled,
}: {
  product: MenuProduct;
  actions: MenuActions;
  dirty: boolean;
  disabled?: boolean;
}) {
  const [error, setError] = useState("");
  const toggle = product.isActive ? "pause" : "resume";
  const label = product.isActive ? "Түр зогсоох" : "Дахин зарах";
  const Icon = product.isActive ? Pause : Play;
  const buttonStyle =
    "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 sm:min-h-8";

  async function apply(action: MenuProductAction) {
    const discard = dirty ? "\nХадгалаагүй өөрчлөлтүүд устах болно." : "";
    if (action === "remove") {
      if (
        !window.confirm(
          `“${product.name}” бүтээгдэхүүнийг меню болон жорын жагсаалтаас бүрмөсөн хасах уу?\nӨмнөх борлуулалт, орцын тооцоо хадгалагдана.${discard}`,
        )
      )
        return;
    } else if (
      dirty &&
      !window.confirm(
        `Хадгалаагүй өөрчлөлтөө орхиод “${label}” үйлдлийг хийх үү?`,
      )
    ) {
      return;
    }
    setError("");
    try {
      await actions.change(product, action);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Борлуулалтын төлөв шинэчлэгдсэнгүй.",
      );
    }
  }

  return (
    <div
      className="order-last flex w-full flex-wrap gap-2 sm:order-none sm:w-auto"
      aria-busy={actions.pending !== null}
    >
      <button
        type="button"
        disabled={disabled || actions.pending !== null}
        aria-label={`${product.name} · ${label}`}
        onClick={() => void apply(toggle)}
        className={`${buttonStyle} ${
          product.isActive
            ? "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
            : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
        }`}
      >
        <Icon className="size-3.5" aria-hidden="true" />
        {actions.pending === toggle ? "Хүлээнэ үү…" : label}
      </button>
      <button
        type="button"
        disabled={disabled || actions.pending !== null}
        aria-label={`${product.name} · Менюгээс хасах`}
        onClick={() => void apply("remove")}
        className={`${buttonStyle} border-rose-200 text-rose-700 hover:bg-rose-50`}
      >
        <Trash2 className="size-3.5" aria-hidden="true" />
        {actions.pending === "remove" ? "Хүлээнэ үү…" : "Менюгээс хасах"}
      </button>
      {error && (
        <p role="alert" className="w-full max-w-xs text-xs text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}
