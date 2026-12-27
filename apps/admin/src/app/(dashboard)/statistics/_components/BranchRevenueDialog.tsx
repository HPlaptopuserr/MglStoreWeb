"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import type { StatisticsInsights } from "@/lib/statistics-api";
import { money, windowLabel } from "./statistics-format";
import { StatisticsDialog } from "./StatisticsDialog";

const count = (value: number) => value.toLocaleString("mn-MN");

/** `branches` must already be sorted by revenue, highest first. */
export function BranchRevenueDialog({
  branches,
  windowDays,
  onDismiss,
}: {
  branches: StatisticsInsights["topBranches"];
  windowDays: StatisticsInsights["windowDays"];
  onDismiss: () => void;
}) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const totalRevenue = branches.reduce((sum, item) => sum + item.revenue, 0);
  const rows = branches
    .map((item, index) => ({
      ...item,
      rank: index + 1,
      share: totalRevenue > 0 ? (item.revenue / totalRevenue) * 100 : 0,
    }))
    .filter((item) =>
      [item.name, item.organizationName, item.address]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery),
    );

  return (
    <StatisticsDialog
      eyebrow={windowLabel(windowDays)}
      title="Орлоготой бүх дэлгүүр"
      onDismiss={onDismiss}
    >
      <div className="space-y-4 p-4 sm:p-6">
        <div className="grid gap-3 sm:grid-cols-3">
          <Total label="Дэлгүүр" value={count(branches.length)} />
          <Total label="Нийт орлого" value={money(totalRevenue)} />
          <Total
            label="Нийт гүйлгээ"
            value={count(branches.reduce((sum, item) => sum + item.orders, 0))}
          />
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Дэлгүүр хайх"
            placeholder="Дэлгүүр, байгууллага, хаягаар хайх..."
            className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-lime-300 focus:bg-white focus:ring-2 focus:ring-lime-100"
          />
        </div>

        {rows.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-4 text-sm font-bold text-slate-500">
            Хайлтад тохирох дэлгүүр олдсонгүй.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-slate-50 text-xs font-black uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-3 text-left">#</th>
                  <th className="px-3 py-3 text-left">Дэлгүүр</th>
                  <th className="px-3 py-3 text-right">Орлого</th>
                  <th className="px-3 py-3 text-right">Хувь</th>
                  <th className="px-3 py-3 text-right">POS</th>
                  <th className="px-3 py-3 text-right">Online</th>
                  <th className="px-3 py-3 text-right">Дундаж сагс</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-semibold tabular-nums text-slate-700">
                {rows.map((item) => (
                  <tr key={item.branchId} className="hover:bg-slate-50">
                    <td className="px-3 py-3 font-black text-slate-500">
                      {item.rank}
                    </td>
                    <td className="max-w-64 px-3 py-3">
                      <p className="truncate font-black text-slate-950">
                        {item.name}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {item.organizationName || "Байгууллагагүй"}
                      </p>
                      <p
                        className="truncate text-xs text-slate-400"
                        title={item.address}
                      >
                        {item.address || "Хаяг бүртгэгдээгүй"}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-black text-slate-950">
                      {money(item.revenue)}
                    </td>
                    <td className="px-3 py-3 text-right text-emerald-700">
                      {item.share.toFixed(1)}%
                    </td>
                    <td className="px-3 py-3 text-right">
                      {count(item.posSales)}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {count(item.onlineOrders)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      {money(item.avgTicket)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </StatisticsDialog>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-4 py-3">
      <p className="text-xs font-black uppercase text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-black text-slate-950">{value}</p>
    </div>
  );
}
