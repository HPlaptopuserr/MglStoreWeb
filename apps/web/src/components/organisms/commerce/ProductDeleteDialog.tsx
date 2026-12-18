"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Trash2, X } from "lucide-react";
import { API } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useLockBodyScroll } from "@/hooks/use-lock-body-scroll";

export function ProductDeleteDialog({
  product,
  onClose,
  onDeleted,
}: {
  product: { id: string; name: string };
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { authFetch } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  useLockBodyScroll(true);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const close = () => {
    if (submitting.current) return;
    dialog.current?.close();
    onClose();
  };

  async function deleteProduct() {
    if (submitting.current) return;
    submitting.current = true;
    setDeleting(true);
    setError("");
    try {
      const response = await authFetch(
        `${API}/products/${encodeURIComponent(product.id)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        const data: unknown = await response.json().catch(() => null);
        throw new Error(
          data &&
            typeof data === "object" &&
            "message" in data &&
            typeof data.message === "string"
            ? data.message
            : "Барааг устгаж чадсангүй. Дахин оролдоно уу.",
        );
      }
      dialog.current?.close();
      onDeleted();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Сүлжээний алдаа гарлаа. Дахин оролдоно уу.",
      );
    } finally {
      submitting.current = false;
      setDeleting(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="delete-product-title"
      aria-describedby="delete-product-description"
      aria-busy={deleting}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-3xl bg-white p-6 text-slate-900 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="rounded-2xl bg-rose-50 p-3 text-rose-600">
          <Trash2 size={24} aria-hidden="true" />
        </div>
        <button
          type="button"
          disabled={deleting}
          onClick={close}
          aria-label="Хаах"
          className="rounded-xl p-2 hover:bg-slate-100 focus-visible:ring-4 focus-visible:ring-rose-100 disabled:opacity-50"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <h2 id="delete-product-title" className="mt-4 text-xl font-black">
        Бараа устгах уу?
      </h2>
      <div
        id="delete-product-description"
        className="mt-3 space-y-2 text-sm leading-6 text-slate-600"
      >
        <p className="break-words">
          “{product.name}” барааг каталог болон дэлгүүрийн хуудсаас устгана.
        </p>
        <p>Өмнөх захиалга, борлуулалтын түүх хадгалагдана.</p>
      </div>
      {error && (
        <p
          role="alert"
          className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700"
        >
          {error}
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button
          autoFocus
          type="button"
          disabled={deleting}
          onClick={close}
          className="min-h-11 rounded-xl border border-slate-200 px-4 font-bold hover:bg-slate-50 focus-visible:ring-4 focus-visible:ring-slate-200 disabled:opacity-50"
        >
          Цуцлах
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={() => void deleteProduct()}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-rose-600 px-4 font-bold text-white hover:bg-rose-700 focus-visible:ring-4 focus-visible:ring-rose-200 disabled:opacity-50"
        >
          {deleting ? (
            <Loader2
              size={16}
              className="motion-safe:animate-spin"
              aria-hidden="true"
            />
          ) : (
            <Trash2 size={16} aria-hidden="true" />
          )}
          {deleting ? "Устгаж байна…" : "Устгах"}
        </button>
      </div>
    </dialog>
  );
}
