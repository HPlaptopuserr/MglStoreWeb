"use client";
import { useState } from "react";
import { CheckCircle2, ChevronDown } from "lucide-react";
import { useSohLoad } from "./hooks";
import { dateLabel, money, type Charge, type Household } from "./types";
import { Badge, ChargeBadge, Status, panel, periodLabel, placeLabel, region } from "./ui";

type OutstandingHousehold = Pick<Household, "id" | "building" | "entrance" | "unitNumber" | "residentName"> & {
  current: string;
  previous: string;
  future: string;
  total: string;
  invoiceCount: number;
  overdueCount: number;
};

export type OutstandingReport = {
  households: OutstandingHousehold[];
  summary: { total: string; previous: string; future: string; overdueHouseholds: number };
};

type UnpaidCharge = Pick<Charge, "id" | "period" | "title" | "amount" | "dueAt" | "paidAt">;

export function OutstandingHouseholds({
  base,
  period,
  households,
  loading,
}: {
  base: string;
  period: string;
  households?: OutstandingHousehold[];
  loading: boolean;
}) {
  const [expandedList, setExpandedList] = useState(false);
  const visible = expandedList ? households : households?.slice(0, 6);

  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-soh-ink">Анхаарах айлууд</h2>
        {households && households.length > 6 && (
          <button
            type="button"
            aria-expanded={expandedList}
            onClick={() => setExpandedList((current) => !current)}
            className="min-h-9 rounded-lg px-2 text-sm font-semibold text-soh-primary hover:underline focus-visible:outline-soh-primary"
          >
            {expandedList ? "Хураах" : `Бүгдийг харах (${households.length})`}
          </button>
        )}
      </div>
      {loading && <Status loading />}
      {households?.length === 0 && (
        <p className="mt-4 flex items-center gap-2 text-sm text-soh-success">
          <CheckCircle2 size={16} aria-hidden="true" />
          Төлөгдөөгүй нэхэмжлэлтэй айл алга.
        </p>
      )}
      {visible && visible.length > 0 && (
        <ul className="mt-3 space-y-3">
          {visible.map((household) => (
            <li key={household.id}>
              <HouseholdOutstanding base={base} period={period} household={household} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HouseholdOutstanding({ base, period, household }: {
  base: string;
  period: string;
  household: OutstandingHousehold;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/balance overflow-hidden rounded-xl border border-soh-line"
    >
      <summary className="cursor-pointer list-none p-3 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-soh-primary sm:p-4 [&::-webkit-details-marker]:hidden">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block break-words text-sm font-bold text-soh-ink">{placeLabel(household)}</span>
            {household.residentName && <span className="mt-0.5 block break-words text-xs text-soh-muted">{household.residentName}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-2 text-right">
            <span>
              <span className="block text-xs text-soh-muted">Нийт үлдэгдэл</span>
              <span className="block font-extrabold tabular-nums text-soh-ink">{money(household.total)}</span>
            </span>
            <ChevronDown size={17} className="text-soh-primary group-open/balance:rotate-180" aria-hidden="true" />
          </span>
        </span>
        <span className="mt-3 grid grid-cols-2 gap-2 border-t border-soh-divider pt-3 text-sm">
          <span>
            <span className="block text-xs text-soh-muted">Энэ сарын үлдэгдэл</span>
            <span className="block font-semibold tabular-nums text-soh-ink">{money(household.current)}</span>
          </span>
          <span>
            <span className="block text-xs text-soh-muted">Өмнөх саруудын үлдэгдэл</span>
            <span className="block font-semibold tabular-nums text-soh-ink">{money(household.previous)}</span>
          </span>
          {Number(household.future) > 0 && (
            <span>
              <span className="block text-xs text-soh-muted">Ирэх саруудын үлдэгдэл</span>
              <span className="block font-semibold tabular-nums text-soh-ink">{money(household.future)}</span>
            </span>
          )}
        </span>
        <span className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-soh-muted">{household.invoiceCount} нэхэмжлэл төлөгдөөгүй</span>
          {household.overdueCount > 0 && <Badge tone="danger">{household.overdueCount} хугацаа хэтэрсэн</Badge>}
        </span>
      </summary>
      {open && (
        <OutstandingInvoices
          path={`${base}/outstanding/${encodeURIComponent(household.id)}`}
          period={period}
        />
      )}
    </details>
  );
}

function OutstandingInvoices({ path, period }: { path: string; period: string }) {
  const state = useSohLoad<{ charges: UnpaidCharge[] }>(path);
  return (
    <div className={`${region} mx-3 mb-3 sm:mx-4 sm:mb-4`}>
      <h3 className="mb-1 text-sm font-bold text-soh-ink">Төлөгдөөгүй нэхэмжлэлүүд</h3>
      <Status error={state.error} loading={state.loading} retry={state.refresh} />
      {state.data?.charges.length === 0 && <p className="text-sm text-soh-muted">Үлдэгдэлгүй.</p>}
      <ul className="divide-y divide-soh-line">
        {state.data?.charges.map((charge) => {
          const label = periodLabel(charge.period);
          return (
            <li key={charge.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
              <div>
                <p className="text-sm font-semibold text-soh-ink">
                  {charge.title || `${label.year} оны ${label.month}`}
                  {charge.period === period && <span className="ml-2 text-xs text-soh-primary">Энэ сар</span>}
                </p>
                <p className="text-xs text-soh-muted">Төлөх хугацаа · {dateLabel(charge.dueAt)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold tabular-nums text-soh-ink">{money(charge.amount)}</span>
                <ChargeBadge charge={charge} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
