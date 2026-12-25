"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { SupplyUnit } from "@mgl/types";
import { unitLabels } from "./supply-categories";
import type { ReceiptDraft } from "./supply-draft";

type Props = {
  receipts: ReceiptDraft[];
  unit: SupplyUnit;
  date: string;
  total: string;
  onChange: (receipts: ReceiptDraft[]) => void;
};

const input =
  "mt-1 min-h-10 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500";
const currency = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 2 });

function newReceipt(date: string): ReceiptDraft {
  return {
    id: crypto.randomUUID(),
    date,
    quantity: "",
    unitPrice: "",
    supplier: "",
  };
}

export function SupplyReceipts({
  receipts,
  unit,
  date,
  total,
  onChange,
}: Props) {
  // Opening a material only prepares an empty row. Its first edit starts the draft.
  const [entry, setEntry] = useState<ReceiptDraft | null>(
    () =>
      receipts.find((row) => !row.quantity || !row.unitPrice) ??
      (receipts.length < 100 ? newReceipt(date) : null),
  );
  const current = receipts.find((row) => row.id === entry?.id) ?? entry;
  const currentIndex = current ? receipts.indexOf(current) : -1;
  const history = receipts.filter((row) => row.id !== current?.id);

  const update = (row: ReceiptDraft, patch: Partial<ReceiptDraft>) => {
    const next = { ...row, ...patch };
    onChange(
      receipts.some((receipt) => receipt.id === row.id)
        ? receipts.map((receipt) => (receipt.id === row.id ? next : receipt))
        : [...receipts, next],
    );
  };
  const remove = (id: string) => {
    if (id === current?.id) setEntry(newReceipt(date));
    onChange(receipts.filter((row) => row.id !== id));
  };
  const fields = (row: ReceiptDraft, index: number) => {
    const amount = Number(row.quantity) * Number(row.unitPrice);
    const label = `Орлого ${index + 1}`;
    return (
      <div
        key={row.id}
        className="grid grid-cols-2 items-end gap-3 text-xs font-semibold text-slate-600 sm:grid-cols-4"
      >
        <label>
          Хэмжээ, {unitLabels[unit]}
          <input
            type="number"
            inputMode="decimal"
            aria-label={`${label}. Хэмжээ, ${unitLabels[unit]}`}
            min="0"
            step={unit === "pcs" ? 1 : "0.000001"}
            value={row.quantity}
            onChange={(event) => update(row, { quantity: event.target.value })}
            className={input}
          />
        </label>
        <label>
          Нэгж үнэ, ₮
          <input
            type="number"
            inputMode="decimal"
            aria-label={`${label}. Нэгж үнэ, ₮`}
            min="0"
            step="0.01"
            value={row.unitPrice}
            onChange={(event) => update(row, { unitPrice: event.target.value })}
            className={input}
          />
        </label>
        <label>
          Огноо
          <input
            type="date"
            aria-label={`${label}. Огноо`}
            value={row.date}
            onChange={(event) => update(row, { date: event.target.value })}
            className={input}
          />
        </label>
        <label>
          Нийлүүлэгч
          <input
            maxLength={160}
            aria-label={`${label}. Нийлүүлэгч`}
            placeholder="Сонголтоор"
            value={row.supplier}
            onChange={(event) => update(row, { supplier: event.target.value })}
            className={input}
          />
        </label>
        {receipts.some((receipt) => receipt.id === row.id) && (
          <div className="col-span-full flex items-center justify-between gap-2">
            <p className="text-sm tabular-nums text-slate-900">
              Нийт{" "}
              {row.quantity && row.unitPrice && Number.isFinite(amount)
                ? `${currency.format(amount)} ₮`
                : "—"}
            </p>
            <button
              type="button"
              aria-label={`${label} хасах`}
              onClick={() => remove(row.id)}
              className="inline-flex size-9 items-center justify-center rounded-md text-slate-500 hover:bg-rose-50 hover:text-rose-700"
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    );
  };
  return (
    <section aria-label="Орлого" className="space-y-3 p-5">
      {current &&
        fields(current, currentIndex < 0 ? receipts.length : currentIndex)}
      {receipts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-slate-500">
            Сарын авалт <strong className="ml-1 text-slate-900">{total}</strong>
          </p>
          {current?.quantity && current.unitPrice && receipts.length < 100 && (
            <button
              type="button"
              onClick={() => setEntry(newReceipt(date))}
              className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 font-semibold text-indigo-700 hover:bg-indigo-50"
            >
              <Plus className="size-4" aria-hidden="true" />
              Дараагийн орлого
            </button>
          )}
        </div>
      )}
      {history.length > 0 && (
        <details open={!current} className="rounded-lg border border-slate-200">
          <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold">
            Өмнөх орлого · {history.length}
          </summary>
          <div className="divide-y divide-slate-200 px-3">
            {history.map((row) => (
              <div key={row.id} className="py-3">
                {fields(row, receipts.indexOf(row))}
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
