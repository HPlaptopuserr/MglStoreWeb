"use client";

import { useRef, useState } from "react";
import { setupRequest } from "./api";
import { secondaryClass } from "./SetupFields";

/** Local fixture control only. The API independently rejects non-local simulation requests. */
export function LocalQrTest({ registerId }: { registerId: string }) {
  const requestId = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    invoiceId: string;
    status: string;
  } | null>(null);
  const [error, setError] = useState("");
  const local =
    typeof window !== "undefined" &&
    ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (!local || !registerId.startsWith("local-")) return null;
  async function runTest() {
    if (busy || result) return;
    setBusy(true);
    setError("");
    requestId.current ??= crypto.randomUUID();
    try {
      const data = await setupRequest<{
        simulated?: boolean;
        invoiceId?: string;
        status?: string;
      }>("/pos/payments/qpay/invoice", {
        registerId,
        amount: 1,
        requestId: requestId.current,
      });
      if (
        data.simulated !== true ||
        typeof data.invoiceId !== "string" ||
        typeof data.status !== "string"
      ) {
        setError(
          "Симуляцын баталгаа ирсэнгүй. Үр дүнг local туршилтын амжилт гэж тооцоогүй. API тохиргоог шалгана уу.",
        );
        return;
      }
      setResult({ invoiceId: data.invoiceId, status: data.status });
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Туршилтын хүсэлт амжилтгүй. Ижил хүсэлтийг дахин оролдож болно.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <aside className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-semibold">Локал QR туршилт</h2>
      <p>
        1₮ дүнтэй симуляцын invoice үүсгэнэ. Банк руу хүсэлт илгээхгүй, бодит
        төлбөр авахгүй, борлуулалт үүсгэхгүй.
      </p>
      <button
        className={secondaryClass}
        disabled={busy || result !== null}
        onClick={() => void runTest()}
      >
        {busy
          ? "Туршиж байна…"
          : result
            ? "Туршилт хийгдсэн"
            : "Local QR тест хийх"}
      </button>
      {error && (
        <p role="alert" className="text-rose-800">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="break-all rounded-lg bg-white p-3">
          <p className="font-semibold">Local simulation · банкны хүсэлтгүй</p>
          <p>Invoice: {result.invoiceId}</p>
          <p>Симуляцын төлөв: {result.status}</p>
        </div>
      )}
    </aside>
  );
}
