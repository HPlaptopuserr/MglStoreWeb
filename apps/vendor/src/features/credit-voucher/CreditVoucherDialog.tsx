"use client";

import { useEffect, useState } from "react";
import type {
  PosCreditVoucherDetails,
  SaleCreditPaymentMeta,
} from "@mgl/types";
import { posRequest, PosApiError } from "../pos/api/_pos-client";
import { calculateCreditTotals } from "../pos/components/CreditPaymentDialog";
import { PosDialog } from "../pos/components/PosDialog";
import { GiftScene } from "./GiftScene";

type Props = {
  code: string;
  registerId: string;
  total: number;
  blocked: string | null;
  onClose: () => void;
  onConfirm: (credit: SaleCreditPaymentMeta) => void;
};

const money = (amount: number) => `${amount.toLocaleString("mn-MN")} ₮`;

export function CreditVoucherDialog({
  code,
  registerId,
  total,
  blocked,
  onClose,
  onConfirm,
}: Props) {
  const [voucher, setVoucher] = useState<PosCreditVoucherDetails | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    posRequest<PosCreditVoucherDetails>("/pos/credit-vouchers/lookup", {
      method: "POST",
      body: { code, registerId },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
    })
      .then((data) => {
        if (!controller.signal.aborted) setVoucher(data);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          failure instanceof PosApiError
            ? failure.message
            : "Эрхийн бичгийг дахин уншуулна уу.",
        );
      });
    return () => controller.abort();
  }, [code, registerId]);

  const amount = Math.min(total, voucher?.remaining ?? 0);
  const difference = Math.round((total - amount) * 100) / 100;
  const confirm = () => {
    if (!voucher || blocked || amount <= 0) return;
    const { borrower } = voucher;
    const dueDate = new Date();
    dueDate.setMonth(dueDate.getMonth() + 1);
    onConfirm({
      ...calculateCreditTotals(amount, 1),
      dueDate: dueDate.toISOString(),
      targetType: "CUSTOMER",
      borrowerUserId: borrower.id,
      borrowerId: `user:${borrower.id}`,
      borrowerName: borrower.fullName,
      borrowerPhone: borrower.phoneNumber,
      voucherCode: code,
    });
  };

  return (
    <PosDialog
      title={voucher ? `${voucher.store} · Эрхийн бичиг` : "Эрхийн бичиг"}
      onClose={onClose}
    >
      {error ? (
        <p role="alert" className="text-sm font-semibold text-red-700">
          {error}
        </p>
      ) : !voucher ? (
        <p role="status" className="text-sm text-slate-600">
          Эрхийн бичгийг шалгаж байна…
        </p>
      ) : (
        <div className="space-y-4 text-center">
          <GiftScene compact />
          <div aria-live="polite">
            <p className="text-sm font-semibold text-slate-600">
              Эрхийн бичгийн дүн {money(voucher.amount)}
            </p>
            <p className="mt-1 text-3xl font-black tabular-nums text-[#001b4d]">
              {voucher.remaining > 0
                ? `Үлдэгдэл ${money(voucher.remaining)}`
                : "Дууссан байна"}
            </p>
          </div>
          {voucher.remaining > 0 && (
            <>
              <p className="text-sm font-semibold text-slate-700">
                {voucher.borrower.fullName} · {voucher.borrower.phoneNumber} ·
                Зээлээр
              </p>
              {blocked ? (
                <p className="rounded-xl bg-blue-50 px-4 py-3 text-sm font-medium text-blue-800">
                  {blocked}
                </p>
              ) : (
                <>
                  <dl className="space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm tabular-nums">
                    <div className="flex justify-between">
                      <dt>Сагсны дүн</dt>
                      <dd className="font-bold">{money(total)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Эрхийн бичгээр</dt>
                      <dd className="font-bold text-blue-700">
                        {money(amount)}
                      </dd>
                    </div>
                    {difference > 0 && (
                      <div className="flex justify-between">
                        <dt>Нэмж төлөх дүн</dt>
                        <dd className="font-bold">{money(difference)}</dd>
                      </div>
                    )}
                  </dl>
                  <button
                    type="button"
                    onClick={confirm}
                    className="min-h-12 w-full rounded-xl bg-[#0b5cff] px-4 py-3 text-base font-bold text-white hover:bg-[#1649c9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  >
                    {difference > 0
                      ? "Эрхийн бичгийг ашиглах"
                      : "Эрхийн бичгээр төлөх"}{" "}
                    · {money(amount)}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}
    </PosDialog>
  );
}
