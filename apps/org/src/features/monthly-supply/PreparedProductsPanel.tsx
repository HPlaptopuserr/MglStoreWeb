"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import {
  MenuStatusFilter,
  type MenuStatus,
} from "@/components/restaurant/MenuProductControls";
import type { SupplyProductChoice } from "./supply-recipes";
import { compareSupplyNames } from "./supply-categories";

export function PreparedProductsPanel({
  products,
  archivedRecipes,
  onEdit,
}: {
  products: SupplyProductChoice[];
  archivedRecipes: SupplyProductChoice[];
  onEdit: (product: SupplyProductChoice) => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<MenuStatus>("selling");
  const matchingStatus =
    status === "archived"
      ? archivedRecipes
      : products.filter(
          (product) => product.isActive === (status === "selling"),
        );
  const query = search.trim().toLocaleLowerCase();
  const visible = matchingStatus
    .filter((product) => product.name.toLocaleLowerCase().includes(query))
    .sort(compareSupplyNames);
  const missing = matchingStatus.filter((product) => !product.recipe).length;
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MenuStatusFilter
          products={products}
          archivedCount={archivedRecipes.length}
          value={status}
          onChange={setStatus}
        />
        <input
          type="search"
          aria-label="Орцоор бэлтгэдэг бүтээгдэхүүн хайх"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Хоол, кофе, ундааны нэрээр хайх"
          className="min-h-10 w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        {missing > 0 && (
          <p role="status" className="text-sm text-amber-800">
            Жоргүй бүтээгдэхүүн {missing}
          </p>
        )}
      </div>
      {!visible.length ? (
        <p className="py-6 text-sm text-slate-500">
          {matchingStatus.length
            ? "Хайлтад тохирох бүтээгдэхүүн алга."
            : status === "archived"
              ? "Менюгээс хассан бүтээгдэхүүний жор алга."
              : status === "paused"
                ? "Түр зогсоосон бүтээгдэхүүн алга."
                : "Энэ ангилалд худалдаанд байгаа бүтээгдэхүүн алга."}
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((product) => (
            <li
              key={product.id}
              className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"
            >
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold">
                  {product.name}
                </p>
                <p
                  className={`mt-1 text-xs ${product.recipe ? "text-emerald-700" : "text-amber-800"}`}
                >
                  {product.recipe
                    ? `${product.recipe.ingredients.length} орц · ${product.recipe.yieldQuantity} ${product.recipe.servingLabel}`
                    : "Жор оруулаагүй"}
                </p>
              </div>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => onEdit(product)}
                aria-label={`${product.name} орц, жор засах`}
                className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-200 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
              >
                <Pencil className="size-3.5" aria-hidden="true" />
                Орц, жор
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
