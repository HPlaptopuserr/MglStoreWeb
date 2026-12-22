"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Loader2, Printer, QrCode } from "lucide-react";
import { QrGenerator } from "@mgl/ui";
import { ensureRestaurantTableQrToken, type RestaurantDiningTable } from "@/lib/restaurant-pos-api";
import { printRestaurantMenuQr, restaurantMenuUrl } from "@/lib/restaurant-menu-qr-print";
import { RestaurantDialog } from "./RestaurantDialog";

type QrTable = Pick<RestaurantDiningTable, "id" | "label" | "zone" | "seats" | "qrToken">;
type TableChoice = { tableId: string; token?: string; error?: string };

type Props = {
  branchId: string;
  tables: readonly QrTable[];
  loading: boolean;
  error: string;
  onDeliveryQr: () => void;
  onClose: () => void;
};

const buttonStyle = "min-h-11 rounded-lg border border-white/20 px-3 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300 disabled:cursor-not-allowed disabled:opacity-40";
const actionStyle = `${buttonStyle} flex items-center justify-center gap-2`;

export function RestaurantTableQrDialog({ branchId, tables, loading, error, onDeliveryQr, onClose }: Props) {
  const [choice, setChoice] = useState<TableChoice | null>(null);
  const [feedback, setFeedback] = useState("");
  const request = useRef<AbortController | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const table = tables.find((item) => item.id === choice?.tableId);
  const url = restaurantMenuUrl(table ? table.qrToken || choice?.token || "" : "");

  if (choice && !table) setChoice(null);
  useEffect(() => () => request.current?.abort(), []);

  async function selectTable(next: QrTable) {
    request.current?.abort();
    setChoice({ tableId: next.id, token: next.qrToken ?? undefined });
    setFeedback("");
    if (next.qrToken) return;

    const controller = new AbortController();
    request.current = controller;
    try {
      const { qrToken } = await ensureRestaurantTableQrToken(
        { branchId, tableId: next.id }, controller.signal,
      );
      if (!controller.signal.aborted) {
        setChoice((current) => current?.tableId === next.id ? { tableId: next.id, token: qrToken } : current);
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        const message = cause instanceof Error ? cause.message : "Ширээний QR үүсгэж чадсангүй.";
        setChoice((current) => current?.tableId === next.id ? { tableId: next.id, error: message } : current);
      }
    }
  }

  async function copyUrl() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      if (urlInput.current?.value === url) setFeedback("Ширээний холбоос хуулагдлаа.");
    } catch {
      if (urlInput.current?.value !== url) return;
      urlInput.current.focus();
      urlInput.current.select();
      setFeedback("Холбоосыг сонголоо. Төхөөрөмжийнхөө хуулах командыг ашиглаарай.");
    }
  }

  function print() {
    if (!table || !url) return;
    const svg = preview.current?.querySelector("svg")?.outerHTML;
    if (!svg) {
      setFeedback("QR бүрэн үүсээгүй байна. Дахин оролдоорой.");
      return;
    }
    printRestaurantMenuQr({
      title: `Ширээ ${table.label}`,
      heading: table.label,
      instruction: "QR уншуулан захиалгаа өгнө үү",
      url,
      svg,
    });
  }

  return (
    <RestaurantDialog title="Ширээний QR хэвлэх" busy={false} onClose={onClose}>
      <div className="space-y-4">
        <button type="button" aria-haspopup="dialog" className={`${actionStyle} text-white`} onClick={onDeliveryQr}>
          <QrCode size={16} aria-hidden="true" /> Хүргэлтийн QR
        </button>
        {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
        {tables.length > 0 ? (
          <div role="group" aria-label="Ширээ сонгох" className="grid max-h-48 grid-cols-2 gap-2 overflow-y-auto p-1">
            {tables.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === table?.id}
                className={`${buttonStyle} flex min-w-0 flex-col items-start justify-center gap-0.5 py-2 text-left text-white [overflow-wrap:anywhere] aria-pressed:border-sky-300 aria-pressed:bg-sky-300/10`}
                onClick={() => { if (item.id !== table?.id) void selectTable(item); }}
              >
                <span className="max-w-full [overflow-wrap:anywhere]">Ширээ {item.label}</span>
                <span className="text-xs font-medium text-slate-400">{item.zone} · {item.seats} суудал</span>
              </button>
            ))}
          </div>
        ) : !error && (
          <p role="status" className="text-sm text-slate-300">
            {loading ? "Ширээ ачаалж байна…" : "Энэ салбарт ширээ бүртгээгүй байна."}
          </p>
        )}
        <div className="space-y-3 border-t border-white/10 pt-4">
          <p role="status" className="font-bold text-white [overflow-wrap:anywhere]">
            {table ? `Ширээ ${table.label}` : "Ширээ сонгоно уу"}
          </p>
          {url ? (
            <>
              <div ref={preview} className="mx-auto w-fit max-w-full rounded-xl bg-white p-3 [&>svg]:h-auto [&>svg]:max-w-full">
                <QrGenerator value={url} size={220} />
              </div>
              <label className="block text-sm font-semibold text-slate-200">
                Ширээний цэсний холбоос
                <input ref={urlInput} readOnly value={url} className="mt-2 block min-h-11 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white" />
              </label>
            </>
          ) : table && (choice?.error ? (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-rose-200">{choice.error}</p>
              <button type="button" className={`${actionStyle} text-white`} onClick={() => void selectTable(table)}>Дахин оролдох</button>
            </div>
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm text-slate-300">
              <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" /> QR ачаалж байна…
            </p>
          ))}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={`${actionStyle} text-white`} disabled={!url} onClick={() => void copyUrl()}>
              <Copy size={16} aria-hidden="true" /> Холбоос хуулах
            </button>
            <button type="button" className={`${actionStyle} bg-sky-300 text-slate-950`} disabled={!url} onClick={print}>
              <Printer size={16} aria-hidden="true" /> Хэвлэх
            </button>
          </div>
          {table && feedback && <p role="status" className="text-xs text-sky-200">{feedback}</p>}
        </div>
      </div>
    </RestaurantDialog>
  );
}
