"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, Building2, CheckCircle2, Loader2, UserRound } from "lucide-react";
import { summarizeCashPayments } from "@mgl/types";
import type { EbarimtBuyer } from "../api/ebarimt";
import {
  EBARIMT_TIN_LOOKUP_UNAVAILABLE_MESSAGE,
  EbarimtTinLookupUnavailableError,
  ebarimtTinUrl,
  lookupEbarimtTin,
  parsePastedEbarimtTin,
  type EbarimtTinLookupResult,
} from "../api/ebarimt-tin";
import type { RegisterConfig } from "../types/pos.types";
import type { PosReceipt } from "../types/receipt.types";
import { PosDialog } from "./PosDialog";

interface Props {
  receipt: PosReceipt;
  register: RegisterConfig | null;
  onSubmit: (buyer: EbarimtBuyer) => Promise<void>;
  onSkip: () => void;
}

type Lookup =
  | { status: "idle" | "loading" | "unavailable" }
  | { status: "found"; company: EbarimtTinLookupResult }
  | { status: "error"; message: string };

export function ReceiptBuyerChoice({ receipt, register, onSubmit, onSkip }: Props) {
  const paymentSummary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    paymentSummary.current?.focus();
  }, []);

  const regNoId = useId();
  const tinId = useId();
  const [companyOpen, setCompanyOpen] = useState(false);
  const [regNo, setRegNo] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ status: "idle" });
  const [manualTin, setManualTin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [issueError, setIssueError] = useState("");
  const loading = lookup.status === "loading";
  const busy = loading || submitting;
  const hasInvalidRegNoCharacter = /\D/.test(regNo);
  const regNoInvalid = hasInvalidRegNoCharacter || regNo.length > 7;
  const canCheckCompany = !busy && !regNoInvalid && regNo.length === 7;
  const cash = summarizeCashPayments(receipt.paymentBreakdown ?? []);
  const company = lookup.status === "found" ? lookup.company : null;
  const showManualLookup = loading || lookup.status === "unavailable";
  const tin = company?.tin ?? (showManualLookup ? parsePastedEbarimtTin(manualTin) : null);

  const checkCompany = async () => {
    if (!canCheckCompany) return;
    setLookup({ status: "loading" });
    setManualTin("");
    setIssueError("");
    try {
      const result = await lookupEbarimtTin(regNo, register);
      setLookup({ status: "found", company: result });
    } catch (error: unknown) {
      if (error instanceof EbarimtTinLookupUnavailableError) {
        setLookup({ status: "unavailable" });
      } else {
        setLookup({
          status: "error",
          message: error instanceof Error ? error.message : "Байгууллагын мэдээллийг шалгаж чадсангүй.",
        });
      }
    }
  };

  const submit = async (buyer: EbarimtBuyer) => {
    if (busy) return;
    setSubmitting(true);
    setIssueError("");
    try {
      await onSubmit(buyer);
    } catch (error: unknown) {
      setIssueError(error instanceof Error ? error.message : "eBarimt үүсгэж чадсангүй.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PosDialog
      title="eBarimt хэнд гаргах вэ?"
      onClose={onSkip}
      closeLabel="Цонх хааж, eBarimt алгасах"
      busy={busy}
    >
      <div className="space-y-5">
        <div
          ref={paymentSummary}
          tabIndex={-1}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 px-4 py-3 text-emerald-900 outline-none"
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <CheckCircle2 size={20} aria-hidden="true" />
            Төлбөр баталгаажлаа
          </div>
          <p className="text-xl font-bold tabular-nums">{receipt.grandTotal.toLocaleString("mn-MN")} ₮</p>
          {cash && (
            <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-emerald-200 pt-2 text-sm tabular-nums">
              <span>Авсан мөнгө {cash.receivedAmount.toLocaleString("mn-MN")} ₮</span>
              <strong>Хариулт {cash.changeAmount.toLocaleString("mn-MN")} ₮</strong>
            </div>
          )}
        </div>

        {companyOpen ? (
          <div className="space-y-4">
            <form onSubmit={event => { event.preventDefault(); void checkCompany(); }}>
              <label htmlFor={regNoId} className="text-sm font-semibold text-slate-800">
                Байгууллагын регистр
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  autoFocus
                  id={regNoId}
                  value={regNo}
                  onChange={event => {
                    setRegNo(event.currentTarget.value);
                    setLookup({ status: "idle" });
                    setManualTin("");
                    setIssueError("");
                  }}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="7 оронтой регистр"
                  disabled={busy}
                  aria-invalid={regNoInvalid}
                  aria-describedby={regNoInvalid ? `${regNoId}-error` : undefined}
                  className="h-12 min-w-40 flex-1 rounded-xl border border-slate-300 px-3 font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-blue-600 aria-invalid:border-rose-500 aria-invalid:text-rose-700 aria-invalid:focus-visible:outline-rose-600"
                />
                <button
                  type="submit"
                  disabled={!canCheckCompany}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50"
                >
                  {loading && <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" />}
                  {loading ? "Шалгаж байна…" : "Мэдээлэл шалгах"}
                </button>
              </div>
              {regNoInvalid && (
                <p id={`${regNoId}-error`} role="alert" className="mt-2 text-sm leading-5 text-rose-700">
                  {hasInvalidRegNoCharacter
                    ? "Буруу тэмдэгт оруулсан байна. Зөвхөн 7 цифр оруулна уу. Монгол гар дээр Shift дарж тоо бичих эсвэл англи гар сонгоно уу."
                    : "Регистр 7 оронтой байх ёстой. Илүү цифрийг арилгана уу."}
                </p>
              )}
            </form>

            {company && (
              <div role="status" className="rounded-xl border border-emerald-200 px-4 py-3 text-emerald-900">
                {company.name && <p className="font-bold">{company.name}</p>}
                <p className="text-sm tabular-nums">ТТД {company.tin}</p>
              </div>
            )}
            {lookup.status === "error" && <p role="alert" className="text-sm text-rose-700">{lookup.message}</p>}
            {showManualLookup && (
              <div className="space-y-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
                <p role="status">
                  {loading
                    ? "ТТД лавлаж байна. Удаж байвал доорх холбоосоор шалгаж болно."
                    : `${EBARIMT_TIN_LOOKUP_UNAVAILABLE_MESSAGE} Доорх холбоосоор ТТД-ээ шалгана уу.`}
                </p>
                <a
                  className="inline-flex min-h-10 items-center font-bold text-blue-800 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-blue-600"
                  href={ebarimtTinUrl(regNo)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  eBarimt-ээс ТТД шалгах
                </a>
                <label htmlFor={tinId} className="block font-semibold">
                  Баталгаажуулсан ТТД
                </label>
                <input
                  id={tinId}
                  value={manualTin}
                  onChange={event => {
                    const value = event.target.value;
                    setManualTin(parsePastedEbarimtTin(value) ?? value);
                    setIssueError("");
                  }}
                  disabled={submitting}
                  autoComplete="off"
                  inputMode="numeric"
                  aria-describedby={`${tinId}-help`}
                  aria-invalid={manualTin.length > 0 && !tin}
                  className="h-12 w-full rounded-xl border border-amber-300 bg-white px-3 font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-blue-600"
                />
                <p id={`${tinId}-help`}>
                  Шинэ цонхонд гарсан хариуг бүтнээр нь хуулж энд тавина уу. Эсвэл шалгасан 11–14 оронтой ТТД-ээ бичнэ үү.
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => { setCompanyOpen(false); setIssueError(""); }}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50"
              >
                <ArrowLeft size={16} aria-hidden="true" /> Буцах
              </button>
              <button
                type="button"
                disabled={busy || !tin}
                onClick={() => { if (tin) void submit({ type: "B2B", regNo, tin, name: company?.name }); }}
                className="min-h-12 flex-1 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50"
              >
                Байгууллагаар хэвлэх
              </button>
            </div>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit({ type: "B2C" })}
              className="flex min-h-24 items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-left text-blue-900 hover:border-blue-500 hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
            >
              <UserRound size={28} aria-hidden="true" className="shrink-0 text-blue-700" />
              <span>
                <span className="block text-lg font-bold">Хувь хүн</span>
                <span className="block text-sm">QR кодтой баримт хэвлэх</span>
              </span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => { setCompanyOpen(true); setIssueError(""); }}
              className="flex min-h-24 items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-left text-emerald-900 hover:border-emerald-500 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-60"
            >
              <Building2 size={28} aria-hidden="true" className="shrink-0 text-emerald-700" />
              <span>
                <span className="block text-lg font-bold">Байгууллага</span>
                <span className="block text-sm">Регистрээр шалгах</span>
              </span>
            </button>
          </div>
        )}

        {submitting && (
          <p role="status" className="flex items-center gap-2 text-sm font-semibold text-blue-700">
            <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" />
            eBarimt үүсгэж байна…
          </p>
        )}
        {issueError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{issueError}</p>}
        <button
          type="button"
          disabled={busy}
          onClick={onSkip}
          className="min-h-10 rounded-lg px-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50"
        >
          eBarimt алгасах
        </button>
      </div>
    </PosDialog>
  );
}
