"use client";

import { useEffect, useRef } from "react";
import type { AdminCharge, Association } from "./types";
import { dateLabel, money } from "./format";
import { ChargeBreakdown } from "./ChargeBreakdown";
import { placeLabel, primary, secondary } from "./ui";

export function PrintableInvoice({ charge, association, onClose }: {
  charge: AdminCharge;
  association: Association;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="soh-print-title" data-soh-print
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white p-6 text-soh-ink shadow-xl backdrop:bg-slate-900/40">
      <style>{`
        @media print {
          body:has([data-soh-print][open]) { visibility: hidden; }
          dialog[data-soh-print][open] {
            position: fixed; inset: 0; width: 100%; height: auto;
            max-width: none; max-height: none; margin: 0; box-shadow: none;
            visibility: visible; overflow: visible;
          }
          dialog[data-soh-print]::backdrop { display: none; }
          [data-soh-print-actions] { display: none !important; }
        }
      `}</style>
      <p className="text-sm">{association.organization.name}</p>
      <h2 id="soh-print-title" className="mt-2 text-xl font-bold">{charge.title || `${charge.period} сарын нэхэмжлэл`}</h2>
      <p className="mt-1 text-sm">{placeLabel(charge.household)}</p>
      <dl className="mt-4 space-y-2 border-y border-soh-line py-3">
        <div className="flex justify-between gap-2"><dt>Нэхэмжлэлийн дугаар</dt><dd className="break-all text-right">{charge.id}</dd></div>
        <div className="flex justify-between gap-2"><dt>Төлөх хугацаа</dt><dd>{dateLabel(charge.dueAt)}</dd></div>
        <div className="flex justify-between gap-2"><dt>Төлөв</dt><dd>{charge.voidedAt ? "Хүчингүй" : charge.paidAt ? "Төлсөн" : "Төлөгдөөгүй"}</dd></div>
        <div className="flex justify-between gap-2 font-bold"><dt>Дүн</dt><dd>{money(charge.amount)}</dd></div>
      </dl>
      {charge.serviceItems?.length > 0 && <div className="mt-3"><ChargeBreakdown charge={charge} /></div>}
      {!charge.paidAt && !charge.voidedAt && (
        <p className="mt-4 text-sm">Төлөх бол MGL Store → СӨХ mini app-д нэвтэрнэ үү. mglstore.mn/soh</p>
      )}
      <div data-soh-print-actions className="mt-5 flex flex-wrap gap-2">
        <button type="button" className={secondary} onClick={onClose}>Хаах</button>
        <button type="button" className={primary} onClick={() => window.print()}>Хэвлэх</button>
      </div>
    </dialog>
  );
}
