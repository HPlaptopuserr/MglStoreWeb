import type { LucideIcon } from "lucide-react";
import { money } from "./statistics-format";

export type FinancialBreakdownRow = {
  key: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  tone: string;
  amount: number;
  transactions: number;
};

export function FinancialBreakdownList({
  title,
  description,
  rows,
}: {
  title: string;
  description: string;
  rows: FinancialBreakdownRow[];
}) {
  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  return (
    <div className="rounded-2xl border border-slate-200 p-4 sm:p-5">
      <h4 className="text-base font-black text-slate-950">{title}</h4>
      <p className="mt-0.5 text-sm font-medium text-slate-500">{description}</p>
      <ul className="mt-4 space-y-5">
        {rows.map(({ icon: Icon, ...row }) => {
          const share =
            total > 0 ? Math.max(0, (row.amount / total) * 100) : 0;
          return (
            <li key={row.key} className="flex items-start gap-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white ${row.tone}`}
              >
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="text-sm font-black text-slate-950">
                    {row.label}
                  </p>
                  <p className="text-base font-black tabular-nums text-slate-950">
                    {money(row.amount)}
                  </p>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs font-semibold text-slate-500">
                  <p>{row.hint}</p>
                  <p className="tabular-nums">
                    {row.transactions.toLocaleString("en-US")} гүйлгээ ·{" "}
                    {share.toFixed(1)}%
                  </p>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full ${row.tone}`}
                    style={{ width: `${share}%` }}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
