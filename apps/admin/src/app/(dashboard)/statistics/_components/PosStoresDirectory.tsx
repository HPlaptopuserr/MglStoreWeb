"use client";

import Link from "next/link";
import { useState } from "react";
import { RefreshCw, Search, Store } from "lucide-react";
import { API } from "@/lib/api";
import { useAdminResource } from "@/lib/use-admin-resource";
import {
  dayOptions,
  money,
  windowLabel,
  type StatisticsWindow,
} from "./statistics-format";

interface PosStoreList {
  items: Array<{
    id: string;
    name: string;
    phone: string | null;
    address: string | null;
    saleCount: number;
    revenue: number;
    branchCount: number;
    registerCount: number;
    lastSaleAt: string;
  }>;
}

const count = (value: number) => value.toLocaleString("mn-MN");

export function PosStoresDirectory({
  initialDays,
}: {
  initialDays: StatisticsWindow;
}) {
  const [days, setDays] = useState(initialDays);
  const [query, setQuery] = useState("");
  const { data, loading, error, reload } = useAdminResource<PosStoreList>(
    `${API}/admin/statistics/pos-stores?days=${days}`,
  );
  const normalizedQuery = query.trim().toLowerCase();
  const rows = (data?.items ?? [])
    .map((store, index) => ({ ...store, rank: index + 1 }))
    .filter((store) =>
      [store.name, store.phone, store.address]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery),
    );

  return (
    <div className="space-y-4 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/statistics"
          className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          ← Статистик руу буцах
        </Link>
        <div
          role="group"
          aria-label="Борлуулалтын хугацаа"
          className="flex flex-wrap gap-2"
        >
          {dayOptions.map((option) => (
            <button
              type="button"
              key={option.value}
              aria-pressed={days === option.value}
              onClick={() => setDays(option.value)}
              className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-lime-600 ${days === option.value ? "bg-slate-950 text-white" : "border border-slate-200 bg-white text-slate-600 hover:bg-lime-50"}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <section
        aria-labelledby="pos-store-list-heading"
        className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1
              id="pos-store-list-heading"
              className="flex items-center gap-2 text-xl font-black text-slate-950"
            >
              <Store aria-hidden="true" className="h-5 w-5 text-emerald-600" />
              POS-оор борлуулалт хийсэн дэлгүүрүүд
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              {windowLabel(days)} · Цуцалсан, буцаасан борлуулалтыг хассан
            </p>
          </div>
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-lime-600 disabled:opacity-50"
          >
            <RefreshCw
              aria-hidden="true"
              className={`h-4 w-4 ${loading ? "motion-safe:animate-spin" : ""}`}
            />
            Шинэчлэх
          </button>
        </div>

        <div className="relative my-5">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Дэлгүүр хайх"
            placeholder="Дэлгүүр, утас, хаягаар хайх..."
            className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm text-slate-800 focus-visible:outline-2 focus-visible:outline-lime-600"
          />
        </div>

        <div aria-live="polite" aria-busy={loading}>
          {loading && (
            <p
              role="status"
              className="rounded-xl bg-slate-50 p-8 text-center text-sm text-slate-500"
            >
              Дэлгүүрүүдийг ачааллаж байна…
            </p>
          )}
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 p-4 text-sm text-red-700"
            >
              {error}
              <button
                type="button"
                onClick={reload}
                className="ml-3 font-bold underline"
              >
                Дахин оролдох
              </button>
            </div>
          )}
          {data && (
            <p className="mb-3 text-sm font-semibold text-slate-600">
              Нийт {count(rows.length)} дэлгүүр
            </p>
          )}
          {data && rows.length === 0 && (
            <p className="rounded-xl bg-slate-50 p-8 text-center text-sm text-slate-500">
              {normalizedQuery
                ? "Хайлтад тохирох дэлгүүр олдсонгүй."
                : "Сонгосон хугацаанд POS-оор борлуулалт хийсэн дэлгүүр алга."}
            </p>
          )}
          {rows.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500">
                  <tr>
                    <th scope="col" className="px-3 py-3 text-left">#</th>
                    <th scope="col" className="px-3 py-3 text-left">Дэлгүүр</th>
                    <th scope="col" className="px-3 py-3 text-left">Утас</th>
                    <th scope="col" className="px-3 py-3 text-right">Салбар</th>
                    <th scope="col" className="px-3 py-3 text-right">Касс</th>
                    <th scope="col" className="px-3 py-3 text-right">Борлуулалтын тоо</th>
                    <th scope="col" className="px-3 py-3 text-right">Орлого</th>
                    <th scope="col" className="px-3 py-3 text-right">Сүүлийн борлуулалт</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums text-slate-700">
                  {rows.map((store) => (
                    <tr key={store.id} className="group relative hover:bg-slate-50">
                      <td className="px-3 py-3 text-slate-500">{store.rank}</td>
                      <td className="max-w-72 px-3 py-3">
                        {/* The link's ::after covers the row, so the whole row opens the profile. */}
                        <Link
                          href={`/partners/${encodeURIComponent(store.id)}`}
                          title={store.name}
                          className="block truncate font-bold text-slate-950 after:absolute after:inset-0 group-hover:text-sky-700 group-hover:underline focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-sky-600"
                        >
                          {store.name}
                        </Link>
                        <p className="truncate text-xs text-slate-500" title={store.address ?? undefined}>
                          {store.address || "Хаяг бүртгэгдээгүй"}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">{store.phone || "—"}</td>
                      <td className="px-3 py-3 text-right">{count(store.branchCount)}</td>
                      <td className="px-3 py-3 text-right">{count(store.registerCount)}</td>
                      <td className="px-3 py-3 text-right">{count(store.saleCount)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-bold text-slate-950">
                        {money(store.revenue)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        {new Date(store.lastSaleAt).toLocaleString("mn-MN", {
                          timeZone: "Asia/Ulaanbaatar",
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
