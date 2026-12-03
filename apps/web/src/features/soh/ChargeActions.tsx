"use client";

import { useState, type FormEvent } from "react";
import { dateLabel, money } from "./format";
import { useSohRequest } from "./hooks";
import type { Charge } from "./types";
import { Field, Status, ghost, primary, region, secondary } from "./ui";

type Action = "manual-payment" | "void";

export function ChargeActions({ base, charge, onChanged }: {
  base: string;
  charge: Pick<Charge, "id" | "amount" | "paidAt" | "voidedAt">;
  onChanged: () => void;
}) {
  const request = useSohRequest();
  const [action, setAction] = useState<Action | null>(null);
  const [date, setDate] = useState(() => dateLabel(new Date()));
  const [method, setMethod] = useState("cash");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  if (charge.paidAt || charge.voidedAt) return null;

  function choose(next: Action | null) {
    setAction(next);
    setNote("");
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || pending) return;
    setError("");
    setPending(true);
    try {
      await request(`${base}/charges/${charge.id}/${action}`, {
        method: "POST",
        body: JSON.stringify(action === "void" ? { reason: note } : { paidAt: date, method, note }),
      });
      choose(null);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Нэхэмжлэл шинэчлэхэд алдаа гарлаа.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-1">
      <div className="flex flex-wrap gap-x-1">
        <button type="button" className={ghost} onClick={() => choose("manual-payment")} disabled={pending}>Гараар төлсөн</button>
        <button type="button" className={ghost} onClick={() => choose("void")} disabled={pending}>Хүчингүй болгох</button>
      </div>
      {action && (
        <form onSubmit={(event) => void save(event)} className={`${region} mt-2 space-y-3 text-left`}>
          <p className="text-sm font-bold">{action === "void" ? "Нэхэмжлэлийг хүчингүй болгох" : "Гар төлбөр бүртгэх"} · {money(charge.amount)}</p>
          {action === "manual-payment" && (
            <>
              <label className="block text-sm font-semibold">
                Төлбөрийн хэлбэр
                <select className="mt-1 block w-full rounded-xl border border-soh-line bg-white p-2" value={method}
                  onChange={(event) => setMethod(event.target.value)} disabled={pending}>
                  <option value="cash">Бэлэн</option><option value="transfer">Дансаар</option>
                </select>
              </label>
              <Field label="Төлсөн огноо" type="date" required max={dateLabel(new Date())} value={date}
                disabled={pending} onChange={(event) => setDate(event.target.value)} />
            </>
          )}
          <Field label={action === "void" ? "Шалтгаан" : "Төлбөрийн тэмдэглэл"} required maxLength={500}
            value={note} disabled={pending} onChange={(event) => setNote(event.target.value)} />
          <Status error={error} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={() => choose(null)} disabled={pending}>Буцах</button>
            <button className={primary} disabled={pending}>{pending ? "Хадгалж байна…" : "Батлах"}</button>
          </div>
        </form>
      )}
    </div>
  );
}
