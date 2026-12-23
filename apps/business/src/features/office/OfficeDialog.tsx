"use client";
import { useEffect, useRef, type ReactNode } from "react";
export function OfficeDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      className="office-dialog"
      ref={dialog}
      aria-labelledby="office-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id="office-dialog-title">{title}</h2>
        <button type="button" aria-label="Цонх хаах" onClick={onClose}>
          ✕
        </button>
      </header>
      {children}
    </dialog>
  );
}
