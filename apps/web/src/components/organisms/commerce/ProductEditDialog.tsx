"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { ImagePlus, Loader2, X } from "lucide-react";
import { API } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useLockBodyScroll } from "@/hooks/use-lock-body-scroll";
import {
  MAX_PRODUCT_IMAGES,
  uploadProductImages,
} from "@/lib/product-image-upload";
import type { ManagedProduct } from "@/app/profile/_components/managed-product.types";
import { productCurrency } from "@/app/profile/_components/managed-product-display";
import {
  buildProductEditPatch,
  productEditValues,
  type ProductEditValues,
} from "./product-edit";

function responseMessage(data: unknown, fallback: string): string {
  return data &&
    typeof data === "object" &&
    "message" in data &&
    typeof data.message === "string"
    ? data.message
    : fallback;
}

export function ProductEditDialog({
  productId,
  onClose,
  onSaved,
}: {
  productId: string;
  onClose: () => void;
  onSaved: (product: ManagedProduct) => void;
}) {
  const { authFetch } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [product, setProduct] = useState<ManagedProduct | null>(null);
  const [form, setForm] = useState<ProductEditValues | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  useLockBodyScroll(true);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await authFetch(
          `${API}/products/${encodeURIComponent(productId)}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (!response.ok) {
          const data: unknown = await response.json().catch(() => null);
          throw new Error(
            responseMessage(data, "Барааны мэдээллийг ачаалж чадсангүй."),
          );
        }
        const data: ManagedProduct = await response.json();
        if (!controller.signal.aborted) {
          setProduct(data);
          setForm(productEditValues(data));
        }
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : "Мэдээлэл ачаалж чадсангүй.",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [authFetch, productId, retry]);

  function update(
    field: "name" | "description" | "price" | "stock",
    value: string,
  ) {
    setForm((current) => (current ? { ...current, [field]: value } : current));
    setError("");
  }

  async function addImages(files: FileList | null) {
    if (!files?.length || !form || submitting.current) return;
    submitting.current = true;
    setUploading(true);
    setError("");
    try {
      const urls = await uploadProductImages({
        authFetch,
        files,
        remainingSlots: MAX_PRODUCT_IMAGES - form.images.length,
      });
      setForm((current) =>
        current
          ? { ...current, images: [...current.images, ...urls] }
          : current,
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Зураг оруулж чадсангүй.",
      );
    } finally {
      submitting.current = false;
      setUploading(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!product || !form || submitting.current) return;
    setError("");
    try {
      const patch = buildProductEditPatch(product, form);
      if (!Object.keys(patch).length) {
        dialog.current?.close();
        onClose();
        return;
      }
      submitting.current = true;
      setSaving(true);
      const response = await authFetch(
        `${API}/products/${encodeURIComponent(productId)}`,
        { method: "PATCH", body: JSON.stringify(patch) },
      );
      if (!response.ok) {
        const data: unknown = await response.json().catch(() => null);
        throw new Error(
          responseMessage(data, "Өөрчлөлтийг хадгалж чадсангүй."),
        );
      }
      const updated: ManagedProduct = await response.json();
      dialog.current?.close();
      onSaved(updated);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Хадгалж чадсангүй. Дахин оролдоно уу.",
      );
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  const busy = saving || uploading;
  const inputClass =
    "mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100";
  const close = () => {
    if (!submitting.current) {
      dialog.current?.close();
      onClose();
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="edit-product-title"
      aria-busy={loading || busy}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-3xl bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-sm sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="edit-product-title" className="text-xl font-black">
            Бараа засах
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Мэдээллээ өөрчлөөд “Хадгалах” дарна уу.
          </p>
        </div>
        <button
          type="button"
          onClick={close}
          disabled={busy}
          aria-label="Хаах"
          className="rounded-xl p-2 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-orange-300 disabled:opacity-50"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      {loading ? (
        <p role="status" className="py-12 text-center text-sm text-slate-500">
          Барааны мэдээлэл ачаалж байна…
        </p>
      ) : form && product ? (
        <form onSubmit={(event) => void save(event)} className="mt-5 space-y-4">
          <fieldset disabled={busy} className="space-y-4 disabled:opacity-60">
            <label className="block text-sm font-semibold">
              Барааны нэр
              <input
                required
                value={form.name}
                onChange={(event) => update("name", event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="block text-sm font-semibold">
              Тайлбар
              <textarea
                rows={4}
                value={form.description}
                onChange={(event) => update("description", event.target.value)}
                className={`${inputClass} resize-y`}
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold">
                Үнэ ({productCurrency(product)})
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.price}
                  onChange={(event) => update("price", event.target.value)}
                  className={inputClass}
                />
              </label>
              {product.supplyType !== "CHINA_PREORDER" && (
                <label className="block text-sm font-semibold">
                  Нөөц ({product.unit === "kg" ? "кг" : "ширхэг"})
                  <input
                    required
                    type="number"
                    min="0"
                    step={product.unit === "kg" ? "0.001" : "1"}
                    value={form.stock}
                    onChange={(event) => update("stock", event.target.value)}
                    className={inputClass}
                  />
                </label>
              )}
            </div>
            <div>
              <p className="text-sm font-semibold">
                Зураг ({form.images.length}/{MAX_PRODUCT_IMAGES})
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {form.images.map((url, index) => (
                  <div
                    key={`${url}-${index}`}
                    className="relative h-20 w-20 overflow-hidden rounded-xl border border-slate-200"
                  >
                    <Image
                      src={url}
                      alt={`${product.name} — зураг ${index + 1}`}
                      fill
                      sizes="80px"
                      className="object-cover"
                    />
                    <button
                      type="button"
                      aria-label={`${index + 1}-р зургийг хасах`}
                      onClick={() =>
                        setForm((current) =>
                          current
                            ? {
                                ...current,
                                images: current.images.filter(
                                  (_, imageIndex) => imageIndex !== index,
                                ),
                              }
                            : current,
                        )
                      }
                      className="absolute right-0 top-0 rounded-bl-lg bg-white/95 p-1.5 text-slate-600 hover:bg-rose-50 hover:text-rose-600 focus-visible:ring-2 focus-visible:ring-rose-400"
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
              <label
                className={`mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-orange-300 ${form.images.length >= MAX_PRODUCT_IMAGES ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-slate-50"}`}
              >
                <ImagePlus size={16} aria-hidden="true" />
                {uploading ? "Зураг оруулж байна…" : "Зураг нэмэх"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  disabled={form.images.length >= MAX_PRODUCT_IMAGES}
                  className="sr-only"
                  onChange={(event) => {
                    void addImages(event.target.files);
                    event.target.value = "";
                  }}
                />
              </label>
            </div>
          </fieldset>
          {error && (
            <p
              role="alert"
              className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700"
            >
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={close}
              disabled={busy}
              className="min-h-11 rounded-xl border border-slate-200 px-4 font-semibold hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-300 disabled:opacity-50"
            >
              Цуцлах
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-orange-600 px-4 font-bold text-white hover:bg-orange-700 focus-visible:ring-2 focus-visible:ring-orange-300 disabled:opacity-50"
            >
              {busy && (
                <Loader2
                  size={16}
                  className="motion-safe:animate-spin"
                  aria-hidden="true"
                />
              )}
              {saving
                ? "Хадгалж байна…"
                : uploading
                  ? "Зураг оруулж байна…"
                  : "Хадгалах"}
            </button>
          </div>
        </form>
      ) : (
        <div className="py-8">
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
          <button
            type="button"
            onClick={() => {
              setError("");
              setLoading(true);
              setRetry((value) => value + 1);
            }}
            className="mt-4 min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold"
          >
            Дахин оролдох
          </button>
        </div>
      )}
    </dialog>
  );
}
