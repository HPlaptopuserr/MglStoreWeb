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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  async function release() {
    if (disabled || inFlight.current) return;
    if (!window.confirm("Кассын түгжээг гаргах уу? Өмнөх төлбөрийн тулгалт үргэлжилнэ.")) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await releaseCardTerminal(registerId, block.attemptId);
      onReleased();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Картын түгжээг тайлж чадсангүй. Дахин шалгана уу.");
      onRefresh();
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  return <section aria-label="Картын терминалын түгжээ" className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    <p className="font-semibold">Өмнөх {block.amount.toLocaleString("mn-MN")}₮ картын хүсэлтийн хариу хүлээгдэж байна.</p>
    <p className="mt-1 text-xs">Түгжээг гаргасны дараа шинэ захиалга авч болно. Өмнөх төлбөрийн тулгалт үргэлжилнэ.</p>
    <button type="button" disabled={disabled || busy} onClick={() => void release()} aria-busy={busy}
      className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-2 font-semibold disabled:opacity-60">
      {busy ? "Түгжээг гаргаж байна…" : "Түгжээ гаргах"}
    </button>
    {error ? <p role="alert" className="mt-2 text-red-700">{error}</p> : null}
  </section>;
}
