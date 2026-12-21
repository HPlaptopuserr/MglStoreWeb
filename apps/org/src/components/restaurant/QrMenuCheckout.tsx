import { useId } from "react";
import {
  ArrowRight,
  ChevronDown,
  Loader2,
  MapPin,
  Minus,
  Plus,
  Utensils,
} from "lucide-react";
import type { RestaurantQrFulfillment } from "@mgl/types";
import { money } from "@/lib/org-format";
import { QrMenuDialog } from "./QrMenuDialog";
import {
  QrMenuFulfillmentForm,
  type QrOrderDetails,
} from "./QrMenuFulfillment";
import styles from "./QrMenu.module.css";

export type QrCartLine = {
  id: string;
  name: string;
  price: number;
  qty: number;
  note: string;
  stockQty: number;
};

type Props = {
  cart: QrCartLine[];
  total: number;
  tableLabel?: string;
  deliveryOnly: boolean;
  details: QrOrderDetails;
  onDetails: (details: QrOrderDetails) => void;
  onQuantity: (lineId: string, delta: number) => void;
  onLineNote: (lineId: string, note: string) => void;
  onSubmit: (fulfillment: RestaurantQrFulfillment) => void;
  onClose: () => void;
  busy: boolean;
  orderingAvailable: boolean;
  error: string;
};

export function QrMenuCheckout({
  cart,
  total,
  tableLabel,
  deliveryOnly,
  details,
  onDetails,
  onQuantity,
  onLineNote,
  onSubmit,
  onClose,
  busy,
  orderingAvailable,
  error,
}: Props) {
  const id = useId();
  const delivery = details.mode === "DELIVERY";

  return (
    <QrMenuDialog
      title="Сагсаа нягтлах"
      subtitle={`${cart.reduce((count, line) => count + line.qty, 0)} бүтээгдэхүүн`}
      onClose={onClose}
      busy={busy}
      footer={
        <div className="space-y-2.5">
          {error && (
            <p
              role="alert"
              className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700"
            >
              {error}
            </p>
          )}
          <p className="flex items-start gap-2 text-sm leading-5 text-stone-600">
            {delivery ? (
              <MapPin
                size={16}
                className="mt-0.5 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <Utensils
                size={16}
                className="mt-0.5 shrink-0"
                aria-hidden="true"
              />
            )}
            <span className="line-clamp-2 [overflow-wrap:anywhere]">
              {delivery
                ? details.address.trim() || "Хүргэлтийн хаягаа оруулна уу"
                : `Ширээ ${tableLabel}`}
            </span>
          </p>
          <button
            type="submit"
            form={id}
            disabled={busy || !orderingAvailable || total <= 0}
            className={`${styles.primary} flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-4 text-sm font-bold`}
          >
            <span className="flex items-center gap-2">
              {busy ? (
                <Loader2
                  size={18}
                  className="motion-safe:animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <ArrowRight size={18} aria-hidden="true" />
              )}
              {busy ? "Түр хүлээнэ үү" : "Төлбөрт шилжих"}
            </span>
            <span className="tabular-nums">{money(total)}</span>
          </button>
        </div>
      }
    >
      <QrMenuFulfillmentForm
        id={id}
        deliveryOnly={deliveryOnly}
        details={details}
        onDetails={onDetails}
        onSubmit={onSubmit}
        busy={busy || !orderingAvailable}
      >
        <section
          aria-label="Сонгосон бүтээгдэхүүн"
          className="border-t border-stone-200 pt-4"
        >
          <h3 className="font-bold">Сонгосон бүтээгдэхүүн</h3>
          <ul className="divide-y divide-stone-100">
            {cart.map((line) => (
              <li key={line.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold">
                      {line.name}
                    </p>
                    <p className="mt-0.5 text-sm tabular-nums text-stone-600">
                      {money(line.price * line.qty)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center rounded-xl bg-stone-100">
                    <button
                      type="button"
                      onClick={() => onQuantity(line.id, -1)}
                      disabled={busy}
                      aria-label={`${line.name} хасах`}
                      className="grid size-11 place-items-center rounded-xl focus-visible:outline-2 disabled:opacity-40"
                    >
                      <Minus size={15} aria-hidden="true" />
                    </button>
                    <span className="min-w-4 text-center text-sm font-bold tabular-nums">
                      {line.qty}
                    </span>
                    <button
                      type="button"
                      onClick={() => onQuantity(line.id, 1)}
                      disabled={busy || line.qty >= line.stockQty}
                      aria-label={`${line.name} нэмэх`}
                      className="grid size-11 place-items-center rounded-xl focus-visible:outline-2 disabled:opacity-40"
                    >
                      <Plus size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <input
                  aria-label={`${line.name} нэмэлт хүсэлт`}
                  value={line.note}
                  disabled={busy}
                  onChange={(event) => onLineNote(line.id, event.target.value)}
                  placeholder="Энэ бүтээгдэхүүнд нэмэлт хүсэлт…"
                  className="mt-2 min-h-11 w-full rounded-lg bg-stone-50 px-3 text-base outline-none placeholder:text-sm placeholder:text-stone-500 focus:ring-2 focus:ring-[var(--red)]"
                />
              </li>
            ))}
          </ul>
          <details className="group mt-1 border-t border-stone-100">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-stone-700">
              Захиалгын нэмэлт хүсэлт{" "}
              <ChevronDown
                size={16}
                aria-hidden="true"
                className="group-open:rotate-180"
              />
            </summary>
            <textarea
              aria-label="Захиалгын нэмэлт хүсэлт"
              value={details.note}
              disabled={busy}
              onChange={(event) =>
                onDetails({ ...details, note: event.target.value })
              }
              rows={2}
              placeholder="Нэмэлт хүсэлтээ бичээрэй"
              className={`${styles.textField} mt-2`}
            />
          </details>
        </section>
      </QrMenuFulfillmentForm>
    </QrMenuDialog>
  );
}
