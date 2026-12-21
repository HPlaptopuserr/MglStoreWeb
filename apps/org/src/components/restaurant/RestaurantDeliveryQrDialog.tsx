"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Loader2, Printer } from "lucide-react";
import { QrGenerator } from "@mgl/ui";
import {
  getRestaurantDeliveryQr,
  type RestaurantDeliveryQr,
} from "@/lib/restaurant-pos-api";
import {
  printRestaurantMenuQr,
  restaurantMenuUrl,
} from "@/lib/restaurant-menu-qr-print";
import { RestaurantDialog } from "./RestaurantDialog";

type Props = {
  branchId: string;
  branchName: string;
  organizationName: string;
  onClose: () => void;
};

export function RestaurantDeliveryQrDialog({
  branchId,
  branchName,
  organizationName,
  onClose,
}: Props) {
  const [qr, setQr] = useState<RestaurantDeliveryQr | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const preview = useRef<HTMLDivElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const url = restaurantMenuUrl(qr?.qrToken || "");
  const branchLabel = [
    qr?.organizationName || organizationName,
    qr?.branchName || branchName,
  ]
    .filter(Boolean)
    .join(" · ");

  useEffect(() => {
    const request = new AbortController();
    void getRestaurantDeliveryQr(branchId, request.signal)
      .then((result) => {
        if (!request.signal.aborted) setQr(result);
      })
      .catch((cause: unknown) => {
        if (!request.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : "Хүргэлтийн QR ачаалж чадсангүй.",
          );
      });
    return () => request.abort();
  }, [branchId, attempt]);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback("Хүргэлтийн холбоос хуулагдлаа.");
    } catch {
      urlInput.current?.focus();
      urlInput.current?.select();
      setFeedback(
        "Холбоосыг сонголоо. Төхөөрөмжийнхөө хуулах командыг ашиглаарай.",
      );
    }
  }

  function print() {
    const svg = preview.current?.querySelector("svg")?.outerHTML;
    if (!svg) {
      setFeedback("QR бүрэн үүсээгүй байна. Дахин оролдоорой.");
      return;
    }
    printRestaurantMenuQr({
      title: `Хүргэлтийн QR · ${branchLabel}`,
      heading: "Хүргэлтийн QR",
      subtitle: branchLabel,
      instruction: "QR уншуулж хоолоо хүргүүлээрэй",
      url,
      svg,
    });
  }

  return (
    <RestaurantDialog
      title="Хүргэлтийн QR"
      subtitle={branchLabel}
      busy={false}
      onClose={onClose}
    >
      <p className="mb-4 text-sm leading-5 text-slate-300">
        Энэ салбараас хүргэлт захиалах цэсийг QR кодоор нээнэ.
      </p>
      {error ? (
        <div role="alert" className="space-y-2 text-sm text-rose-200">
          <p>{error}</p>
          <button
            type="button"
            className="min-h-11 rounded-lg border border-white/20 px-3 font-semibold text-white"
            onClick={() => {
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Дахин ачаалах
          </button>
        </div>
      ) : url ? (
        <>
          <div
            ref={preview}
            className="mx-auto w-fit max-w-full rounded-xl bg-white p-4 text-black [&>svg]:h-auto [&>svg]:max-w-full"
          >
            <QrGenerator value={url} size={220} />
          </div>
          <label className="mt-4 block text-sm font-semibold text-slate-200">
            Хүргэлтийн цэсний холбоос
            <input
              ref={urlInput}
              readOnly
              value={url}
              className="mt-2 block min-h-11 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white"
            />
          </label>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void copyUrl()}
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-white/20 px-2 text-sm font-bold text-white"
            >
              <Copy size={16} aria-hidden="true" />
              Холбоос хуулах
            </button>
            <button
              type="button"
              onClick={print}
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-sky-300 px-2 text-sm font-bold text-slate-950"
            >
              <Printer size={16} aria-hidden="true" />
              Хэвлэх
            </button>
          </div>
          {feedback && (
            <p role="status" className="mt-3 text-xs text-sky-200">
              {feedback}
            </p>
          )}
        </>
      ) : (
        <p
          role="status"
          className="flex min-h-32 items-center justify-center gap-2 text-sm text-slate-300"
        >
          <Loader2 size={18} className="motion-safe:animate-spin" />
          QR ачаалж байна…
        </p>
      )}
    </RestaurantDialog>
  );
}
