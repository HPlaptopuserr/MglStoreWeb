"use client";

import { useRef, useState } from "react";
import type { MinuTerminalBlock } from "@mgl/types";
import { releaseCardTerminal } from "../api/card-payment-recovery";

export function CardTerminalReleaseNotice({ registerId, block, disabled, onReleased, onRefresh }: {
  registerId: string;
  block: MinuTerminalBlock;
  disabled: boolean;
  onReleased: () => void;
  onRefresh: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [credential, setCredential] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  async function release() {
    if (disabled || inFlight.current || !credential) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await releaseCardTerminal(registerId, block.attemptId, credential);
      setExpanded(false);
      onReleased();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Картын түгжээг тайлж чадсангүй. Дахин шалгана уу.");
      onRefresh();
    } finally {
      setCredential("");
      setBusy(false);
      inFlight.current = false;
    }
  }

  return <section aria-label="Картын терминалын түгжээ" className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    <p className="font-semibold">Өмнөх {block.amount.toLocaleString("mn-MN")}₮ картын хүсэлтийн хариу хүлээгдэж байна.</p>
    <p className="mt-1 text-xs">Терминал дээр өмнөх хүсэлт хаагдсан, энэ хүсэлтээр мөнгө суутгагдаагүйг шалгаад кассаа чөлөөлж болно. Төлбөрийн тулгалт үргэлжилнэ.</p>
    {!expanded ? <button type="button" disabled={disabled || busy} onClick={() => { setExpanded(true); setError(""); }}
      aria-expanded={false} className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-2 font-semibold disabled:opacity-60">
      Картын түгжээ тайлах
    </button> : <form className="mt-3 space-y-2" onSubmit={event => { event.preventDefault(); void release(); }}>
      <label className="block font-semibold">
        Кассын нэвтрэх нууц үг
        <input type="password" autoComplete="off" maxLength={256} value={credential}
          onChange={event => setCredential(event.target.value)} disabled={busy || disabled}
          className="mt-1 block w-full max-w-sm rounded-lg border border-amber-300 bg-white px-3 py-2" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || disabled || !credential} aria-busy={busy}
          className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-semibold disabled:opacity-60">
          {busy ? "Шалгаж байна…" : "Шалгасан · Кассыг чөлөөлөх"}
        </button>
        <button type="button" disabled={busy} onClick={() => { setExpanded(false); setCredential(""); setError(""); }} className="px-3 py-2">
          Буцах
        </button>
      </div>
    </form>}
    {error ? <p role="alert" className="mt-2 text-red-700">{error}</p> : null}
  </section>;
}
