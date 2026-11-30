"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, PackagePlus, X } from "lucide-react";
import { API, wmsFetch } from "@/lib/api";
import SkuGenerator from "@/components/SkuGenerator";
import { WarehouseCategoryPicker } from "@/features/categories";
import { ProductImageEditor } from "./ProductImageEditor";

interface Props {
  warehouseId: string;
  warehouseName: string;
  organizationName: string;
  onClose: () => void;
  onCreated: () => void;
}

const inputClass =
  "mt-1.5 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";

export function InventoryProductCreateModal({
  warehouseId,
  warehouseName,
  organizationName,
  onClose,
  onCreated,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const [form, setForm] = useState({
    name: "",
    sku: "",
    barcode: "",
    unit: "pcs",
    price: "",
    costPrice: "",
    quantity: "1",
    minQuantity: "0",
    location: "",
    description: "",
    businessCategoryId: "",
  });
  const [images, setImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function upload(files: FileList) {
    if (busy.current) return;
    const selected = Array.from(files).slice(0, 5 - images.length);
    if (!selected.length) return;
    if (
      selected.some(
        (file) =>
          !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
          file.size > 5 * 1024 * 1024,
      )
    ) {
      setImageError(
        "JPG, PNG эсвэл WebP зураг сонгоно уу. Нэг зураг 5 MB-аас бага байна.",
      );
      return;
    }
    busy.current = true;
    setUploading(true);
    setImageError(null);
    try {
      const results = await Promise.allSettled(
        selected.map(async (file) => {
          const body = new FormData();
          body.append("image", file);
          const response = await wmsFetch(`${API}/products/upload-image`, {
            method: "POST",
            body,
          });
          if (!response.ok) throw new Error("UPLOAD_FAILED");
          const data = (await response.json()) as { url?: string };
          if (!data.url) throw new Error("MISSING_URL");
          return data.url;
        }),
      );
      const uploaded = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      setImages((current) => [...current, ...uploaded].slice(0, 5));
      if (uploaded.length !== selected.length)
        setImageError("Зарим зураг хуулагдсангүй. Дахин оролдоно уу.");
    } finally {
      busy.current = false;
      setUploading(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const price = Number(form.price);
    const costPrice =
      form.costPrice.trim() === "" ? null : Number(form.costPrice);
    const quantity = Number(form.quantity);
    const minQuantity = Number(form.minQuantity);
    if (
      !form.name.trim() ||
      !form.sku.trim() ||
      !form.price.trim() ||
      !Number.isFinite(price) ||
      price < 0 ||
      (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0)) ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      !Number.isSafeInteger(minQuantity) ||
      minQuantity < 0
    ) {
      setError("Барааны нэр, SKU, үнэ болон анхны үлдэгдлийг зөв оруулна уу.");
      return;
    }
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      const response = await wmsFetch(
        `${API}/warehouses/${encodeURIComponent(warehouseId)}/products`,
        {
          method: "POST",
          body: JSON.stringify({
            ...form,
            name: form.name.trim(),
            sku: form.sku.trim(),
            barcode: form.barcode.trim() || null,
            description: form.description.trim() || null,
            location: form.location.trim() || null,
            businessCategoryId: form.businessCategoryId || null,
            price,
            costPrice,
            quantity,
            minQuantity,
            images,
          }),
        },
      );
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        throw new Error(data?.message || "Бараа бүртгэхэд алдаа гарлаа.");
      }
      onCreated();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Бараа бүртгэхэд алдаа гарлаа.",
      );
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="create-inventory-product-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy.current) onClose();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border-0 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-black/50"
    >
      <form onSubmit={submit}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-100 bg-white px-5 py-4 sm:px-6">
          <div>
            <h2
              id="create-inventory-product-title"
              className="flex items-center gap-2 text-lg font-bold"
            >
              <PackagePlus
                className="h-5 w-5 text-indigo-600"
                aria-hidden="true"
              />
              Өөрийн бараа нэмэх
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {warehouseName} · Бараа болон анхны үлдэгдлийг бүртгэнэ.
            </p>
          </div>
          <button
            type="button"
            disabled={saving || uploading}
            onClick={onClose}
            aria-label="Бүртгэлийг хаах"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <fieldset
          disabled={saving || uploading}
          className="grid min-w-0 gap-5 p-5 sm:grid-cols-2 sm:p-6"
        >
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-red-50 p-3 text-sm text-red-600 sm:col-span-2"
            >
              {error}
            </p>
          )}
          <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
            Барааны нэр *
            <input
              autoFocus
              required
              maxLength={200}
              value={form.name}
              onChange={(event) =>
                setForm({ ...form, name: event.target.value })
              }
              className={inputClass}
              placeholder="Барааны нэр"
            />
          </label>
          <div className="sm:col-span-2">
            <SkuGenerator
              productName={form.name}
              organizationName={organizationName}
              warehouseId={warehouseId}
              value={form.sku}
              onChange={(sku) => setForm((current) => ({ ...current, sku }))}
            />
          </div>
          <label className="text-sm font-semibold text-slate-700">
            Баркод
            <input
              maxLength={100}
              value={form.barcode}
              onChange={(event) =>
                setForm({ ...form, barcode: event.target.value })
              }
              className={inputClass}
            />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Нэгж
            <select
              value={form.unit}
              onChange={(event) =>
                setForm({ ...form, unit: event.target.value })
              }
              className={inputClass}
            >
              <option value="pcs">Ширхэг</option>
              <option value="kg">Килограмм</option>
              <option value="g">Грамм</option>
              <option value="l">Литр</option>
              <option value="ml">Миллилитр</option>
              <option value="box">Хайрцаг</option>
              <option value="pack">Багц</option>
            </select>
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Авсан үнэ / нэгжийн өртөг ₮
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.costPrice}
              onChange={(event) =>
                setForm({ ...form, costPrice: event.target.value })
              }
              className={inputClass}
            />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Зарах үнэ ₮ *
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={form.price}
              onChange={(event) =>
                setForm({ ...form, price: event.target.value })
              }
              className={inputClass}
            />
          </label>
          <div className="sm:col-span-2">
            <WarehouseCategoryPicker
              value={form.businessCategoryId}
              onChange={(businessCategoryId) =>
                setForm((current) => ({ ...current, businessCategoryId }))
              }
            />
          </div>
          <label className="text-sm font-semibold text-slate-700">
            Анхны үлдэгдэл *
            <input
              required
              type="number"
              min="1"
              step="1"
              value={form.quantity}
              onChange={(event) =>
                setForm({ ...form, quantity: event.target.value })
              }
              className={inputClass}
            />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Доод үлдэгдэл
            <input
              required
              type="number"
              min="0"
              step="1"
              value={form.minQuantity}
              onChange={(event) =>
                setForm({ ...form, minQuantity: event.target.value })
              }
              className={inputClass}
            />
          </label>
          <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
            Агуулахын байрлал
            <input
              maxLength={200}
              value={form.location}
              onChange={(event) =>
                setForm({ ...form, location: event.target.value })
              }
              className={inputClass}
              placeholder="Жишээ: A-01"
            />
          </label>
          <ProductImageEditor
            images={images}
            productName={form.name || "Шинэ бараа"}
            uploading={uploading}
            error={imageError}
            onAdd={upload}
            onRemove={(index) =>
              setImages((current) => current.filter((_, i) => i !== index))
            }
          />
          <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
            Тайлбар
            <textarea
              maxLength={5000}
              value={form.description}
              onChange={(event) =>
                setForm({ ...form, description: event.target.value })
              }
              className={`${inputClass} h-24 py-3`}
            />
          </label>
        </fieldset>
        <div className="sticky bottom-0 flex justify-end gap-3 border-t border-slate-100 bg-white px-5 py-4 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            disabled={saving || uploading}
            className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            Болих
          </button>
          <button
            type="submit"
            disabled={saving || uploading}
            className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {(saving || uploading) && (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            {saving
              ? "Хадгалж байна..."
              : uploading
                ? "Зураг хуулж байна..."
                : "Бараа нэмэх"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
