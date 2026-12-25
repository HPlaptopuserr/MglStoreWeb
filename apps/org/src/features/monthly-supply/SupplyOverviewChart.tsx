"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  SUPPLY_UNITS,
  type MaterialSupplySummary,
  type SupplyUnit,
} from "@mgl/types";

const units: Record<SupplyUnit, string> = { kg: "кг", l: "л", pcs: "ширхэг" };
const number = (value: number) =>
  new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 6 }).format(value);
const pageSize = 5;
type Props = {
  rows: Array<MaterialSupplySummary | null>;
  valid: boolean;
};

export function SupplyOverviewChart({ rows, valid }: Props) {
  const [chosenUnit, setChosenUnit] = useState<SupplyUnit>("kg");
  const [chosenMaterial, setChosenMaterial] = useState("");
  const [page, setPage] = useState(0);
  const complete = rows.filter(
    (row): row is MaterialSupplySummary => row !== null,
  );
  const availableUnits = SUPPLY_UNITS.filter((unit) =>
    complete.some((row) => row.unit === unit),
  );
  const unit = availableUnits.includes(chosenUnit)
    ? chosenUnit
    : (availableUnits[0] ?? "kg");
  const matching = complete.filter((row) => row.unit === unit);
  const selected = matching.some((row) => row.id === chosenMaterial)
    ? chosenMaterial
    : "";
  const lastPage = Math.max(0, Math.ceil(matching.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = selected
    ? matching.filter((row) => row.id === selected)
    : matching.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const negativeCount = matching.filter(
    (row) => row.remainingQuantity < 0,
  ).length;

  return (
    <section aria-label="Хангамжийн хөдөлгөөний график" className="bg-white">
      {valid && matching.length > 0 && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="flex max-w-full flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Графикийн хэмжих нэгж"
              className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-1"
            >
              {availableUnits.map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={unit === value}
                  onClick={() => {
                    setChosenUnit(value);
                    setChosenMaterial("");
                    setPage(0);
                  }}
                  className={`min-h-8 min-w-10 rounded px-3 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${unit === value ? "bg-white text-indigo-700 shadow-sm" : "text-slate-500 hover:text-slate-900"}`}
                >
                  {units[value]}
                </button>
              ))}
            </div>
            <select
              aria-label="Графикт харуулах материал"
              className="min-h-10 max-w-full rounded-md border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              value={selected}
              onChange={(event) => {
                setChosenMaterial(event.target.value);
                setPage(0);
              }}
            >
              <option value="">Бүх материал ({matching.length})</option>
              {matching.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-4 text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-2 rounded-sm bg-indigo-500"
              />
              Зарцуулсан
            </span>
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-2 rounded-sm bg-emerald-200"
              />
              Үлдэгдэл
            </span>
          </div>
        </header>
      )}
      {!valid ? (
        <p
          role="status"
          className="px-5 py-10 text-center text-sm text-slate-500"
        >
          Дутуу мөрүүдээ бөглөнө үү.
        </p>
      ) : !visible.length ? (
        <p className="px-5 py-10 text-center text-sm text-slate-500">
          Энэ ангилалд түүхий эд алга.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm sm:table-fixed">
              <caption className="sr-only">
                Материалын нийт нөөц, зарцуулалт, үлдэгдэл ({units[unit]})
              </caption>
              <colgroup className="hidden sm:table-column-group">
                <col className="w-[24%]" />
                <col className="w-[31%]" />
                <col className="w-[15%]" />
                <col className="w-[15%]" />
                <col className="w-[15%]" />
              </colgroup>
              <thead className="border-y border-slate-100 bg-slate-50/80 text-[11px] font-medium text-slate-500">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left sm:px-5">
                    Материал
                  </th>
                  <th
                    scope="col"
                    className="hidden px-4 py-2 text-left sm:table-cell"
                  >
                    Ашиглалт
                  </th>
                  <th
                    scope="col"
                    className="hidden px-4 py-2 text-right sm:table-cell"
                  >
                    Нийт нөөц, {units[unit]}
                  </th>
                  <th scope="col" className="px-2 py-2 text-right sm:px-4">
                    Зарцуулсан
                  </th>
                  <th scope="col" className="px-3 py-2 text-right sm:px-5">
                    Үлдэгдэл
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visible.map((row) => {
                  const available =
                    row.openingQuantity +
                    row.receivedQuantity +
                    (row.adjustedQuantity ?? 0);
                  const percent =
                    available > 0 ? (row.usedQuantity / available) * 100 : null;
                  const overdrawn = row.remainingQuantity < 0;
                  const width = overdrawn
                    ? 100
                    : Math.min(100, Math.max(0, percent ?? 0));
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/50">
                      <th
                        scope="row"
                        className="break-words px-3 py-2 text-left text-xs font-semibold text-slate-800 sm:px-5"
                      >
                        <span className="block sm:truncate" title={row.name}>
                          {row.name || "Түүхий эд"}
                        </span>
                        <span className="mt-1 block text-[10px] font-normal text-slate-500 sm:hidden">
                          Нийт {number(available)} {units[unit]}
                        </span>
                        <span
                          aria-hidden="true"
                          className="mt-1 block h-1.5 overflow-hidden rounded-full bg-emerald-100 sm:hidden"
                        >
                          <span
                            className={`block h-full ${overdrawn ? "bg-rose-500" : "bg-indigo-500"}`}
                            style={{ width: `${width}%` }}
                          />
                        </span>
                      </th>
                      <td className="hidden px-4 py-2 sm:table-cell">
                        <div
                          role="img"
                          aria-label={`${row.name}: нийт ${number(available)} ${units[unit]}, зарцуулсан ${number(row.usedQuantity)}, үлдсэн ${number(row.remainingQuantity)}`}
                        >
                          <div
                            className={`h-2 overflow-hidden rounded-full ${available > 0 ? "bg-emerald-100" : "bg-slate-100"}`}
                          >
                            <div
                              className={`h-full rounded-full ${overdrawn ? "bg-rose-500" : "bg-indigo-500"}`}
                              style={{ width: `${width}%` }}
                            />
                          </div>
                          <p
                            className={`mt-1.5 text-[10px] tabular-nums ${overdrawn ? "text-rose-600" : "text-slate-400"}`}
                          >
                            {percent === null
                              ? overdrawn
                                ? "Орлогоос давсан зарцуулалт"
                                : "Хөдөлгөөнгүй"
                              : `${new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 2 }).format(percent)}% зарцуулсан`}
                          </p>
                        </div>
                      </td>
                      <td className="hidden px-4 py-2 text-right text-xs tabular-nums text-slate-600 sm:table-cell">
                        {number(available)}
                      </td>
                      <td className="px-2 py-2 text-right text-xs tabular-nums text-indigo-600 sm:px-4">
                        {number(row.usedQuantity)}
                      </td>
                      <td
                        className={`px-3 py-2 text-right text-xs font-bold tabular-nums sm:px-5 ${overdrawn ? "text-rose-600" : "text-slate-900"}`}
                      >
                        {number(row.remainingQuantity)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <footer className="flex min-h-15 shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 px-5 py-3">
            <p aria-live="polite" className="text-[11px] text-slate-500">
              {selected
                ? "Сонгосон материал"
                : `${currentPage * pageSize + 1}–${Math.min((currentPage + 1) * pageSize, matching.length)} / ${matching.length} материал`}
              {negativeCount > 0 && (
                <span className="ml-3 font-medium text-rose-600">
                  {negativeCount} материал сөрөг үлдэгдэлтэй
                </span>
              )}
            </p>
            {!selected && lastPage > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Өмнөх материалууд"
                  disabled={currentPage === 0}
                  onClick={() => setPage(currentPage - 1)}
                  className="flex size-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <span className="text-[11px] tabular-nums text-slate-500">
                  {currentPage + 1} / {lastPage + 1}
                </span>
                <button
                  type="button"
                  aria-label="Дараах материалууд"
                  disabled={currentPage === lastPage}
                  onClick={() => setPage(currentPage + 1)}
                  className="flex size-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ChevronRight className="size-4" />
                </button>
              </div>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
