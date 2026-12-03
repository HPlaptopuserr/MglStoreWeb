"use client";
import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { Building2, ChevronsUpDown, ExternalLink, Plus } from "lucide-react";
import type { Association } from "./types";

/*
 * СӨХ-ийн admin shell (зөвхөн /soh/manage).
 * - Common region: зүүн sidebar = навигаци + сонгосон СӨХ нэг хүрээнд.
 * - Similarity: бүх цэс ижил хэлбэр; идэвхтэй нь app-ийн цэнхэр pill.
 * - Proximity: СӨХ сонгогч навигацийн дээр, гаралт/холбоос доор.
 * Desktop (≥1024) sidebar, түүнээс бага дэлгэцэд дээд талын гүйлгэх цэс.
 */

export type AdminSection<T extends string> = {
  id: T;
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  badge?: number;
};

export function AdminShell<T extends string>({
  associations,
  association,
  onSelectAssociation,
  onRegister,
  sections,
  active,
  onSelect,
  children,
}: {
  associations: Association[];
  association: Association;
  onSelectAssociation: (id: string) => void;
  onRegister: () => void;
  sections: AdminSection<T>[];
  active: T;
  onSelect: (id: T) => void;
  children: ReactNode;
}) {
  const switcher = (
    <div className="rounded-2xl border border-soh-line bg-white p-3">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-soh-primary text-white">
          <Building2 size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-soh-hint">
            Удирдах СӨХ
          </p>
          {associations.length > 1 ? (
            <label className="relative block">
              <span className="sr-only">СӨХ сонгох</span>
              <select
                value={association.id}
                onChange={(event) => onSelectAssociation(event.target.value)}
                className="w-full cursor-pointer appearance-none truncate bg-transparent pr-5 text-sm font-bold text-soh-ink outline-none focus-visible:ring-2 focus-visible:ring-soh-primary"
              >
                {associations.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.organization.name}
                  </option>
                ))}
              </select>
              <ChevronsUpDown
                size={14}
                className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-soh-hint"
              />
            </label>
          ) : (
            <p className="truncate text-sm font-bold text-soh-ink">
              {association.organization.name}
            </p>
          )}
        </div>
      </div>
      <p className="mt-2 truncate text-xs text-soh-muted" title={association.address}>
        РД {association.organization.taxId} · {association.address}
      </p>
    </div>
  );

  return (
    <div className="lg:grid lg:grid-cols-[248px_minmax(0,1fr)] lg:gap-6">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block">
        <div className="sticky top-24 space-y-4">
          {switcher}
          <nav aria-label="Удирдлагын цэс" className="space-y-1">
            {sections.map((section) => {
              const current = section.id === active;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => onSelect(section.id)}
                  aria-current={current ? "page" : undefined}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary ${
                    current
                      ? "bg-soh-primary text-white shadow-[0_6px_16px_rgba(11,92,255,0.25)]"
                      : "text-soh-ink-soft hover:bg-white hover:text-soh-ink"
                  }`}
                >
                  <section.icon size={18} className="shrink-0" />
                  <span className="flex-1 truncate">{section.label}</span>
                  {section.badge ? (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                        current ? "bg-white/20 text-white" : "bg-soh-danger-soft text-soh-danger"
                      }`}
                    >
                      {section.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
          <div className="space-y-1 border-t border-soh-line pt-4">
            <button
              type="button"
              onClick={onRegister}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-semibold text-soh-ink-soft hover:bg-white"
            >
              <Plus size={18} />
              Өөр СӨХ бүртгүүлэх
            </button>
            <Link
              href="/soh"
              className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold text-soh-ink-soft hover:bg-white"
            >
              <ExternalLink size={18} />
              Оршин суугчийн хэсэг
            </Link>
          </div>
        </div>
      </aside>

      {/* Tablet / утас: СӨХ сонгогч + гүйлгэх цэс */}
      <div className="mb-5 space-y-3 lg:hidden">
        {switcher}
        <nav
          aria-label="Удирдлагын цэс"
          className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
        >
          {sections.map((section) => {
            const current = section.id === active;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => onSelect(section.id)}
                aria-current={current ? "page" : undefined}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-semibold transition ${
                  current
                    ? "border-soh-primary bg-soh-primary text-white"
                    : "border-soh-line bg-white text-soh-ink-soft"
                }`}
              >
                <section.icon size={16} />
                {section.label}
                {section.badge ? (
                  <span
                    className={`rounded-full px-1.5 text-[11px] font-bold ${
                      current ? "bg-white/20" : "bg-soh-danger-soft text-soh-danger"
                    }`}
                  >
                    {section.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="min-w-0">{children}</div>
    </div>
  );
}
