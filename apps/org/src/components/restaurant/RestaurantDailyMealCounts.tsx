"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Utensils } from "lucide-react";
import { RestaurantMealCompanyLink } from "./RestaurantMealCompanyLink";
import {
  getRestaurantDailyMealCounts,
  type RestaurantDailyMealCounts as DailyCounts,
} from "@/lib/restaurant-pos-api";

function todayKey() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function RestaurantDailyMealCounts({
  organizationId,
  onContractUpdated,
}: {
  organizationId: string;
  onContractUpdated: () => void;
}) {
  const [date, setDate] = useState(todayKey);
  const [report, setReport] = useState<DailyCounts | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!organizationId || !date) {
      setReport(null);
      setLoading(false);
      return;
    }
    let active = true;
    let controller: AbortController | undefined;
    setReport(null);
    const load = async () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      setLoading(true);
      try {
        const next = await getRestaurantDailyMealCounts(
          organizationId,
          date,
          request.signal,
        );
        if (!active || request.signal.aborted) return;
        setReport(next);
        setError("");
      } catch (failure) {
        if (!active || request.signal.aborted) return;
        setError(
          failure instanceof Error
            ? failure.message
            : "Хоолны тоог ачаалж чадсангүй.",
        );
      } finally {
        if (active && !request.signal.aborted) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [organizationId, date, revision]);

  const companies =
    report?.companies.filter(
      (company, index, all) =>
        !company.companyId ||
        all.findIndex((item) => item.companyId === company.companyId) === index,
    ) ?? [];

  return (
    <section
      className="mt-6 overflow-hidden rounded-[24px] border border-slate-200 bg-white shadow-sm"
      aria-labelledby="daily-meals-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-700">
            <Utensils className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <h2
              id="daily-meals-heading"
              className="text-lg font-black text-slate-900"
            >
              Бэлтгэх хоолны тоо
            </h2>
            <p className="mt-1 text-xs font-semibold text-slate-500">
              Ирц бүртгүүлсэн ажилчдын сонголт · 30 секунд тутам шинэчлэгдэнэ
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="daily-meals-date">
            Хоолны огноо
          </label>
          <input
            id="daily-meals-date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="h-11 rounded-xl border border-slate-200 px-3 text-sm font-semibold"
          />
          <button
            type="button"
            aria-label="Хоолны тоог шинэчлэх"
            disabled={loading}
            onClick={() => setRevision((value) => value + 1)}
            className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 text-slate-600 disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="p-5 sm:p-6">
        {error && (
          <p
            role="alert"
            className="mb-4 rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700"
          >
            {error} Дахин шинэчилнэ үү.
          </p>
        )}
        {report && (
          <div className="mb-5 flex items-baseline gap-3 rounded-2xl bg-emerald-50 px-5 py-4">
            <strong className="text-4xl font-black tracking-tight text-emerald-800">
              {report.totalEating}
            </strong>
            <span className="text-sm font-bold text-emerald-800">
              хүний хоол бэлтгэнэ
            </span>
          </div>
        )}
        {loading && !report ? (
          <p role="status" className="py-6 text-center text-sm text-slate-500">
            Хоолны тоог ачаалж байна…
          </p>
        ) : !date ? (
          <p className="text-sm text-slate-500">Огноо сонгоно уу.</p>
        ) : report && companies.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
            Энэ өдөр идэвхтэй гэрээт байгууллага алга.
          </p>
        ) : report ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">
                {report.date} өдрийн хоолны сонголт компаниар
              </caption>
              <thead>
                <tr className="border-b border-slate-100 text-xs text-slate-500">
                  <th scope="col" className="pb-3 font-bold">
                    Компани
                  </th>
                  <th scope="col" className="px-4 pb-3 text-right font-bold">
                    Иднэ
                  </th>
                  <th scope="col" className="pb-3 text-right font-bold">
                    Идэхгүй
                  </th>
                </tr>
              </thead>
              <tbody>
                {companies.map((company) => (
                  <tr
                    key={company.contractId}
                    className="border-b border-slate-100 last:border-0"
                  >
                    <th scope="row" className="py-4 font-bold text-slate-800">
                      {company.companyName}
                      <span className="mt-1 block text-xs font-medium text-slate-400">
                        {company.registerNo || "Регистр оруулаагүй"}
                      </span>
                      {!company.linked && (
                        <span className="mt-1 block text-xs font-semibold text-amber-700">
                          Компанийн регистртэй холбогдоогүй
                        </span>
                      )}
                      {!company.linked && (
                        <RestaurantMealCompanyLink
                          contractId={company.contractId}
                          registerNo={company.registerNo}
                          onSaved={() => {
                            setRevision((value) => value + 1);
                            onContractUpdated();
                          }}
                        />
                      )}
                    </th>
                    <td className="px-4 py-4 text-right text-lg font-black text-emerald-700">
                      {company.linked ? company.eating : "—"}
                    </td>
                    <td className="py-4 text-right font-semibold text-slate-500">
                      {company.linked ? company.notEating : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="mt-4 text-xs leading-5 text-slate-400">
          Гэрээт байгууллагын регистр ажилчдын компанийн регистртэй таарсан үед
          тоо харагдана. Хариулаагүй ажилчдыг хоолны тоонд оруулахгүй.
        </p>
      </div>
    </section>
  );
}
