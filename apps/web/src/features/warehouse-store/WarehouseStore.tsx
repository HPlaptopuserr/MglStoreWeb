"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ChevronRight,
  Loader2,
  Search,
  ShoppingBag,
  Warehouse,
} from "lucide-react";
import { useWarehouseSuppliers } from "./useWarehouseSuppliers";
import { WarehouseSupplierRow } from "./WarehouseSupplierRow";
import { useSharedBasket } from "@/features/shared-store/useSharedBasket";
import { SharedProductDetail } from "@/features/shared-store/SharedProductDetail";
import { SharedBasket } from "@/features/shared-store/SharedBasket";
import { StoreDialog } from "@/features/shared-store/StoreDialog";
import type { SharedProduct } from "@/features/shared-store/types";

export function WarehouseStore() {
  const catalog = useWarehouseSuppliers();
  const basket = useSharedBasket();
  const [detail, setDetail] = useState<SharedProduct | null>(null);
  const [basketOpen, setBasketOpen] = useState(false);
  const groups = (catalog.data?.suppliers ?? []).filter((supplier) =>
    catalog.data?.products.some(
      (product) => product.supplier.id === supplier.id,
    ),
  );
  return (
    <div className="min-h-screen bg-slate-50 pb-10">
      <div className="container mx-auto px-4 py-6 lg:px-8">
        <nav
          aria-label="Хуудасны зам"
          className="mb-5 flex items-center gap-2 text-xs text-slate-500"
        >
          <Link href="/">Нүүр</Link>
          <ChevronRight size={12} />
          <Link href="/stores">Дэлгүүрүүд</Link>
          <ChevronRight size={12} />
          <span aria-current="page">Төв агуулах</span>
        </nav>
        <div className="mb-6 rounded-3xl border border-orange-100 bg-white p-5 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div>
              <p className="mb-3 flex items-center gap-2 text-xs font-bold text-orange-700">
                <Warehouse size={18} />
                MGL STORE
              </p>
              <h1 className="text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
                Төв агуулах
              </h1>
              <p className="mt-3 text-sm leading-6 text-slate-500">
                Нийлүүлэгчдийн барааг нэг дороос үзэж, сагсандаа нэмээрэй.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBasketOpen(true)}
              className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-orange-500 px-5 text-sm font-bold text-white hover:bg-orange-600"
            >
              <ShoppingBag size={18} />
              Сагс · {basket.count}
            </button>
          </div>
          <div className="mt-6 grid gap-3 md:grid-cols-2">
            <label className="flex min-h-12 items-center gap-2 rounded-xl border border-slate-200 px-4">
              <Search size={18} className="shrink-0 text-slate-400" />
              <span className="sr-only">Агуулахын бараа хайх</span>
              <input
                value={catalog.search}
                onChange={(event) => catalog.setSearch(event.target.value)}
                placeholder="Агуулахын бараа хайх..."
                className="min-w-0 flex-1 bg-transparent py-3 text-sm outline-none"
              />
            </label>
            <label className="sr-only" htmlFor="warehouse-supplier">
              Нийлүүлэгч сонгох
            </label>
            <select
              id="warehouse-supplier"
              value={catalog.supplier}
              onChange={(event) => catalog.setSupplier(event.target.value)}
              className="min-h-12 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-4 text-sm text-slate-700"
            >
              <option value="">Бүх нийлүүлэгчид</option>
              {catalog.data?.suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name} ({supplier.productCount})
                </option>
              ))}
            </select>
          </div>
        </div>
        <p
          role="status"
          aria-live="polite"
          className="mb-3 min-h-5 text-sm text-emerald-800"
        >
          {basket.notice}
        </p>
        {catalog.error ? (
          <div
            role="alert"
            className="rounded-2xl border border-red-100 bg-white p-8 text-center"
          >
            <p className="text-sm text-red-700">{catalog.error}</p>
            <button
              type="button"
              onClick={catalog.retry}
              className="mt-4 rounded-xl bg-slate-900 px-5 py-3 text-sm font-bold text-white"
            >
              Дахин оролдох
            </button>
          </div>
        ) : null}
        {catalog.loading && !catalog.data?.products.length ? (
          <div
            role="status"
            className="flex items-center justify-center gap-3 py-20 text-sm text-slate-500"
          >
            <Loader2
              className="animate-spin motion-reduce:animate-none"
              size={20}
            />
            Нийлүүлэгчдийн барааг ачаалж байна...
          </div>
        ) : !catalog.error && !groups.length ? (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <Warehouse className="mx-auto mb-4 text-slate-300" size={36} />
            <p className="font-bold text-slate-700">
              {catalog.data?.configured === false
                ? "Төв агуулахын каталог удахгүй нээгдэнэ"
                : "Бараа олдсонгүй"}
            </p>
            <p className="mt-2 text-sm text-slate-500">
              {catalog.search
                ? "Хайлтын үгээ өөрчлөөд дахин оролдоорой."
                : "Нийтэд харагдах бараа нэмэгдэх үед энд харагдана."}
            </p>
          </div>
        ) : null}
        <div className="space-y-6">
          {groups.map((supplier) => (
            <WarehouseSupplierRow
              key={supplier.id}
              supplier={supplier}
              products={
                catalog.data?.products.filter(
                  (product) => product.supplier.id === supplier.id,
                ) ?? []
              }
              lines={basket.lines}
              onSelect={() => catalog.setSupplier(supplier.id)}
              onAdd={basket.add}
              onDetail={setDetail}
            />
          ))}
        </div>
        {catalog.data?.hasMore && !catalog.error && (
          <div className="mt-6 text-center">
            <button
              type="button"
              disabled={catalog.loading}
              onClick={catalog.loadMore}
              className="min-h-12 rounded-xl border border-slate-200 bg-white px-6 text-sm font-bold text-slate-700 disabled:opacity-50"
            >
              {catalog.loading
                ? "Ачаалж байна..."
                : catalog.supplier
                  ? "Дараагийн бараанууд"
                  : "Бусад нийлүүлэгчид"}
            </button>
          </div>
        )}
      </div>
      {detail && (
        <SharedProductDetail
          product={detail}
          onClose={() => setDetail(null)}
          onAdd={() => {
            basket.add(detail);
            setDetail(null);
          }}
        />
      )}
      {basketOpen && (
        <StoreDialog title="Таны сагс" onClose={() => setBasketOpen(false)}>
          <SharedBasket
            basket={basket}
            onCheckout={() =>
              window.location.assign("/shared-store?basket=open")
            }
          />
        </StoreDialog>
      )}
    </div>
  );
}
