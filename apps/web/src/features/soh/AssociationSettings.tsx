"use client";
import { useRef, useState, type FormEvent } from "react";
import { CalendarDays, Lock, ShieldCheck } from "lucide-react";
import { MerchantSettingsSection } from "../../../../vendor/src/app/(dashboard)/profile/merchant-settings";
import { MonthlyFeeSettings } from "./MonthlyFeeSettings";
import { useSohRequest } from "./hooks";
import type { Association } from "./types";
import { ServiceTemplates } from "./ServiceTemplates";
import { Badge, Field, Notice, SectionHeader, Status, panel, primary, region, secondary } from "./ui";

type Kind = "minu" | "schedule";

export function AssociationSettings({
  association,
  onSaved,
  onMonthlyFeeSaved,
}: {
  association: Association;
  onSaved: () => void;
  onMonthlyFeeSaved: (fee: string) => void;
}) {
  const request = useSohRequest();
  const busy = useRef(false);
  const [schedule, setSchedule] = useState({
    autoBilling: association.autoBilling,
    billingDay: association.billingDay,
    reminderDay: association.reminderDay,
    dueDay: association.dueDay,
  });
  const mockMinu = association.merchantCode === "MOCK-SOH-001";
  const [manualOpen, setManualOpen] = useState(false);
  const [merchant, setMerchant] = useState({
    merchantCode: association.merchantCode || "",
    password: "",
  });
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  /** Proximity: мессежийг тухайн үйлдэл хийсэн формын дотор харуулна. */
  const [lastKind, setLastKind] = useState<Kind | "">("");
  async function save(event: FormEvent, kind: Kind) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending(kind);
    setLastKind(kind);
    setError("");
    setMessage("");
    try {
      await request(`/associations/${association.id}/${kind}`, {
        method: "PUT",
        body: JSON.stringify(
          kind === "schedule"
            ? schedule
            : { ...merchant, username: merchant.merchantCode },
        ),
      });
      setMessage("Тохиргоо хадгалагдлаа.");
      if (kind === "minu") {
        setMerchant((current) => ({ ...current, password: "" }));
        setManualOpen(false);
      }
      onSaved();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Тохиргоо хадгалахад алдаа гарлаа.",
      );
    } finally {
      busy.current = false;
      setPending("");
    }
  }
  const feedback = (kind: Kind) =>
    lastKind === kind && (error || message) ? (
      <div className="mt-4">
        {message && <Notice tone="success">{message}</Notice>}
        <Status error={error} />
      </div>
    ) : null;

  const days = [
    { key: "billingDay", label: "Нэхэмжлэх өдөр" },
    { key: "reminderDay", label: "Имэйл сануулах өдөр" },
    { key: "dueDay", label: "Төлөх эцсийн өдөр" },
  ] as const;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <form
        onSubmit={(event) => void save(event, "schedule")}
        className={`${panel} flex flex-col`}
      >
        <SectionHeader
          icon={CalendarDays}
          title="Сарын төлбөр ба имэйл сануулга"
          description="Улаанбаатарын цагаар сар бүр ажиллана. Ижил сарын нэхэмжлэл давхардахгүй. Төлөгдөөгүй нэхэмжлэлийн сануулгыг баталгаажсан имэйлд 09:00 цагаас илгээнэ."
        />
        <fieldset disabled={Boolean(pending)} className="mt-5 flex flex-1 flex-col gap-4">
          <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200 p-4 has-[:checked]:border-soh-primary-300 has-[:checked]:bg-soh-primary-soft/60">
            <span>
              <span className="block text-sm font-semibold text-slate-800">
                Сар бүр автоматаар нэхэмжлэх үүсгэх
              </span>
              <span className="mt-0.5 block text-xs text-slate-500">
                Унтраасан үед нэхэмжлэлийг гараар үүсгэнэ.
              </span>
            </span>
            <input
              type="checkbox"
              className="peer sr-only"
              checked={schedule.autoBilling}
              onChange={(event) =>
                setSchedule({ ...schedule, autoBilling: event.target.checked })
              }
            />
            <span
              aria-hidden="true"
              className="relative h-6 w-11 shrink-0 rounded-full bg-slate-300 transition after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:bg-soh-primary peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-soh-primary-light peer-focus-visible:ring-offset-2"
            />
          </label>
          {/* Continuity: нэхэмжлэх → сануулах → эцсийн өдөр дарааллаар */}
          <div className={region}>
            <div className="grid gap-4 sm:grid-cols-3">
              {days.map((day, index) => (
                <Field
                  key={day.key}
                  label={`${index + 1}. ${day.label}`}
                  type="number"
                  min="1"
                  max="28"
                  required
                  value={schedule[day.key]}
                  onChange={(event) =>
                    setSchedule({
                      ...schedule,
                      [day.key]: Number(event.target.value),
                    })
                  }
                />
              ))}
            </div>
            <p className="mt-4 text-sm leading-6 text-slate-600">
              Сар бүрийн{" "}
              <strong className="text-slate-900">{schedule.billingDay}</strong>-нд
              нэхэмжилж,{" "}
              <strong className="text-slate-900">{schedule.reminderDay}</strong>-нд
              сануулж,{" "}
              <strong className="text-slate-900">{schedule.dueDay}</strong>-нд
              төлөх хугацаа дуусна.
            </p>
          </div>
          <p className="text-xs text-slate-500">
            Өдрүүд 1–28 хооронд байна. Шинэ тохиргоо дараа үүсэх нэхэмжлэлд
            үйлчилнэ.
          </p>
          {feedback("schedule")}
          <div className="mt-auto flex justify-end border-t border-slate-100 pt-4">
            <button className={primary}>
              {pending === "schedule" ? "Хадгалж байна..." : "Хуваарь хадгалах"}
            </button>
          </div>
        </fieldset>
      </form>
      <section className={`${panel} flex flex-col`} aria-label="QR төлбөрийн тохиргоо">
        <SectionHeader
          icon={ShieldCheck}
          title="QR төлбөрийн тохиргоо"
          description="СӨХ-ийн нэхэмжлэлийг Minu Dynamic QR-аар төлөх дансаа холбоно уу."
          action={
            association.merchantCode ? (
              <Badge tone="success">{mockMinu ? "Mock · localhost" : "Холбогдсон"}</Badge>
            ) : (
              <Badge tone="warning">Холбоогүй</Badge>
            )
          }
        />
        {association.merchantCode && (
          <p className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-600/15">
            {mockMinu ? "Туршилтын код" : "Холбогдсон данс"}{" "}
            <span className="font-mono font-semibold">{association.merchantCode}</span>
          </p>
        )}
        <div className="mt-5">
          {association.merchantCode ? (
            <button type="button" className={secondary} disabled={Boolean(pending)}
              aria-expanded={manualOpen} aria-controls="soh-minu-account"
              onClick={() => setManualOpen((open) => !open)}>
              {manualOpen ? "Хаах" : "Мерчант солих"}
            </button>
          ) : (
            <MerchantSettingsSection sohRegistration={{
              associationId: association.id,
              organizationName: association.organization.name,
              taxId: association.organization.taxId,
              phone: association.organization.phone,
              onRegistered: onSaved,
              onConnectExisting: (merchantCode) => {
                if (merchantCode) setMerchant({ merchantCode, password: "" });
                setError("");
                setManualOpen(true);
                requestAnimationFrame(() => document.getElementById("soh-minu-code")?.focus());
              },
            }} />
          )}
        </div>
        {manualOpen && (
          <form id="soh-minu-account" onSubmit={(event) => void save(event, "minu")} className="mt-5 border-t border-slate-100 pt-5">
            <fieldset disabled={Boolean(pending)} className="space-y-4">
              <legend className="mb-3 font-semibold text-soh-ink">Бүртгэлтэй Minu мерчант</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  id="soh-minu-code"
                  label="Minu Merchant Code"
                  required
                  maxLength={200}
                  value={merchant.merchantCode}
                  autoComplete="off"
                  onChange={(event) =>
                    setMerchant({ ...merchant, merchantCode: event.target.value })
                  }
                />
                <Field
                  label="Minu нууц үг"
                  type="password"
                  required
                  maxLength={1024}
                  value={merchant.password}
                  autoComplete="new-password"
                  onChange={(event) =>
                    setMerchant({ ...merchant, password: event.target.value })
                  }
                />
              </div>
              <p className="flex items-center gap-2 text-xs text-slate-500">
                <Lock size={12} aria-hidden="true" />
                Нууц үгийг сервер дээр шифрлэж хадгална.
              </p>
              {feedback("minu")}
              <div className="flex justify-end">
                <button className={primary}>
                  {pending === "minu" ? "Шалгаж байна..." : "Minu данс холбох"}
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </section>
      <MonthlyFeeSettings
        associationId={association.id}
        defaultMonthlyFee={association.defaultMonthlyFee}
        onSaved={onMonthlyFeeSaved}
      />
      <ServiceTemplates key={association.id} associationId={association.id} />
    </div>
  );
}
