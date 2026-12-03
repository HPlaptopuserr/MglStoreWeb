"use client";
import { useMemo, useState } from "react";
import { ChevronDown, ClipboardCheck, Pencil } from "lucide-react";
import type { Household } from "./types";
import { money } from "./types";

/*
 * «Бүртгэл цэгцлэх» — хуучин (байрны wizard-аас өмнөх) бүртгэлийн асуудлыг олж засуулна.
 * Хэрэглэгчийн шийдвэр: тоот = нэхэмжлэлийн нэгж; оршин суугч холбогдоогүй ч нэхэмжлэл үүснэ.
 * Тиймээс нэхэмжлэл үүсэхэд саад болох зүйлийг (төлбөргүй, идэвхгүй) эхэнд, бусдыг дараа нь.
 * - Common region: асуудлын төрөл бүр нэг карт. Figure/ground: ноцтой нь эхэнд, улаан/шар.
 * - Progressive disclosure: карт дарахад л тоотуудын жагсаалт нээгдэнэ.
 * Одоо байгаа `GET …/households` өгөгдлөөс client талд тооцно (Codex T6 гарвал түүгээр солино).
 */

type Issue = {
  id: string;
  title: string;
  why: string;
  tone: "danger" | "warning" | "info";
  units: Household[];
};

const normalize = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/a/g, "а") // латин a → кирилл а
    .replace(/b/g, "б")
    .replace(/байр$/, "");

const label = (household: Household) =>
  `${household.building} / ${household.entrance ? `${household.entrance}-` : ""}${household.unitNumber}`;

const TONE = {
  danger: { box: "border-soh-danger/25 bg-soh-danger-soft", dot: "bg-soh-danger", text: "text-soh-danger" },
  warning: { box: "border-soh-warning/25 bg-soh-warning-soft", dot: "bg-soh-warning", text: "text-soh-warning" },
  info: { box: "border-soh-line bg-white", dot: "bg-soh-hint", text: "text-soh-ink-soft" },
} as const;

export function auditHouseholds(households: Household[], buildingNames: string[] | undefined): Issue[] {
  const known = new Set((buildingNames ?? []).map(normalize));
  const groups = new Map<string, Household[]>();
  for (const household of households) {
    const key = `${normalize(household.building)}|${normalize(household.entrance)}|${normalize(household.unitNumber)}`;
    groups.set(key, [...(groups.get(key) ?? []), household]);
  }
  const issues: Issue[] = [
    {
      id: "no-fee",
      title: "Сарын төлбөргүй тоот",
      why: "Төлбөр 0 тул нэхэмжлэл үүсэхгүй. Сарын төлбөрийг оруулна уу.",
      tone: "danger",
      units: households.filter((household) => !(Number(household.monthlyFee) > 0)),
    },
    {
      id: "inactive",
      title: "Нэхэмжлэхгүй тоот",
      why: "Сарын нэхэмжлэлд хамрагдахгүй. Хоосон эсвэл үйлчилгээний талбай биш бол нэхэмжлэлд хамруулна уу.",
      tone: "warning",
      units: households.filter((household) => !household.isActive && Number(household.monthlyFee) > 0),
    },
    {
      id: "duplicate",
      title: "Давхардсан байж болзошгүй",
      why: "Байр, орц, тоот бараг ижил (жишээ нь «12a» ба «12А»). Нэгийг нь засах эсвэл хасна уу.",
      tone: "warning",
      units: [...groups.values()].filter((list) => list.length > 1).flat(),
    },
    {
      id: "no-building",
      title: "Байрны бүртгэлгүй",
      why: "«Байр & тоот» хэсгийн шатар хүснэгтэд харагдахгүй. Байрны нэрийг бүртгэлтэй байртай тааруулна уу.",
      tone: "info",
      units: buildingNames ? households.filter((household) => !known.has(normalize(household.building))) : [],
    },
    {
      id: "no-floor",
      title: "Давхар тодорхойгүй",
      why: "Шатар хүснэгтэд «—» мөрөнд харагдана. Давхрыг оруулбал байрлалаараа харагдана.",
      tone: "info",
      units: households.filter((household) => household.floor === null || household.floor === undefined),
    },
  ];
  return issues.filter((issue) => issue.units.length > 0);
}

export function RecordsAudit({
  households,
  buildingNames,
  onEdit,
}: {
  households: Household[];
  buildingNames: string[] | undefined;
  onEdit: (household: Household) => void;
}) {
  const issues = useMemo(() => auditHouseholds(households, buildingNames), [households, buildingNames]);
  const [open, setOpen] = useState<string | null>(null);
  const blocking = issues.filter((issue) => issue.tone !== "info").reduce((sum, issue) => sum + issue.units.length, 0);
  if (!issues.length) return null;

  return (
    <section className="mb-5 rounded-2xl border border-soh-line bg-soh-canvas p-4">
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-white p-2 text-soh-primary ring-1 ring-inset ring-soh-line">
          <ClipboardCheck size={18} />
        </span>
        <div>
          <h3 className="font-bold text-soh-ink">Бүртгэл цэгцлэх</h3>
          <p className="mt-0.5 text-sm text-soh-muted">
            {blocking > 0
              ? `${blocking} тоотод нэхэмжлэл зөв үүсэхэд саад байна. Доорх бүлгийг дарж засна уу.`
              : "Нэхэмжлэлд саад алга. Харагдацыг сайжруулах жижиг зүйлс үлдсэн."}
          </p>
        </div>
      </div>
      <div className="mt-3 space-y-2">
        {issues.map((issue) => {
          const tone = TONE[issue.tone];
          const expanded = open === issue.id;
          return (
            <div key={issue.id} className={`overflow-hidden rounded-xl border ${tone.box}`}>
              <button
                type="button"
                onClick={() => setOpen(expanded ? null : issue.id)}
                aria-expanded={expanded}
                className="flex w-full items-center gap-3 px-3.5 py-3 text-left"
              >
                <span className={`h-2 w-2 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm font-bold ${tone.text}`}>
                    {issue.title} · {issue.units.length}
                  </span>
                  <span className="block text-xs text-soh-muted">{issue.why}</span>
                </span>
                <ChevronDown size={16} className={`shrink-0 text-soh-hint transition ${expanded ? "rotate-180" : ""}`} />
              </button>
              {expanded && (
                <ul className="divide-y divide-soh-divider border-t border-soh-divider bg-white">
                  {issue.units.slice(0, 50).map((household) => (
                    <li key={`${issue.id}-${household.id}`} className="flex items-center gap-3 px-3.5 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-soh-ink">{label(household)}</span>
                        <span className="block truncate text-xs text-soh-muted">
                          {household.residentName || "Оршин суугч бүртгэлгүй"} · {money(household.monthlyFee)}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onEdit(household)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-soh-primary hover:bg-soh-primary-soft"
                      >
                        <Pencil size={14} />
                        Засах
                      </button>
                    </li>
                  ))}
                  {issue.units.length > 50 && (
                    <li className="px-3.5 py-2.5 text-xs text-soh-hint">
                      Эхний 50-ийг харууллаа. Үлдсэнийг доорх хайлтаар олно уу.
                    </li>
                  )}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
