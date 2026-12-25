"use client";

import type { ReactNode } from "react";
import { SupplyDialog } from "./SupplyDialog";

type Props = {
  title: string;
  month: string;
  saving: boolean;
  status: string;
  canSave: boolean;
  error: string;
  onClose: () => void;
  children: ReactNode;
};

export function SupplyRegisterDialog({
  title,
  month,
  saving,
  status,
  canSave,
  error,
  onClose,
  children,
}: Props) {
  return (
    <SupplyDialog
      title={title}
      subtitle={month}
      focusInput
      busy={saving}
      error={error}
      onClose={onClose}
      footer={
        <>
          <p role="status" className="text-xs text-slate-500">
            {status}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="min-h-10 rounded-md border border-slate-300 px-4 text-sm font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Хаах
            </button>
            <button
              type="submit"
              form="monthly-supply-form"
              disabled={!canSave || saving}
              className="min-h-10 rounded-md bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-40"
            >
              {saving ? "Хадгалж байна…" : "Одоо хадгалах"}
            </button>
          </div>
        </>
      }
    >
      <div className="[&_td]:border [&_td]:border-slate-200 [&_th]:border [&_th]:border-slate-300">
        {children}
      </div>
    </SupplyDialog>
  );
}
