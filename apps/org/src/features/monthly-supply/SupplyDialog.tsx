"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

type Props = {
  title: string;
  subtitle?: string;
  busy?: boolean;
  error?: string;
  compact?: boolean;
  focusInput?: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
};

export function SupplyDialog({
  title,
  subtitle,
  busy = false,
  error,
  compact,
  focusInput,
  onClose,
  children,
  footer,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    dialog?.showModal();
    if (focusInput) dialog?.querySelector("input")?.focus();
    document.body.style.overflow = "hidden";
    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true });
    };
  }, [focusInput]);

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
      }}
      className={`fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50 ${compact ? "max-w-lg" : "max-w-5xl"}`}
    >
      <div className="flex max-h-[90dvh] flex-col">
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
          <div>
            <h2 id={titleId} className="text-lg font-bold">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            autoFocus={!focusInput}
            disabled={busy}
            aria-label="Цонх хаах"
            onClick={onClose}
            className="flex size-10 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-40"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </header>
        {error && (
          <p
            role="alert"
            className="shrink-0 border-b border-rose-200 bg-rose-50 px-5 py-3 text-sm text-rose-800"
          >
            {error}
          </p>
        )}
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {children}
        </div>
        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3">
            {footer}
          </footer>
        )}
      </div>
    </dialog>,
    document.body,
  );
}
