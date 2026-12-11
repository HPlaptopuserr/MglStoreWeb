import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
export const fieldClass =
  "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100";
export const primaryClass =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryClass =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-700">
      {label}
      {children}
    </label>
  );
}
export function Toggle({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm">
      <input
        className="h-4 w-4 accent-indigo-600"
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
      />
      {label}
    </label>
  );
}

export function SaveButton({
  busy,
  disabled,
  label = "Хадгалаад үргэлжлүүлэх",
}: {
  busy: boolean;
  disabled: boolean;
  label?: string;
}) {
  return (
    <button className={primaryClass} disabled={disabled} type="submit">
      {busy && <Loader2 size={16} className="animate-spin" />}
      {label}
    </button>
  );
}
