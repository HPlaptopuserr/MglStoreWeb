import type { RecipeSaleSource, SupplyPosBinding } from "@mgl/types";
import { PosRecipeBindings } from "./PosRecipeBindings";
import { recipeBindingRows, type SupplyProductChoice } from "./supply-recipes";
import { productCategory, supplyCategoryLabels } from "./supply-categories";
import type { MaterialDraft } from "./supply-draft";

type Props = {
  products: SupplyProductChoice[];
  sources: RecipeSaleSource[];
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
  materials,
  bindings,
  issues,
  uncapturedSaleLines,
  refreshError,
  disabled,
  onChange,
}: Props) {
  const byId = new Map(products.map((item) => [item.id, item]));
  const rows = recipeBindingRows(products, sources);
  const sold = new Map<
    string,
    {
      id: string;
      name: string;
      servings: number;
      category: ReturnType<typeof productCategory>;
    }
  >();
  for (const source of sources) {
    const current = sold.get(source.productId);
    sold.set(source.productId, {
      id: source.productId,
      name: source.productName,
      servings: (current?.servings ?? 0) + source.servings,
      category: productCategory(byId.get(source.productId) ?? source),
    });
  }
  const groups = (["KITCHEN", "COFFEE_SHOP"] as const)
    .map((category) => ({
      category,
      rows: [...sold.values()]
        .filter((item) => item.category === category)
        .sort(
          (a, b) =>
            b.servings - a.servings || a.name.localeCompare(b.name, "mn"),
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
      {sold.size === 0 && (
        <p className="text-sm text-slate-500">Жортой борлуулалт алга.</p>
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
                <tr key={row.id}>
                  <th scope="row" className="break-words px-3 py-2 font-medium">
                    {row.name}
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
