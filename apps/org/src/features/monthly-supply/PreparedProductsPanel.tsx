"use client";

import { useState } from "react";
import type { SupplyProductChoice } from "./PosRecipeBindings";

export function PreparedProductsPanel({
  products,
  onEdit,
}: {
  products: SupplyProductChoice[];
  onEdit: (product: SupplyProductChoice) => void;
}) {
  const [search, setSearch] = useState("");
  const visible = products.filter((product) =>
    product.name
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  const missing = products.filter((product) => !product.recipe).length;
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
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
          {products.length
            ? "Хайлтад тохирох бүтээгдэхүүн алга."
            : "Энэ ангилалд бүтээгдэхүүн алга."}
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
                onClick={() => onEdit(product)}
                aria-label={`${product.name} орц, жор засах`}
                className="min-h-10 shrink-0 rounded-lg border border-indigo-200 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
              >
                Орц, жор
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
