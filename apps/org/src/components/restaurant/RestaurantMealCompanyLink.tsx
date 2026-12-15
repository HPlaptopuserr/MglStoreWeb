"use client";

import { useState } from "react";
import { updateRestaurantMealContract } from "@/lib/restaurant-pos-api";

export function RestaurantMealCompanyLink({
  contractId,
  registerNo,
  onSaved,
}: {
  contractId: string;
  registerNo: string | null;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(registerNo ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <form
      className="mt-2 max-w-xs"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!value.trim() || saving) return;
        setSaving(true);
        setError("");
        try {
          await updateRestaurantMealContract({
            id: contractId,
            customerRegisterNo: value.trim(),
          });
          onSaved();
        } catch (failure) {
          setError(
            failure instanceof Error
              ? failure.message
              : "Регистр хадгалж чадсангүй.",
          );
        } finally {
          setSaving(false);
        }
      }}
    >
      <label
        htmlFor={`meal-company-${contractId}`}
        className="block text-xs font-medium text-slate-500"
      >
        Ажилчдын компанийн регистр
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={`meal-company-${contractId}`}
          required
          maxLength={20}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={saving}
          className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 px-2 text-sm font-medium"
        />
        <button
          type="submit"
          disabled={saving || !value.trim()}
          className="h-10 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white disabled:opacity-50"
        >
          {saving ? "Хадгалж байна…" : "Холбох"}
        </button>
      </div>
      {error && (
        <span
          role="alert"
          className="mt-1 block text-xs font-medium text-rose-700"
        >
          {error}
        </span>
      )}
    </form>
  );
}
