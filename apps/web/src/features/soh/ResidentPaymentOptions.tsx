import { CheckCircle2 } from "lucide-react";
import { currentMonth, money, type ResidentHousehold } from "./types";
import { chargeState, placeLabel } from "./ui";

export function ResidentPaymentOptions({
  household,
  pending,
  onPay,
  onPayBalance,
}: {
  household: ResidentHousehold;
  pending: string;
  onPay: (id: string) => void;
  onPayBalance: (householdId: string, chargeIds: string[]) => void;
}) {
  const unpaid = household.charges.filter((charge) => !charge.paidAt);
  const total = unpaid.reduce((cents, charge) => cents + Math.round(Number(charge.amount) * 100), 0) / 100;
  const period = currentMonth();
  const current = unpaid.find((charge) => charge.period === period && charge.kind !== "one_off");
  const overdue = unpaid.filter((charge) => chargeState(charge).overdue).length;
  const balanceKey = `balance-${household.id}`;

  return (
    <section className="rounded-[28px] bg-gradient-to-br from-soh-navy to-soh-navy-light p-5 text-white shadow-sm">
      <header>
        <h2 className="break-words text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">
          {placeLabel(household)}
        </h2>
        <p className="mt-1.5 break-words text-sm font-semibold leading-snug text-soh-primary-100 sm:text-base">
          {household.association.organization.name}
        </p>
      </header>
      <dl className="mt-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-white/20 pt-3">
        <dt className="text-sm text-soh-primary-100">Нийт төлөх үлдэгдэл</dt>
        <dd className="whitespace-nowrap text-lg font-bold tabular-nums">{money(total)}</dd>
      </dl>
      {unpaid.length === 0 ? (
        <p className="mt-4 flex items-center gap-2 text-sm font-semibold text-soh-success-soft">
          <CheckCircle2 size={18} aria-hidden="true" /> Төлөх нэхэмжлэл алга.
        </p>
      ) : (
        <>
          {overdue > 0 && (
            <p className="mt-4 inline-flex rounded-full bg-soh-danger px-3 py-1 text-xs font-bold">
              {overdue} нэхэмжлэлийн хугацаа хэтэрсэн
            </p>
          )}
          <div className="mt-4 space-y-2">
            {current && (
              <button
                type="button"
                disabled={Boolean(pending)}
                onClick={() => onPay(current.id)}
                className="flex min-h-[52px] w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-2xl bg-white px-4 py-2.5 text-left text-sm font-extrabold text-soh-navy focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
              >
                <span>{pending === current.id ? "Бэлтгэж байна…" : "Энэ сарыг төлөх"}</span>
                <span className="tabular-nums">{money(current.amount)}</span>
              </button>
            )}
            {(unpaid.length > 1 || !current) && (
              <button
                type="button"
                disabled={Boolean(pending)}
                onClick={() => unpaid.length === 1 ? onPay(unpaid[0].id) : onPayBalance(household.id, unpaid.map(({ id }) => id))}
                className="flex min-h-[52px] w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-2xl border border-white/35 bg-white/10 px-4 py-2.5 text-left text-sm font-extrabold text-white hover:bg-white/15 focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
              >
                <span>
                  {pending === balanceKey || (!current && unpaid.length === 1 && pending === unpaid[0].id)
                    ? "Бэлтгэж байна…"
                    : "Нийт үлдэгдэл төлөх"}
                  <span className="block text-xs font-semibold text-soh-primary-100">{unpaid.length} нэхэмжлэл · нэг QR</span>
                </span>
                <span className="tabular-nums">{money(total)}</span>
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
