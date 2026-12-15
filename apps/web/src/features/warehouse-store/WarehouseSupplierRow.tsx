"use client";

import { ChevronLeft, ChevronRight, Package, Truck } from "lucide-react";
import { useRef } from "react";
import { SharedProductCard } from "@/features/shared-store/SharedProductCard";
import type { BasketLine, SharedProduct } from "@/features/shared-store/types";
import type { WarehouseSupplier } from "./useWarehouseSuppliers";

export function WarehouseSupplierRow({
  supplier,
  products,
  lines,
  onSelect,
  onAdd,
  onDetail,
}: {
  supplier: WarehouseSupplier;
  products: SharedProduct[];
  lines: BasketLine[];
  onSelect: () => void;
  onAdd: (product: SharedProduct) => void;
  onDetail: (product: SharedProduct) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scroll = (direction: number) =>
    ref.current?.scrollBy({
      left: direction * ref.current.clientWidth * 0.85,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  return (
    <section
      aria-label={supplier.name}
      className="min-w-0 rounded-3xl border border-slate-100 bg-white p-4 sm:p-6"
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-orange-50 text-orange-700">
            <Truck size={26} />
          </span>
          <div className="min-w-0">
            <h2 className="break-words text-lg font-black text-slate-950 sm:text-xl">
              {supplier.name}
            </h2>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
              <Package size={13} />
              {supplier.productCount} бараа · Төв агуулах
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onSelect}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-700 hover:border-orange-300 hover:text-orange-700"
        >
          Нийлүүлэгчийн бараа <ChevronRight size={16} />
        </button>
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-[180px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)]">
        <div className="hidden flex-col justify-between rounded-2xl bg-gradient-to-br from-slate-950 to-slate-800 p-6 text-white lg:flex">
          <Truck size={38} className="text-orange-400" strokeWidth={1.5} />
          <div>
            <p className="text-xs font-semibold text-orange-300">НИЙЛҮҮЛЭГЧ</p>
            <p className="mt-3 break-words text-xl font-black">
              {supplier.name}
            </p>
            <p className="mt-3 text-xs leading-5 text-slate-300">
              Төв агуулахаас нэг дороос сонгоорой.
            </p>
          </div>
        </div>
        <div className="min-w-0">
          <div className="mb-3 flex justify-end gap-2">
            {[-1, 1].map((direction) => (
              <button
                key={direction}
                type="button"
                onClick={() => scroll(direction)}
                aria-label={`${supplier.name}: ${direction < 0 ? "өмнөх" : "дараагийн"} бараа`}
                className="flex size-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-orange-50"
              >
                {direction < 0 ? (
                  <ChevronLeft size={18} />
                ) : (
                  <ChevronRight size={18} />
                )}
              </button>
            ))}
          </div>
          <div
            ref={ref}
            tabIndex={0}
            aria-label={`${supplier.name} бараанууд`}
            className="grid auto-cols-[minmax(160px,65vw)] grid-flow-col gap-3 overflow-x-auto pb-3 focus-visible:outline-orange-600 sm:auto-cols-[210px]"
          >
            {products.map((product) => (
              <SharedProductCard
                key={product.id}
                product={product}
                quantity={
                  lines.find((line) => line.product.id === product.id)
                    ?.quantity ?? 0
                }
                onAdd={() => onAdd(product)}
                onDetail={() => onDetail(product)}
              />
            ))}
            {products.length < supplier.productCount && (
              <button
                type="button"
                onClick={onSelect}
                className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-3xl border border-dashed border-orange-200 bg-orange-50 text-sm font-bold text-orange-800"
              >
                <ChevronRight size={28} />
                Бүх {supplier.productCount} бараа
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
