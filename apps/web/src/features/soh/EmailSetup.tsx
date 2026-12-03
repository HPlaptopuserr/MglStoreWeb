"use client";
import { useState, type FormEvent } from "react";
import { MailCheck, Pencil } from "lucide-react";
import { useSohRequest } from "./hooks";
import type { EmailProfile } from "./types";
import { Field, Notice, Status, Steps, panel, primary, secondary } from "./ui";
export function EmailSetup({
  profile,
  onVerified,
  onCancel,
}: {
  profile: EmailProfile;
  onVerified: () => void;
  /** Баталгаажсан имэйлээ солих үед буцах боломж. */
  onCancel?: () => void;
}) {
  const request = useSohRequest();
  const [email, setEmail] = useState(profile.email || "");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      if (sent) {
        await request("/email/verify", {
          method: "POST",
          body: JSON.stringify({ code }),
        });
        onVerified();
      } else {
        await request("/email/code", {
          method: "POST",
          body: JSON.stringify({ email }),
        });
        setSent(true);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Имэйл баталгаажуулахад алдаа гарлаа.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <section className={`${panel} mx-auto max-w-lg`}>
      <div className="flex items-start gap-4">
        <span className="rounded-2xl bg-soh-primary-soft p-3 text-soh-primary">
          <MailCheck className="h-7 w-7" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-xl font-bold text-slate-900">Имэйлээ холбоё</h2>
          <p className="mt-1 text-sm leading-6 text-slate-500">
            Төлбөрөө харах, айлтайгаа холбогдохын өмнө имэйл хаягаа
            баталгаажуулна. Сар бүрийн төлбөрийн сануулга энэ хаягаар ирнэ.
          </p>
        </div>
      </div>
      {/* Continuity: 2 алхамыг шугамаар холбоно */}
      <div className="mt-6">
        <Steps items={["Имэйл оруулах", "Код баталгаажуулах"]} current={sent ? 1 : 0} />
      </div>
      <form onSubmit={submit} className="mt-6 space-y-4">
        {sent ? (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-inset ring-slate-200/70">
            <div className="min-w-0">
              <p className="text-xs text-slate-500">Код илгээсэн хаяг</p>
              <p className="truncate text-sm font-semibold text-slate-900">{email}</p>
            </div>
            <button
              type="button"
              disabled={pending}
              className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-soh-primary hover:underline disabled:opacity-50"
              onClick={() => {
                setSent(false);
                setCode("");
              }}
            >
              <Pencil size={14} />
              Солих
            </button>
          </div>
        ) : (
          <Field
            label="Имэйл хаяг"
            type="email"
            autoComplete="email"
            required
            disabled={pending}
            value={email}
            placeholder="name@example.com"
            onChange={(event) => setEmail(event.target.value)}
          />
        )}
        {sent && (
          <>
            <Notice tone="success">
              6 оронтой код илгээгдлээ. Код 10 минут хүчинтэй.
            </Notice>
            <label className="block">
              <span className="text-sm font-semibold text-slate-700">
                Баталгаажуулах код
              </span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                required
                autoFocus
                value={code}
                placeholder="••••••"
                onChange={(event) => setCode(event.target.value)}
                className="mt-1.5 min-h-14 w-full rounded-xl border border-slate-200 bg-white px-3 text-center font-mono text-2xl tracking-[0.5em] text-slate-900 outline-none transition placeholder:text-slate-300 focus:border-soh-primary-light focus:ring-2 focus:ring-soh-primary-100"
              />
            </label>
          </>
        )}
        <Status error={error} />
        <div className="flex gap-3 pt-1">
          {onCancel && (
            <button
              type="button"
              disabled={pending}
              className={secondary}
              onClick={onCancel}
            >
              Болих
            </button>
          )}
          <button disabled={pending} className={`${primary} flex-1`}>
            {pending ? "Түр хүлээнэ үү..." : sent ? "Баталгаажуулах" : "Код авах"}
          </button>
        </div>
        {sent && (
          <p className="text-center text-xs text-slate-500">
            Код ирээгүй юу? Хаягаа шалгаад{" "}
            <button
              type="button"
              disabled={pending}
              className="font-semibold text-soh-primary underline underline-offset-2 disabled:opacity-50"
              onClick={() => {
                setSent(false);
                setCode("");
              }}
            >
              код дахин авах
            </button>
          </p>
        )}
      </form>
    </section>
  );
}
