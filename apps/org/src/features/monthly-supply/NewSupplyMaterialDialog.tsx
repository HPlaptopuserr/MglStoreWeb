"use client";

import { useState, type FormEvent } from "react";
import {
  isSupplyMaterialCategory,
  SUPPLY_MATERIAL_CATEGORIES,
  SUPPLY_UNITS,
  type SupplyMaterialCategory,
} from "@mgl/types";
import { SupplyDialog } from "./SupplyDialog";
import { supplyCategoryLabels, unitLabels } from "./supply-categories";
import { newMaterial, type MaterialDraft } from "./supply-draft";

type Props = {
  month: string;
  initialName?: string;
  initialCategory?: SupplyMaterialCategory;
  onCreate: (item: MaterialDraft) => void | Promise<void>;
  onClose: () => void;
};

const input =
  "mt-1 min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500";

export function NewSupplyMaterialDialog({
  month,
  initialName = "",
  initialCategory,
  onCreate,
  onClose,
}: Props) {
  const [item, setItem] = useState(() => ({
    ...newMaterial(initialCategory),
    name: initialName,
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const name = item.name.trim().replace(/\s+/g, " ");
    if (!name) {
      setError("Түүхий эдийн нэрээ оруулна уу.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onCreate({ ...item, name });
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Түүхий эд нэмж чадсангүй.",
      );
      setSaving(false);
    }
  };

  return (
    <SupplyDialog
      title="Түүхий эд нэмэх"
      subtitle={month}
      compact
      focusInput
      busy={saving}
      error={error}
      onClose={onClose}
    >
      <form onSubmit={(event) => void submit(event)} className="space-y-4 p-5">
        <fieldset
          disabled={saving}
          className="grid grid-cols-2 gap-3 text-xs font-semibold text-slate-700"
        >
          <label className="col-span-2">
            Түүхий эдийн нэр
            <input
              required
              maxLength={160}
              value={item.name}
              onChange={(event) =>
                setItem({ ...item, name: event.target.value })
              }
              className={input}
            />
          </label>
          <label>
            Нэгж
            <select
              value={item.unit}
              onChange={(event) => {
                const unit = SUPPLY_UNITS.find(
                  (value) => value === event.target.value,
                );
                if (unit) setItem({ ...item, unit });
              }}
              className={input}
            >
              {SUPPLY_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {unitLabels[unit]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Ангилал
            <select
              value={item.category ?? ""}
              onChange={(event) => {
                const category = event.target.value;
                setItem({
                  ...item,
                  category: isSupplyMaterialCategory(category)
                    ? category
                    : null,
                });
              }}
              className={input}
            >
              <option value="">Автомат</option>
              {SUPPLY_MATERIAL_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {supplyCategoryLabels[category]}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-10 rounded-md border border-slate-300 px-4 text-sm font-semibold hover:bg-slate-50 disabled:opacity-40"
          >
            Болих
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-10 rounded-md bg-indigo-600 px-5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            {saving ? "Нэмж байна…" : "Нэмэх"}
          </button>
        </div>
      </form>
    </SupplyDialog>
  );
}
