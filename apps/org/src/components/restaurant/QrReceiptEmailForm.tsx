"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { emailPublicRestaurantReceipt } from "@/lib/restaurant-pos-api";

type Props = {
  token: string;
  invoiceId: string;
  restaurantName: string;
  receiptReady: boolean;
};

export function QrReceiptEmailForm({ token, invoiceId, restaurantName, receiptReady }: Props) {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending || !receiptReady) return;
    setSending(true);
    setMessage("");
    setError("");
    try {
      const result = await emailPublicRestaurantReceipt(token, invoiceId, email);
      setMessage(result.message);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Баримт илгээхэд алдаа гарлаа.");
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="mt-4 border-t border-slate-200 pt-4" onSubmit={submit}>
      <label htmlFor="receipt-email" className="text-sm font-semibold text-slate-800">Баримтаа имэйлээр авах</label>
      <p id="receipt-email-description" className="mt-1 text-xs text-slate-500">
        {restaurantName} · MGL нэрээр баримтын QR кодыг илгээнэ.
      </p>
      <input id="receipt-email" type="email" autoComplete="email" inputMode="email" required maxLength={254}
        value={email} onChange={event => { setEmail(event.target.value); setMessage(""); setError(""); }}
        disabled={sending} aria-describedby="receipt-email-description" placeholder="name@example.com"
        className="mt-3 min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-slate-800 focus:ring-2 focus:ring-slate-300" />
      <button type="submit" disabled={sending || !receiptReady}
        className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 text-sm font-bold text-white disabled:opacity-50">
        {sending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : null}
        {sending ? "Илгээж байна…" : "Баримт илгээх"}
      </button>
      {message ? <p role="status" className="mt-2 text-sm text-emerald-700">{message}</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p> : null}
    </form>
  );
}
