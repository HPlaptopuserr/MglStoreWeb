import { Pencil } from "lucide-react";
import type { RecipeSaleSource, SupplyPosBinding } from "@mgl/types";
import { PosRecipeBindings } from "./PosRecipeBindings";
import { recipeBindingRows, type SupplyProductChoice } from "./supply-recipes";
import { supplyCategoryLabels, type MenuSale } from "./supply-categories";
import type { MaterialDraft } from "./supply-draft";

type Props = {
  products: SupplyProductChoice[];
  sources: RecipeSaleSource[];
  sales: MenuSale[];
  onEdit: (product: SupplyProductChoice) => void;
  materials: MaterialDraft[];
  bindings: SupplyPosBinding[];
  issues: { productName: string; servings: number; message: string }[];
  uncapturedSaleLines: number;
  refreshError: string;
  disabled: boolean;
  onChange: (bindings: SupplyPosBinding[]) => void;
};

const qty = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 6 });

export function SupplyPosReport({
  products,
  sources,
  sales,
  onEdit,
  materials,
  bindings,
  issues,
  uncapturedSaleLines,
  refreshError,
  disabled,
  onChange,
}: Props) {
  const rows = recipeBindingRows(products, sources);
  const groups = (["KITCHEN", "COFFEE_SHOP"] as const)
    .map((category) => ({
      category,
      rows: sales
        .filter((item) => item.category === category)
        .sort(
          (a, b) =>
            b.servings - a.servings ||
            a.product.name.localeCompare(b.product.name, "mn"),
        ),
    }))
    .filter((group) => group.rows.length > 0);

  return (
    <div className="space-y-4 p-4 sm:p-5">
      {refreshError && (
        <p role="alert" className="text-sm text-amber-800">
          {refreshError}
        </p>
      )}
      {uncapturedSaleLines > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Энэ сарын {uncapturedSaleLines} борлуулалтын мөрд жор хадгалаагүй тул
          орцыг хасаагүй.
        </p>
      )}
      {issues.map((issue, index) => (
        <p key={index} role="alert" className="text-sm text-amber-900">
          {issue.productName} · {qty.format(issue.servings)} · {issue.message}
        </p>
      ))}
      <details
        open={issues.length > 0}
        className="rounded-lg border border-slate-200"
      >
        <summary className="cursor-pointer px-3 py-3 text-sm font-semibold">
          Орцын холбоос
        </summary>
        <PosRecipeBindings
          rows={rows.current}
          materials={materials}
          bindings={bindings}
          disabled={disabled}
          onChange={onChange}
        />
      </details>
      {rows.pending.length > 0 && (
        <details open className="rounded-lg border border-amber-200">
          <summary className="cursor-pointer px-3 py-3 text-sm font-semibold text-amber-900">
            Өмнөх борлуулалтын дутуу холбоос
          </summary>
          <PosRecipeBindings
            rows={rows.pending}
            materials={materials}
            bindings={bindings}
            disabled={disabled}
            onChange={onChange}
          />
        </details>
      )}
      {sales.length === 0 && (
        <p className="text-sm text-slate-500">
          Менюд байгаа бүтээгдэхүүний жортой борлуулалт алга.
        </p>
      )}
      <div
        className={`grid items-start gap-4 ${groups.length > 1 ? "md:grid-cols-2" : ""}`}
      >
        {groups.map(({ category, rows }) => (
          <table key={category} className="w-full text-left text-sm">
            <caption className="pb-2 text-left font-bold">
              {supplyCategoryLabels[category]} · {rows.length}
            </caption>
            <thead className="bg-slate-100 text-xs text-slate-600">
              <tr>
                <th scope="col" className="px-3 py-2">
                  Бүтээгдэхүүн
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  Зарсан тоо
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => (
                <tr key={row.product.id}>
                  <th scope="row" className="px-3 py-1 font-medium">
                    <div className="flex items-center gap-1">
                      <span className="min-w-0 break-words">
                        {row.product.name}
                      </span>
                      <button
                        type="button"
                        title="Орц, жор засах"
                        aria-label={`${row.product.name} орц, жор засах`}
                        aria-haspopup="dialog"
                        disabled={disabled}
                        onClick={() => onEdit(row.product)}
                        className="flex size-9 shrink-0 items-center justify-center rounded-md text-indigo-700 hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-40"
                      >
                        <Pencil className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                  </th>
                  <td className="px-3 py-2 text-right font-bold tabular-nums">
                    {qty.format(row.servings)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </div>
  );
}
