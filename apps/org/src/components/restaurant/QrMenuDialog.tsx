"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import styles from "./QrMenu.module.css";

type Props = {
  title: string;
  subtitle: string;
  onClose: () => void;
  busy?: boolean;
  footer: ReactNode;
  children: ReactNode;
};

/** Keep customer checkout controls visible while bank choices/cart items scroll. */
export function QrMenuDialog({
  title,
  subtitle,
  onClose,
  busy = false,
  footer,
  children,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previousFocus = document.activeElement;
    const overflow = document.body.style.overflow;
    const dialog = ref.current;
    dialog?.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog?.close();
      document.body.style.overflow = overflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className={`${styles.dialog} fixed inset-x-0 top-auto bottom-0 m-0 mx-auto max-h-[95dvh] w-full max-w-lg overflow-hidden rounded-t-3xl border p-0 shadow-2xl backdrop:bg-stone-950/55 sm:inset-0 sm:m-auto sm:max-h-[90dvh] sm:w-[calc(100%_-_2rem)] sm:rounded-3xl`}
    >
      <div className="flex max-h-[95dvh] flex-col sm:max-h-[90dvh]">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-200 px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-xl leading-tight font-bold tracking-tight"
            >
              {title}
            </h2>
            <p className="mt-1 line-clamp-2 text-sm text-stone-600 [overflow-wrap:anywhere]">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            autoFocus
            aria-label="Цонх хаах"
            disabled={busy}
            onClick={onClose}
            className={`${styles.amountPanel} grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full`}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:px-6">
          {children}
        </div>
        <footer
          className={`${styles.dialogFooter} shrink-0 px-4 pt-3 sm:px-6`}
          style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
        >
          {footer}
        </footer>
      </div>
    </dialog>,
    document.body,
  );
}
