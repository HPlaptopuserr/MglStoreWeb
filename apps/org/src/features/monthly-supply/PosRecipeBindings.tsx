"use client";

import {
  compatibleRecipeUnits,
  recipeBindingKey,
  type SupplyPosBinding,
} from "@mgl/types";
import type { MaterialDraft } from "./supply-draft";
import { compareSupplyNames } from "./supply-categories";
import type { RecipeBindingRow } from "./supply-recipes";

type Props = {
  materials: MaterialDraft[];
  rows: RecipeBindingRow[];
  bindings: SupplyPosBinding[];
  disabled: boolean;
  onChange: (bindings: SupplyPosBinding[]) => void;
};
const unitLabels = { g: "гр", kg: "кг", ml: "мл", l: "л", pcs: "ширхэг" };

export function PosRecipeBindings({
  materials,
  rows,
  bindings,
  disabled,
  onChange,
}: Props) {
  if (!rows.length)
    return (
      <p className="border-t border-slate-200 bg-white p-4 text-xs text-slate-600">
        Худалдаанд байгаа бүтээгдэхүүний жор алга.
      </p>
    );
  const byKey = new Map(
    bindings.map((binding) => [
      recipeBindingKey(
        binding.productId,
        binding.ingredientIndex,
        binding.ingredientName,
        binding.unit,
      ),
      binding,
    ]),
  );
  return (
    <section className="space-y-3 bg-white p-4" aria-label="POS орцын холбоос">
      {!materials.length && (
        <p className="text-sm font-semibold text-amber-800">
          Түүхий эдээ бүртгэнэ үү.
        </p>
      )}
      <fieldset disabled={disabled} className="min-w-0 overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm max-md:block md:min-w-[600px] [&_td]:border [&_td]:border-slate-200 [&_th]:border [&_th]:border-slate-300">
          <caption className="sr-only">Жорын орцын материалын холбоос</caption>
          <thead className="bg-slate-100 text-xs text-slate-600 max-md:sr-only">
            <tr>
              {[
                "Бүтээгдэхүүн",
                "Жорын орц",
                "Хэмжээ / гарц",
                "Хангамжийн материал",
              ].map((title) => (
                <th key={title} scope="col" className="px-3 py-2">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="max-md:block max-md:space-y-2">
            {rows.map((option) => {
              const { key } = option;
              const binding = byKey.get(key);
              const available = materials
                .filter(
                  (material) =>
                    material.name.trim() &&
                    compatibleRecipeUnits(
                      option.ingredient.unit,
                      material.unit,
                    ),
                )
                .sort(compareSupplyNames);
              return (
                <tr key={key} className="max-md:flex max-md:flex-wrap">
                  <td className="break-words px-3 py-2 font-medium max-md:w-full max-md:bg-slate-50">
                    {option.productName}
                  </td>
                  <td className="break-words px-3 py-2 max-md:min-w-0 max-md:flex-1">
                    {option.ingredient.name}
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {option.ingredient.quantity}{" "}
                    {unitLabels[option.ingredient.unit]} /{" "}
                    {option.yieldQuantity}
                  </td>
                  <td className="max-md:w-full">
                    <select
                      aria-label={`${option.productName} · ${option.ingredient.name} хангамжийн материал`}
                      value={
                        option.ingredient.materialId ??
                        binding?.materialId ??
                        ""
                      }
                      disabled={Boolean(option.ingredient.materialId)}
                      title={
                        option.ingredient.materialId
                          ? "Хангамжийн материалыг бүтээгдэхүүний жор дээр сонгосон"
                          : undefined
                      }
                      onChange={(event) => {
                        const other = bindings.filter(
                          (entry) => entry !== binding,
                        );
                        onChange(
                          event.target.value
                            ? [
                                ...other,
                                {
                                  productId: option.productId,
                                  ingredientIndex: option.ingredientIndex,
                                  ingredientName: option.ingredient.name,
                                  materialId: event.target.value,
                                  unit:
                                    option.ingredient.unit === "g"
                                      ? "kg"
                                      : option.ingredient.unit === "ml"
                                        ? "l"
                                        : option.ingredient.unit,
                                },
                              ]
                            : other,
                        );
                      }}
                      className="min-h-10 w-full border border-transparent bg-white px-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    >
                      <option value="">Материал сонгох</option>
                      {available.map((material) => (
                        <option key={material.id} value={material.id}>
                          {material.name} ({unitLabels[material.unit]})
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </fieldset>
    </section>
  );
}
