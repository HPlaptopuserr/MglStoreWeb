import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { money, type Charge } from "./types";
import { primary } from "./ui";

export function ChargeBreakdown({ charge }: { charge: Charge }) {
  const items = charge.serviceItems ?? [];
  return (
    <>
      {items.length ? (
        <dl className="divide-y divide-slate-200/80 text-sm">
          {items.map((item) => (
            <div key={item.name} className="flex justify-between gap-3 py-2.5">
              <dt className="min-w-0 break-words text-slate-700">{item.name}</dt>
              <dd className="shrink-0 font-semibold tabular-nums text-slate-900">{money(item.amount)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 pt-3 font-bold text-slate-900">
            <dt>Нийт</dt>
            <dd className="shrink-0 tabular-nums">{money(charge.amount)}</dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-slate-600">Энэ нэхэмжлэлд үйлчилгээний задаргаа бүртгэгдээгүй байна.</p>
      )}
    </>
  );
}

export function ResidentInvoice({
  charge,
  summary,
  summaryClass,
  pending,
  onPay,
}: {
  charge: Charge;
  summary: ReactNode;
  summaryClass: string;
  pending: string;
  onPay: (id: string) => void;
}) {
  return (
    <details className="group/invoice">
      <summary className={`${summaryClass} cursor-pointer list-none focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-soh-primary [&::-webkit-details-marker]:hidden`}>
        {summary}
        <ChevronRight size={18} className="shrink-0 text-soh-primary group-open/invoice:rotate-90" aria-hidden="true" />
      </summary>
      <div className="border-t border-slate-100 bg-soh-canvas px-5 py-4 sm:px-6">
        <p className="mb-1.5 text-sm font-bold text-slate-900">Үйлчилгээний задаргаа</p>
        <ChargeBreakdown charge={charge} />
        {!charge.paidAt && (
          <button type="button" disabled={Boolean(pending)} onClick={() => onPay(charge.id)} className={`${primary} mt-4 w-full sm:w-auto`}>
            {pending === charge.id ? "Бэлтгэж байна…" : "Төлөх"}
          </button>
        )}
      </div>
    </details>
  );
}
