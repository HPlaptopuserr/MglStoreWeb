"use client";
import { useRef, useState, type FormEvent } from "react";
import { ListChecks, Plus, Trash2 } from "lucide-react";
import { useSohLoad, useSohRequest } from "./hooks";
import { money, type ServiceItem, type ServiceTemplate } from "./types";
import { Field, Notice, SectionHeader, Status, ghost, panel, primary, region, secondary } from "./ui";

type DraftItem = ServiceItem & { id: number };
type DraftTemplate = { id: number; items: DraftItem[] };
const emptyItem = (id: number): DraftItem => ({ id, name: "", amount: "" });

export function ServiceTemplates({ associationId }: { associationId: string }) {
  const path = `/associations/${associationId}/service-templates`;
  const state = useSohLoad<{ templates: ServiceTemplate[] }>(path);
  return (
    <section className={`${panel} lg:col-span-2`}>
      <SectionHeader
        icon={ListChecks}
        title="Нэхэмжлэлийн задаргааны загвар"
        description="Үйлчилгээний нэр, дүнг оруулна. Нийлбэр нь айлын сарын тарифтай таарвал шинэ нэхэмжлэлд энэ задаргаа орно."
      />
      {state.data ? (
        <TemplateForm path={path} initialTemplates={state.data.templates} />
      ) : (
        <div className="mt-4">
          <Status error={state.error} loading={state.loading} retry={state.refresh} />
        </div>
      )}
    </section>
  );
}

function TemplateForm({ path, initialTemplates }: { path: string; initialTemplates: ServiceTemplate[] }) {
  const request = useSohRequest();
  const nextId = useRef(1000);
  const [drafts, setDrafts] = useState<DraftTemplate[]>(() =>
    initialTemplates.map((template, index) => ({
      id: index,
      items: template.items.map((item, itemIndex) => ({ ...item, id: itemIndex })),
    })),
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const busy = useRef(false);

  function updateItems(templateId: number, update: (items: DraftItem[]) => DraftItem[]) {
    setDrafts((current) => current.map((template) =>
      template.id === templateId ? { ...template, items: update(template.items) } : template,
    ));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await request(path, {
        method: "PUT",
        body: JSON.stringify({
          templates: drafts.map(({ items }) => ({ items: items.map(({ name, amount }) => ({ name, amount })) })),
        }),
      });
      setMessage("Загвар хадгалагдлаа. Дараагийн нэхэмжлэлд үйлчилнэ.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Загвар хадгалахад алдаа гарлаа.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)} className="mt-5">
      <fieldset disabled={saving} onChange={() => { setMessage(""); setError(""); }} className="space-y-4">
        {!drafts.length && <p className="text-sm text-slate-500">Задаргааны загвар бүртгэгдээгүй байна.</p>}
        {drafts.map(({ id, items }, index) => {
          const total = items.reduce((cents, item) => cents + Math.round(Number(item.amount) * 100), 0) / 100;
          return (
            <fieldset key={id} className={region} aria-label={`${index + 1}-р загвар`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-slate-900">Сарын тариф · {money(total)}</p>
                <button type="button" className={ghost} onClick={() => {
                  setDrafts((current) => current.filter((template) => template.id !== id));
                  setMessage("");
                }}>
                  <Trash2 size={15} aria-hidden="true" /> Загвар хасах
                </button>
              </div>
              <div className="mt-2 space-y-3">
                {items.map((item) => (
                  <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(7rem,12rem)_auto]">
                    <div className="col-span-2 sm:col-span-1">
                      <Field label="Үйлчилгээний нэр" required maxLength={120} value={item.name} onChange={(event) => {
                        const name = event.target.value;
                        updateItems(id, (current) => current.map((row) => row.id === item.id ? { ...row, name } : row));
                      }} />
                    </div>
                    <Field label="Дүн (₮)" type="number" inputMode="decimal" required min="0.01" max="999999999.99" step="0.01" value={item.amount} onChange={(event) => {
                      const amount = event.target.value;
                      updateItems(id, (current) => current.map((row) => row.id === item.id ? { ...row, amount } : row));
                    }} />
                    <button type="button" aria-label={item.name ? `${item.name} үйлчилгээг хасах` : "Мөр хасах"} disabled={items.length === 1} className={`${ghost} h-11 w-11 px-0`} onClick={() => {
                      updateItems(id, (current) => current.filter((row) => row.id !== item.id));
                      setMessage("");
                    }}>
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" disabled={items.length >= 20} className={`${ghost} mt-3`} onClick={() => {
                const item = emptyItem(nextId.current++);
                updateItems(id, (current) => [...current, item]);
                setMessage("");
              }}>
                <Plus size={16} aria-hidden="true" /> Үйлчилгээ нэмэх
              </button>
            </fieldset>
          );
        })}
        <div className="flex flex-wrap justify-between gap-3">
          <button type="button" disabled={drafts.length >= 12} className={secondary} onClick={() => {
            const draft = { id: nextId.current++, items: [emptyItem(nextId.current++)] };
            setDrafts((current) => [...current, draft]);
            setMessage("");
          }}>
            <Plus size={16} aria-hidden="true" /> Загвар нэмэх
          </button>
          <button className={primary}>{saving ? "Хадгалж байна…" : "Загвар хадгалах"}</button>
        </div>
      </fieldset>
      {(message || error) && <div className="mt-4" aria-live="polite">
        {message && <Notice tone="success">{message}</Notice>}
        <Status error={error} />
      </div>}
    </form>
  );
}
