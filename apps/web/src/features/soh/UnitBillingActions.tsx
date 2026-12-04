"use client";

import { useRef, useState, type FormEvent } from "react";
import { dateLabel, money } from "./format";
import { useSohRequest } from "./hooks";
import { Field, Notice, Status, ghost, primary, region, secondary } from "./ui";

export function OneOffInvoiceForm({ base, ids, onSaved }: {
  base: string;
  ids: string[];
  onSaved: () => void;
}) {
  const request = useSohRequest();
  const [form, setForm] = useState({ title: "", amount: "", dueDate: dateLabel(new Date()) });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const requestKey = useRef<{ body: string; key: string } | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const body = JSON.stringify({ ...form, householdIds: ids });
    if (requestKey.current?.body !== body) {
      requestKey.current = { body, key: globalThis.crypto?.randomUUID?.() ?? "" };
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { created } = await request<{ created: number }>(`${base}/charges`, {
        method: "POST",
        headers: requestKey.current.key ? { "Idempotency-Key": requestKey.current.key } : undefined,
        body,
      });
      setMessage(created ? `${created} нэхэмжлэл үүслээ.` : "Энэ нэхэмжлэл өмнө нь үүссэн.");
      setForm((current) => ({ ...current, title: "", amount: "" }));
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Нэхэмжлэл үүсгэж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-3 space-y-3" onSubmit={(event) => void save(event)}>
      <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
        <div className="sm:col-span-2">
          <Field label="Нэхэмжлэлийн нэр" maxLength={120} required value={form.title}
            onChange={(event) => setForm({ ...form, title: event.target.value })} />
        </div>
        <Field label="Тоот бүрийн дүн (₮)" required type="number" inputMode="decimal" min="0.01" step="0.01" max="999999999.99"
          value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
        <Field label="Төлөх хугацаа" required type="date" value={form.dueDate}
          onChange={(event) => setForm({ ...form, dueDate: event.target.value })} />
      </fieldset>
      {ids.length > 1 && form.amount && <p className="text-sm text-soh-muted">{ids.length} тоот · нийт {money(Number(form.amount) * ids.length)}</p>}
      <Status error={error} />
      {message && <Notice tone="success">{message}</Notice>}
      <button type="submit" className={primary} disabled={busy}>
        {busy ? "Үүсгэж байна…" : "Нэхэмжлэл үүсгэх"}
      </button>
    </form>
  );
}

export function BulkUnitActions({ base, ids, archived, usesAssociationFee, onSaved, onClear }: {
  base: string;
  ids: string[];
  archived: boolean;
  usesAssociationFee: boolean;
  onSaved: () => void;
  onClear: () => void;
}) {
  const request = useSohRequest();
  const [action, setAction] = useState("enable");
  const [fee, setFee] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const set = {
      enable: { isActive: true },
      disable: { isActive: false },
      fee: { monthlyFee: fee },
      archive: { archived: true },
      restore: { archived: false },
    }[archived ? "restore" : action];
    if (!set) return;
    setMessage("");
    setError("");
    setPending(true);
    try {
      const result = await request<{ updated: number; skipped: { reason: string }[] }>(`${base}/households/bulk`, {
        method: "PATCH", body: JSON.stringify({ ids, set }),
      });
      const noFee = result.skipped.filter((entry) => entry.reason === "no_fee").length;
      setMessage(`${result.updated} тоот шинэчлэгдлээ.${noFee ? ` ${noFee} тоотод сарын тариф оруулна уу.` : ""}${result.skipped.length > noFee ? ` ${result.skipped.length - noFee} тоот олдсонгүй.` : ""}`);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Тоотын бүртгэлийг шинэчилж чадсангүй.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={`${region} mt-4 space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-soh-ink">{ids.length} тоот сонгосон</p>
        <button type="button" onClick={onClear} className={ghost}>Сонголт арилгах</button>
      </div>
      <form onSubmit={(event) => void apply(event)} className="flex flex-wrap items-end gap-2">
        {!archived && (
          <label className="text-sm font-semibold text-soh-ink">
            Үйлдэл
            <select value={action} onChange={(event) => setAction(event.target.value)} className="mt-1 block min-h-10 rounded-xl border border-soh-line bg-white px-3">
              <option value="enable">Нэхэмжлэлд хамруулах</option>
              <option value="disable">Сарын нэхэмжлэлийг зогсоох</option>
              {!usesAssociationFee && <option value="fee">Сарын тариф өөрчлөх</option>}
              <option value="archive">Архивлах</option>
            </select>
          </label>
        )}
        {!archived && action === "fee" && (
          <Field label="Шинэ тариф (₮)" type="number" min="0" step="0.01" required value={fee} onChange={(event) => setFee(event.target.value)} />
        )}
        <button type="submit" className={secondary} disabled={pending}>
          {pending ? "Хадгалж байна…" : archived ? "Тоотуудыг сэргээх" : "Хэрэгжүүлэх"}
        </button>
      </form>
      {!archived && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-soh-primary">Нэг удаагийн нэхэмжлэл үүсгэх</summary>
          <OneOffInvoiceForm base={base} ids={ids} onSaved={onSaved} />
        </details>
      )}
      <Status error={error} />
      {message && <Notice tone="success">{message}</Notice>}
    </div>
  );
}
