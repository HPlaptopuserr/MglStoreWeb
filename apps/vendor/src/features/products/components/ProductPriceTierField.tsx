"use client";

import { useId, useState } from "react";
import {
  calculateProductTierPrice,
  isProductPriceTier,
  PRODUCT_PRICE_TIERS,
  type ProductPriceTier,
} from "@mgl/types";

interface Props {
  costPrice: string;
  value: ProductPriceTier | null;
  disabled?: boolean;
  onChange: (tier: ProductPriceTier | null) => void;
}

export function ProductPriceTierField({
  costPrice,
  value,
  disabled,
  onChange,
}: Props) {
  const id = useId();
  const [expanded, setExpanded] = useState(value !== null);
  const cost = Number(costPrice);
  const validCost =
    costPrice.trim() !== "" && calculateProductTierPrice(cost, "F") !== null;
  const price =
    value && validCost ? calculateProductTierPrice(cost, value) : null;
  const error = !validCost
    ? "Үнийн ангилал ашиглахын өмнө авсан үнийг 0-ээс их дүнгээр оруулна уу."
    : value && price === null
      ? "Авсан үнэ хэт их байна. Дүнгээ шалгана уу."
      : null;

  return (
    <details
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 sm:col-span-2"
    >
      <summary className="cursor-pointer rounded text-sm font-semibold text-slate-800 focus-visible:outline-2 focus-visible:outline-emerald-600">
        Үнийн ангилал ·{" "}
        {value
          ? `${PRODUCT_PRICE_TIERS[value].label} (+${PRODUCT_PRICE_TIERS[value].markupPercent}%)`
          : "Ашиглахгүй"}
      </summary>
      <div className="mt-3 space-y-3">
        <label
          htmlFor={id}
          className="block text-sm font-medium text-slate-700"
        >
          Авсан үнэ дээр нэмэх хувь
        </label>
        <select
          id={id}
          value={value ?? ""}
          disabled={disabled}
          aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
          aria-invalid={Boolean(value && error)}
          onChange={(event) =>
            onChange(
              isProductPriceTier(event.target.value)
                ? event.target.value
                : null,
            )
          }
          className="h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 disabled:opacity-50"
        >
          <option value="">Ангилал ашиглахгүй · Үнэ гараар оруулах</option>
          {Object.entries(PRODUCT_PRICE_TIERS).map(([tier, config]) => (
            <option key={tier} value={tier}>
              {config.label} · +{config.markupPercent}%
            </option>
          ))}
        </select>
        <p id={`${id}-help`} className="text-xs leading-relaxed text-slate-600">
          Зарах үнэ = авсан үнэ + сонгосон хувь. Ангилал сонгоход өмнөх зарах
          үнийг шинэчилнэ. Ангилал ашиглахгүй бол үнийг гараар оруулж болно.
        </p>
        {expanded && error && (
          <p id={`${id}-error`} role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {value && price !== null && (
          <p role="status" className="text-sm font-semibold text-emerald-800">
            {cost.toLocaleString("mn-MN")}₮ +{" "}
            {PRODUCT_PRICE_TIERS[value].markupPercent}% ={" "}
            {price.toLocaleString("mn-MN", { maximumFractionDigits: 2 })}₮
          </p>
        )}
      </div>
    </details>
  );
}
