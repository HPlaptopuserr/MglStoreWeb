"use client";

import { useState, type FormEvent } from "react";
import { useSohRequest } from "./hooks";
import { currentMonth, money, type Household } from "./types";
import { Field, Notice, Status, input, panel, primary } from "./ui";

const unitLabel = (household: Household) =>
  [household.building, household.entrance && `${household.entrance} орц`, `${household.unitNumber} тоот`]
    .filter(Boolean).join(" · ");

export function HistoricalBilling({
  associationId,
  dueDay,
  households,
  onSaved,
}: {
  associationId: string;
  dueDay: number;
  households: Household[];
  onSaved: (period: string) => void;
}) {
  const request = useSohRequest();
  const previousMonth = new Date(Date.parse(`${currentMonth()}-01T00:00:00Z`) - 86_400_000)
    .toISOString().slice(0, 7);
  const dateFor = (month: string) => `${month}-${String(dueDay).padStart(2, "0")}`;
  const [period, setPeriod] = useState(previousMonth);
  const [dueDate, setDueDate] = useState(() => dateFor(previousMonth));
  const [search, setSearch] = useState("");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const available = households.filter((household) => !household.archivedAt);
  const selected = available.filter((household) => Object.hasOwn(amounts, household.id));
  const terms = search.toLocaleLowerCase("mn").trim().split(/[\s/]+/).filter(Boolean);
  const matches = available.filter((household) => {
    const label = `${household.building} ${household.entrance} ${household.unitNumber} ${household.residentName}`
      .toLocaleLowerCase("mn");
    return terms.every((term) => label.includes(term));
  });
  const total = selected.reduce((sum, household) => sum + Math.round(Number(amounts[household.id]) * 100), 0) / 100;
  const [year, month] = period.split("-").map(Number);
  const lastDate = /^\d{4}-\d{2}$/.test(period) ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : undefined;

  function select(householdId: string) {
    setAmounts((current) => {
      const next = { ...current };
      if (Object.hasOwn(next, householdId)) delete next[householdId];
      else next[householdId] = "";
      return next;
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !selected.length) return;
    setPending(true);
    setError("");
    setMessage("");
    try {
      const { created, alreadyRecorded } = await request<{ created: number; alreadyRecorded: number }>(
        `/associations/${associationId}/billing/historical`,
        {
          method: "POST",
          body: JSON.stringify({
            period,
            dueDate,
            entries: selected.map(({ id }) => ({ householdId: id, amount: amounts[id] })),
          }),
        },
      );
      setMessage(`${created} тоотын өр хадгалагдлаа.${alreadyRecorded ? ` ${alreadyRecorded} тоот өмнө нь бүртгэгдсэн.` : ""}`);
      setAmounts({});
      onSaved(period);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Өрийн бичилт хадгалж чадсангүй.");
    } finally {
      setPending(false);
    }
  }

  return (
    <details className={panel}>
      <summary className="cursor-pointer font-bold text-soh-ink focus-visible:outline-2 focus-visible:outline-soh-primary">
        Өмнөх өр оруулах
      </summary>
      <form className="mt-4 space-y-4" onSubmit={(event) => void save(event)}>
        <fieldset className="space-y-4" disabled={pending}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Өрийн сар" type="month" required min="2000-01" max={previousMonth} value={period}
              onChange={(event) => {
                const month = event.target.value;
                setPeriod(month);
                setDueDate(month ? dateFor(month) : "");
              }} />
            <Field label="Төлөх хугацаа" type="date" required min={period ? `${period}-01` : undefined}
              max={lastDate} value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </div>
          <div>
            <label className="text-sm font-semibold text-soh-ink" htmlFor="historical-household-search">
              Айл сонгох
            </label>
            <input id="historical-household-search" type="search" className={`${input} mt-1 w-full`}
              placeholder="Байр, тоот, оршин суугчаар хайх" value={search}
              onChange={(event) => setSearch(event.target.value)} />
            <ul className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-soh-line">
              {matches.slice(0, 20).map((household) => (
                <li key={household.id} className="border-b border-soh-line last:border-0">
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                    <input type="checkbox" className="h-4 w-4 shrink-0 accent-soh-primary"
                      checked={Object.hasOwn(amounts, household.id)} onChange={() => select(household.id)} />
                    <span className="font-semibold">{unitLabel(household)}</span>
                    {household.residentName && <span className="text-soh-muted">{household.residentName}</span>}
                  </label>
                </li>
              ))}
              {!matches.length && <li className="px-3 py-2 text-sm text-soh-muted">Тоот олдсонгүй.</li>}
            </ul>
            {matches.length > 20 && <p className="mt-1 text-xs text-soh-muted">Эхний 20 тоот харагдаж байна. Хайлтаар нарийвчилна уу.</p>}
          </div>
          {selected.length > 0 && (
            <ul className="divide-y divide-soh-line rounded-xl border border-soh-line">
              {selected.map((household) => (
                <li key={household.id} className="grid items-end gap-2 px-3 py-2 sm:grid-cols-[1fr_12rem_auto]">
                  <p className="self-center text-sm">
                    <span className="block font-semibold">{unitLabel(household)}</span>
                    {household.residentName && <span className="text-soh-muted">{household.residentName}</span>}
                  </p>
                  <Field label="Өрийн дүн (₮)" aria-label={`${unitLabel(household)} · Өрийн дүн`} type="number"
                    inputMode="decimal" min="0.01" step="0.01" max="999999999.99" required
                    value={amounts[household.id]} onChange={(event) => {
                      const value = event.target.value;
                      setAmounts((current) => ({ ...current, [household.id]: value }));
                    }} />
                  <button type="button" className="min-h-10 text-sm font-semibold text-soh-primary"
                    aria-label={`${unitLabel(household)} хасах`} onClick={() => select(household.id)}>
                    Хасах
                  </button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <Status error={error} />
        {message && <Notice tone="success">{message}</Notice>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-semibold">{selected.length} тоот · Нийт {money(total)}</p>
          <button type="submit" className={primary} disabled={pending || !selected.length}>
            {pending ? "Хадгалж байна…" : "Өр хадгалах"}
          </button>
        </div>
      </form>
    </details>
  );
}
