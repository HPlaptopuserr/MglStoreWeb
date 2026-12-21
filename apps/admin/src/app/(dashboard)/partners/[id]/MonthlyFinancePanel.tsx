"use client";

import { useState, type FormEvent } from "react";
import {
  currentWarehouseMonth,
  financeAmountKeys,
  financeAmountLabels,
  type FinanceEditorData,
} from "@mgl/types";
import { API, adminFetch, getApiErrorMessage } from "@/lib/api";
import { useAdminResource } from "@/lib/use-admin-resource";

const field =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-indigo-600";
function formatMnt(value: string) {
  const [whole, fraction = ""] = value.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimals = fraction.replace(/0+$/, "");
  return `${grouped}${decimals ? "." + decimals : ""} ₮`;
}

function FinanceForm({
  initial,
  url,
  onDirty,
  onSaving,
  onReload,
}: {
  initial: FinanceEditorData;
  url: string;
  onDirty: (dirty: boolean) => void;
  onSaving: (saving: boolean) => void;
  onReload: () => void;
}) {
  const [data, setData] = useState(initial);
  const [amounts, setAmounts] = useState(initial.inputs.amounts);
  const [salaries, setSalaries] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      initial.inputs.salaries.map((row) => [row.memberId, row.amount]),
    ),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const employees = new Map(
    [...data.employees, ...data.inputs.salaries].map((e) => [
      e.memberId,
      e.name,
    ]),
  );
  const { report } = data;
  function changed() {
    setSaved(false);
    onDirty(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || conflict) return;
    setSaving(true);
    onSaving(true);
    setError("");
    setSaved(false);
    try {
      const response = await adminFetch(url, {
        method: "PUT",
        body: JSON.stringify({
          version: data.version,
          inputs: {
            amounts,
            salaries: Object.entries(salaries)
              .filter(([, amount]) => amount !== "")
              .map(([memberId, amount]) => ({ memberId, amount })),
          },
        }),
      });
      if (!response.ok) {
        setConflict(response.status === 409);
        throw new Error(
          await getApiErrorMessage(response, "Сарын дүнг хадгалж чадсангүй."),
        );
      }
      const result: FinanceEditorData = await response.json();
      setData(result);
      setSaved(true);
      onDirty(false);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Сарын дүнг хадгалж чадсангүй.",
      );
    } finally {
      setSaving(false);
      onSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <dl className="grid gap-3 sm:grid-cols-3">
        {(
          [
            ["Бүртгэсэн орлого", report.income],
            ["Бүртгэсэн зарлага", report.expenses],
            ["Ашиг / алдагдал", report.result],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs text-slate-600">{label}</dt>
            <dd className="mt-1 font-semibold tabular-nums">
              {value === null ? "Бүртгэл хүлээгдэж байна" : formatMnt(value)}
            </dd>
          </div>
        ))}
      </dl>
      <fieldset disabled={saving || conflict} className="space-y-5">
        <legend className="text-sm font-semibold">Сарын нэмэлт дүн (₮)</legend>
        <p className="text-sm text-slate-600">
          POS, төлөгдсөн онлайн захиалгын орлого болон POS-д хадгалсан өртгийг
          автоматаар тооцно. Нэмэлт өртөгт зөвхөн онлайн захиалга болон өртөг
          дутуу борлуулалтын өртгийг оруулна.
        </p>
        {(report.uncostedPosLines > 0 || report.onlineOrderCount > 0) && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Нэмэлт өртөг шалгах онлайн захиалга {report.onlineOrderCount},
            өртөггүй POS мөр {report.uncostedPosLines}.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {financeAmountKeys.map((key) => (
            <label key={key} className="text-sm text-slate-700">
              {financeAmountLabels[key]}
              <input
                type="number"
                min="0"
                step="0.01"
                required
                className={field}
                value={amounts[key]}
                onChange={(event) => {
                  setAmounts({ ...amounts, [key]: event.target.value });
                  changed();
                }}
              />
            </label>
          ))}
        </div>
        <div>
          <h4 className="font-semibold">Ажилчдын сарын цалин</h4>
          <p className="mt-1 text-sm text-slate-600">
            Тухайн сард ногдох цалинг ажилтан тус бүрээр оруулна. Хоосон мөр
            тайланд орохгүй.
          </p>
          {employees.size === 0 && (
            <p className="py-3 text-sm text-slate-500">
              Энэ сард бүртгэлтэй ажилтан алга.
            </p>
          )}
          <div className="mt-3 max-h-80 divide-y overflow-y-auto">
            {Array.from(employees, ([id, name]) => (
              <label
                key={id}
                className="grid grid-cols-[minmax(0,1fr)_minmax(6rem,10rem)] items-center gap-3 py-2 text-sm"
              >
                <span className="break-words">{name}</span>
                <input
                  aria-label={name + " — сарын цалин"}
                  type="number"
                  min="0"
                  step="0.01"
                  className={field}
                  placeholder="Бүртгээгүй"
                  value={salaries[id] ?? ""}
                  onChange={(event) => {
                    setSalaries({ ...salaries, [id]: event.target.value });
                    changed();
                  }}
                />
              </label>
            ))}
          </div>
        </div>
        <button
          type="submit"
          className="rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
        >
          {saving ? "Хадгалж байна…" : "Сарын дүн хадгалах"}
        </button>
      </fieldset>
      {saved && (
        <p role="status" className="text-sm text-emerald-700">
          Сарын тайлан хадгалагдлаа.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {conflict && (
        <button
          type="button"
          className="text-sm font-semibold text-indigo-700"
          onClick={onReload}
        >
          Шинэ бүртгэлийг ачаалах
        </button>
      )}
    </form>
  );
}

export function MonthlyFinancePanel({
  organizationId,
  dirty,
  onDirtyChange,
}: {
  organizationId: string;
  dirty: boolean;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [month, setMonth] = useState(() => currentWarehouseMonth());
  const [saving, setSaving] = useState(false);
  const url =
    API +
    "/admin/organizations/" +
    encodeURIComponent(organizationId) +
    "/monthly-finance/" +
    month;
  const resource = useAdminResource<FinanceEditorData>(url);
  return (
    <section className="mt-5 space-y-5 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">
            Сарын санхүүгийн бүртгэл
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Энд хадгалсан дүн CEO болон ерөнхий захирлын тайланд харагдана.
          </p>
        </div>
        <label className="text-sm">
          Тайлант сар
          <input
            type="month"
            min="2000-01"
            max="2099-12"
            value={month}
            disabled={saving}
            className={field}
            onChange={(event) => {
              const value = event.target.value;
              if (
                !/^20\d{2}-(0[1-9]|1[0-2])$/.test(value) ||
                (dirty && !window.confirm("Хадгалаагүй сарын дүнг орхих уу?"))
              )
                return;
              onDirtyChange(false);
              setMonth(value);
            }}
          />
        </label>
      </div>
      {resource.loading && (
        <p role="status" className="text-sm text-slate-600">
          Сарын бүртгэлийг ачаалж байна…
        </p>
      )}
      {resource.error && (
        <div role="alert" className="text-sm text-red-700">
          {resource.error}{" "}
          <button type="button" onClick={resource.reload} className="underline">
            Дахин оролдох
          </button>
        </div>
      )}
      {resource.data && (
        <FinanceForm
          key={url}
          initial={resource.data}
          url={url}
          onDirty={onDirtyChange}
          onSaving={setSaving}
          onReload={() => {
            onDirtyChange(false);
            resource.reload();
          }}
        />
      )}
    </section>
  );
}
