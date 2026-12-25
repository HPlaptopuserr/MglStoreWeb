import type { SupplyMaterialCategory } from "@mgl/types";
import {
  matchesSupplyFilter,
  supplyCategoryLabels,
  type SupplyFilter,
} from "./supply-categories";

export const supplyFilterLabels: Record<SupplyFilter, string> = {
  ALL: "Бүгд",
  KITCHEN: supplyCategoryLabels.KITCHEN,
  COFFEE_SHOP: supplyCategoryLabels.COFFEE_SHOP,
  UNASSIGNED: "Ангилаагүй",
};

type Props = {
  categories: (SupplyMaterialCategory | undefined)[];
  value: SupplyFilter;
  onChange: (filter: SupplyFilter) => void;
};

export function SupplyCategoryFilter({ categories, value, onChange }: Props) {
  const filters: SupplyFilter[] = ["ALL", "KITCHEN", "COFFEE_SHOP"];
  if (value === "UNASSIGNED" || categories.includes(undefined))
    filters.push("UNASSIGNED");

  return (
    <div
      role="group"
      aria-label="Ангиллаар шүүх"
      className="flex flex-wrap gap-1 sm:gap-1.5"
    >
      {filters.map((filter) => (
        <button
          key={filter}
          type="button"
          aria-pressed={value === filter}
          onClick={() => onChange(filter)}
          className={`inline-flex min-h-10 items-center gap-1 rounded-md border px-1.5 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 sm:gap-1.5 sm:px-3 sm:text-sm ${
            value === filter
              ? "border-indigo-300 bg-indigo-50 text-indigo-800"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          {supplyFilterLabels[filter]}
          <span className="text-xs tabular-nums">
            {
              categories.filter((category) =>
                matchesSupplyFilter(category, filter),
              ).length
            }
          </span>
        </button>
      ))}
    </div>
  );
}
