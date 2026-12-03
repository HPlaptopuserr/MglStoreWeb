"use client";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, QrCode, ShieldCheck, X } from "lucide-react";
import { QrGenerator } from "@mgl/ui";
import { useSohRequest } from "./hooks";
import { money, type Payment } from "./types";
import { Notice, primary, secondary, Status } from "./ui";
export function SohPayment({
  initial,
  onClose,
  onPaid,
}: {
  initial: Payment;
  onClose: () => void;
  onPaid: () => void;
}) {
  const request = useSohRequest();
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const [payment, setPayment] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  /** `quiet`: автомат шалгалт — товч түгжихгүй, "хараахан төлөгдөөгүй"/алдааг харуулахгүй. */
  async function check(quiet = false) {
    if (busy.current) return;
    busy.current = true;
    if (!quiet) {
      setPending(true);
      setError("");
      setInfo("");
    }
    try {
      const updated = await request<Payment>(
        `/payments/${encodeURIComponent(payment.id)}/check`,
        { method: "POST" },
      );
      setPayment(updated);
      if (updated.status === "PAID") onPaid();
      else if (updated.status === "CANCELLED") {
        setInfo("");
      } else if (!quiet)
        setInfo(
          "Төлбөр хараахан баталгаажаагүй байна. Төлсөн бол түр хүлээгээд дахин шалгана уу.",
        );
    } catch (cause) {
      if (!quiet)
        setError(
        cause instanceof Error
          ? cause.message
          : "Төлбөр шалгахад алдаа гарлаа.",
      );
    } finally {
      busy.current = false;
      if (!quiet) setPending(false);
    }
  }
  // Native mini app-тай ижил: банкны апп-аас буцахад болон 15 секунд тутам шалгана.
  const checkRef = useRef(check);
  useEffect(() => {
    checkRef.current = check;
  });
  const waiting = payment.status === "PENDING";
  const polling = waiting || payment.status === "CREATING" || payment.status === "CANCELLING";
  useEffect(() => {
    if (!polling) return;
    const visible = () => document.visibilityState === "visible";
    const onReturn = () => {
      if (visible()) void checkRef.current(true);
    };
    const timer = window.setInterval(onReturn, 15_000);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [polling]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="soh-payment-title"
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else onClose();
      }}
      className="fixed inset-0 mx-auto mb-0 mt-auto max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] border-0 bg-white p-0 pb-[env(safe-area-inset-bottom)] shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-sm sm:m-auto sm:w-[calc(100%-2rem)] sm:rounded-3xl sm:pb-0"
    >
      {/* Figure/ground: дүн нь хамгийн тод, бусад нь туслах */}
      <div className="relative bg-gradient-to-br from-soh-navy to-soh-navy-light px-6 pb-6 pt-5 text-white">
        <div className="flex items-center justify-between gap-3">
          <h2
            id="soh-payment-title"
            className="flex items-center gap-2 text-sm font-semibold text-soh-primary-100"
          >
            <ShieldCheck size={16} />
            Minu Dynamic QR
          </h2>
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            aria-label="Хаах"
            className="rounded-full p-1.5 text-soh-primary-100 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>
        <p className="mt-3 text-xs text-soh-primary-200">Төлөх дүн</p>
        <p className="text-3xl font-bold tracking-tight tabular-nums">
          {money(payment.amount)}
        </p>
        {(payment.invoiceCount ?? 1) > 1 && (
          <p className="mt-1 text-sm text-soh-primary-100">{payment.invoiceCount} нэхэмжлэл</p>
        )}
      </div>
      <div className="p-6">
        {payment.qrText ? (
          <>
            {/* Closure: QR-ыг булангийн хүрээгээр "хаалттай" дүрс болгоно */}
            <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-soh-primary text-xs text-white">
                1
              </span>
              Банкны апп-аар QR уншуулна
            </p>
            <div className="relative mx-auto my-5 w-fit rounded-2xl bg-white p-4">
              {(
                [
                  "left-0 top-0 border-l-4 border-t-4 rounded-tl-2xl",
                  "right-0 top-0 border-r-4 border-t-4 rounded-tr-2xl",
                  "bottom-0 left-0 border-b-4 border-l-4 rounded-bl-2xl",
                  "bottom-0 right-0 border-b-4 border-r-4 rounded-br-2xl",
                ] as const
              ).map((corner) => (
                <span
                  key={corner}
                  aria-hidden="true"
                  className={`absolute h-8 w-8 border-soh-primary ${corner}`}
                />
              ))}
              <QrGenerator value={payment.qrText} size={220} />
            </div>
            {payment.bankLinks.length > 0 && (
              <>
                <div className="flex items-center gap-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <span className="h-px flex-1 bg-slate-200" />
                  эсвэл банкаа сонгох
                  <span className="h-px flex-1 bg-slate-200" />
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  {payment.bankLinks.map((link) => (
                    <a
                      className={`${secondary} justify-between px-3 text-left`}
                      key={link.link}
                      href={link.link}
                      rel="noreferrer"
                    >
                      <span className="truncate">{link.name}</span>
                      <ExternalLink size={14} className="shrink-0 text-slate-400" />
                    </a>
                  ))}
                </div>
              </>
            )}
            <p className="mt-6 flex items-center gap-2 text-sm font-semibold text-slate-800">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-soh-primary text-xs text-white">
                2
              </span>
              Төлсний дараа төлөвөө шалгана
            </p>
            {waiting && (
              <p className="ml-8 mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-soh-primary/60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-soh-primary" />
                </span>
                Банкны апп-аас буцаж ирэхэд автоматаар шалгана.
              </p>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center py-4 text-center">
            <span className="rounded-2xl bg-amber-50 p-4 text-amber-700">
              <QrCode className="h-8 w-8" />
            </span>
            <p className="mt-4 text-sm leading-6 text-amber-800">
              {payment.status === "CANCELLED"
                ? "Энэ QR цуцлагдсан байна. Төлөх сонголтоо дахин нээнэ үү."
                : payment.status === "REVIEW"
                  ? "Minu хариуг нягтлах шаардлагатай. Төлбөрийн төлөвөө шалгах эсвэл СӨХ-тэй холбогдоно уу."
                  : payment.status === "CANCELLING"
                    ? "Энэ QR-г цуцалж байна."
                    : "Нэхэмжлэл бэлтгэж байна. Түр хүлээгээд төлөвийг шалгана уу."}
            </p>
            <p className="mt-1 text-xs text-slate-500">Давхар QR үүсгэхгүй.</p>
          </div>
        )}
        {(info || error) && (
          <div className="mt-4">
            {info && <Notice tone="info">{info}</Notice>}
            <Status error={error} />
          </div>
        )}
        <div className="mt-5 flex gap-3">
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            className={secondary}
          >
            Хаах
          </button>
          <button
            type="button"
            disabled={pending || payment.status === "CANCELLED"}
            onClick={() => void check()}
            className={`${primary} flex-1`}
          >
            {pending ? "Шалгаж байна..." : "Төлбөр шалгах"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
