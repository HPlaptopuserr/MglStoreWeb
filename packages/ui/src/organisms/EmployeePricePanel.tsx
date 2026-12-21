"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  applyRetailEmployeeQuote,
  employeePriceLabel,
  type CartLine,
  type RetailEmployeeQuote,
} from "@mgl/types";

interface Props {
  organizationId: string;
  registerId?: string;
  shiftId?: string;
  cart: CartLine[];
  disabled: boolean;
  request: <T>(
    path: string,
    options: { method: "POST"; body: unknown; signal: AbortSignal },
  ) => Promise<T>;
  onChange: (cart: CartLine[], saleId: string | null) => void;
  onBusyChange: (busy: boolean) => void;
}

export function EmployeePricePanel({
  organizationId,
  registerId,
  shiftId,
  cart,
  disabled,
  request,
  onChange,
  onBusyChange,
}: Props) {
  const id = useId();
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const employee = cart[0]?.employeePricing;
  const scope = JSON.stringify([
    organizationId,
    registerId,
    shiftId,
    cart.map((line) => [line.productId, line.qty, line.unitPrice]),
  ]);
  useEffect(() => {
    setError("");
    setBusy(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
      onBusyChange(false);
    };
  }, [scope, disabled, onBusyChange]);

  async function check() {
    if (
      disabled ||
      pending.current ||
      !registerId ||
      !shiftId ||
      !cart.length ||
      !/^\d{8}$/.test(phone)
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const quote = await request<RetailEmployeeQuote>(
        "/pos/employee-price-quotes",
        {
          method: "POST",
          signal: controller.signal,
          body: {
            organizationId,
            registerId,
            shiftId,
            phone,
            lines: cart.map(({ productId, qty }) => ({ productId, qty })),
          },
        },
      );
      if (!controller.signal.aborted) {
        onChange(applyRetailEmployeeQuote(cart, quote), quote.id);
        setPhone("");
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : "Ажилтны үнийг шалгаж чадсангүй.",
        );
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
        onBusyChange(false);
      }
    }
  }

  return (
    <section
      aria-label="Ажилтны үнэ"
      className="shrink-0 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-900"
    >
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="font-semibold">
          Ажилтны үнэ
        </label>
        {employee ? (
          <>
            <span role="status" className="flex-1 text-emerald-800">
              {employee.employeeName} ·{" "}
              {employeePriceLabel(employee.discountPercent)}
            </span>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange(applyRetailEmployeeQuote(cart, null), null)
              }
              className="min-h-9 rounded border px-2 disabled:opacity-50"
            >
              Салгах
            </button>
          </>
        ) : (
          <>
            <input
              id={id}
              inputMode="numeric"
              value={phone}
              maxLength={8}
              disabled={disabled || busy}
              aria-label="Ажилтны утасны дугаар"
              placeholder="Утасны 8 орон"
              onChange={(event) => {
                setPhone(event.target.value.replace(/\D/g, ""));
                setError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void check();
                }
              }}
              className="h-9 min-w-24 flex-1 rounded border px-2"
            />
            <button
              type="button"
              disabled={
                disabled ||
                busy ||
                !shiftId ||
                !registerId ||
                !cart.length ||
                phone.length !== 8
              }
              onClick={() => void check()}
              className="min-h-9 rounded bg-emerald-800 px-3 font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Шалгаж байна…" : "Шалгах"}
            </button>
          </>
        )}
      </div>
      {employee && (
        <p className="mt-1 text-slate-600">
          Сагсыг засах бол ажилтны үнийг салгана уу.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1 text-rose-700">
          {error}
        </p>
      )}
    </section>
  );
}
