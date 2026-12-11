"use client";
import type { Dispatch, SetStateAction } from "react";
import Link from "next/link";
import type { PosSetupServices } from "@mgl/types";
import { displayStatus, type SetupView, type StepInput } from "./api";
import {
  Field,
  Toggle,
  SaveButton,
  fieldClass,
  primaryClass,
  secondaryClass,
} from "./SetupFields";
interface CommonProps {
  view: SetupView;
  readOnly: boolean;
  busy: boolean;
  saveStep: (input: StepInput) => Promise<void>;
}
export interface IntegrationInput {
  posApiUrl: string;
  merchantTin: string;
  merchantName: string;
  posNo: string;
}
const serviceToggles: readonly (readonly [
  keyof Omit<PosSetupServices, "cardProvider">,
  string,
])[] = [
  ["ebarimt", "eBarimt"],
  ["qr", "QR төлбөр"],
  ["printer", "Баримтын принтер"],
  ["kitchen", "Гал тогооны чиглүүлэлт"],
];

function paymentFieldLabel(field: string): string {
  const labels: Record<string, string> = {
    cardEnabled: "Картын төлбөр",
    cardProviderType: "Картын горим",
    qpayEnabled: "QR төлбөр",
    ebarimtEnabled: "eBarimt",
    printerEnabled: "Принтер",
  };
  return labels[field] ?? "Үйлчилгээний тохиргоо";
}
function paymentValueLabel(value: string): string {
  const labels: Record<string, string> = {
    true: "Асаалттай",
    false: "Унтраалттай",
    null: "Сонгоогүй",
    MANUAL: "Гараар бүртгэх",
    MINU_AGENT: "MINU Agent",
    ANDROID_PGW: "PAX A35 / ANDROID PGW",
    PUSH_ECR: "PUSH ECR",
  };
  return labels[value] ?? value;
}

export function ServicesStep({
  view,
  services,
  setServices,
  readOnly,
  busy,
  saveStep,
  confirmPayment,
  continueSetup,
}: CommonProps & {
  confirmPayment: () => Promise<void>;
  continueSetup: () => void;
  services: PosSetupServices;
  setServices: Dispatch<SetStateAction<PosSetupServices>>;
}) {
  const choicesSaved =
    serviceToggles.every(
      ([key]) => services[key] === view.session.services[key],
    ) && services.cardProvider === view.session.services.cardProvider;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void saveStep(services);
      }}
    >
      {view.currentPayments && (
        <div
          className={`rounded-xl border p-4 text-sm ${view.currentPayments.qr.connected ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-slate-200 bg-slate-50 text-slate-700"}`}
        >
          <p className="font-semibold">
            QR төлбөрийн одоогийн холболт:{" "}
            {view.currentPayments.qr.connected ? "Бүртгэлтэй" : "Бүртгэлгүй"}
          </p>
          <p className="mt-1">
            {view.currentPayments.qr.scope === "ORGANIZATION"
              ? "Байгууллагын QR холболтыг энэ касст ашиглаж болно."
              : view.currentPayments.qr.scope === "REGISTER"
                ? "Энэ кассын QR холболт бүртгэлтэй."
                : "QR үйлчилгээний холболт бүртгэгдээгүй байна."}{" "}
            Доорх сонголт нь энэ касст ашиглах тохиргоо бөгөөд банкны холболтын
            шалгалт биш.
          </p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {serviceToggles
          .filter(
            ([key]) => key !== "kitchen" || view.session.mode === "RESTAURANT",
          )
          .map(([key, label]) => (
            <Toggle
              key={key}
              label={label}
              checked={services[key]}
              disabled={readOnly}
              onChange={(checked) =>
                setServices((current) => ({
                  ...current,
                  [key]: checked,
                }))
              }
            />
          ))}
      </div>
      <Field label="Картын төлбөрийн горим">
        <select
          disabled={readOnly}
          className={fieldClass}
          value={services.cardProvider ?? ""}
          onChange={(event) =>
            setServices((current) => ({
              ...current,
              cardProvider: (event.target.value ||
                null) as PosSetupServices["cardProvider"],
            }))
          }
        >
          <option value="">Карт ашиглахгүй</option>
          <option value="MANUAL">Гараар бүртгэх</option>
          <option value="MINU_AGENT">MINU Agent</option>
          <option value="PUSH_ECR">PUSH ECR</option>
          {view.session.mode === "RETAIL" && (
            <option value="ANDROID_PGW">PAX A35 / ANDROID PGW</option>
          )}
        </select>
      </Field>
      <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        Энэ касст ашиглахаар сонгосон: eBarimt{" "}
        {services.ebarimt ? "асаалттай" : "унтраалттай"}, карт{" "}
        {services.cardProvider ?? "ашиглахгүй"}, QR{" "}
        {services.qr ? "асаалттай" : "унтраалттай"}, принтер{" "}
        {services.printer ? "ашиглана" : "ашиглахгүй"}. Хүлээгдэж буй төлбөр
        байвал өөрчлөлтийг сервер хориглоно.
      </div>
      <SaveButton busy={busy} disabled={readOnly} label="Сонголтоо хадгалах" />
      <p className="text-xs text-slate-500">
        Хадгалах нь сонголтыг бүртгэнэ. Доорх өөрчлөлтийг баталсны дараа кассын
        төлбөрийн тохиргоо шинэчлэгдэнэ.
      </p>
      {choicesSaved &&
        view.paymentPreview &&
        view.paymentPreview.changes.length > 0 && (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <h3 className="text-sm font-semibold">
              Касст орох төлбөрийн өөрчлөлт
            </h3>
            <ul className="space-y-2 text-sm">
              {view.paymentPreview.changes.map((change) => (
                <li key={change.field}>
                  <strong>{paymentFieldLabel(change.field)}</strong>:{" "}
                  {paymentValueLabel(change.before)} →{" "}
                  {paymentValueLabel(change.after)}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className={primaryClass}
              disabled={readOnly || !choicesSaved}
              onClick={() => void confirmPayment()}
            >
              Төлбөрийн тохиргоог баталгаажуулах
            </button>
          </div>
        )}{" "}
      {!choicesSaved && view.paymentPreview && (
        <p className="text-sm text-amber-800">
          Өөрчилсөн сонголтоо эхлээд хадгална уу.
        </p>
      )}
      {choicesSaved &&
        view.paymentPreview?.changes.length === 0 &&
        view.session.steps.SERVICES === "COMPLETED" && (
          <button
            type="button"
            className={secondaryClass}
            disabled={readOnly}
            onClick={continueSetup}
          >
            Дараагийн алхам
          </button>
        )}
    </form>
  );
}

export function IntegrationsStep({
  view,
  services,
  integration,
  setIntegration,
  integrationRequired,
  organizationId,
  readOnly,
  busy,
  saveStep,
}: CommonProps & {
  services: PosSetupServices;
  integration: IntegrationInput;
  setIntegration: Dispatch<SetStateAction<IntegrationInput>>;
  integrationRequired: boolean;
  organizationId: string;
}) {
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void saveStep(integration);
      }}
    >
      {!integrationRequired ? (
        <p className="text-sm text-slate-600">
          Нэмэлт төлбөр болон eBarimt сонгоогүй. Сонголтыг сервер шалгаад энэ
          алхмыг алгасана.
        </p>
      ) : (
        <>
          {services.ebarimt && (
            <>
              <Field label="Кассын төхөөрөмжийн PosAPI URL">
                <input
                  className={fieldClass}
                  value={integration.posApiUrl}
                  disabled={readOnly}
                  onChange={(event) =>
                    setIntegration((current) => ({
                      ...current,
                      posApiUrl: event.target.value,
                    }))
                  }
                  required
                  placeholder="http://localhost:7080"
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="POS дугаар">
                  <input
                    required
                    className={fieldClass}
                    value={integration.posNo}
                    disabled={readOnly}
                    onChange={(event) =>
                      setIntegration((current) => ({
                        ...current,
                        posNo: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field label="Merchant TIN">
                  <input
                    required
                    className={fieldClass}
                    value={integration.merchantTin}
                    disabled={readOnly}
                    onChange={(event) =>
                      setIntegration((current) => ({
                        ...current,
                        merchantTin: event.target.value,
                      }))
                    }
                  />
                </Field>
              </div>
              <Field label="Мерчантын нэр">
                <input
                  className={fieldClass}
                  value={integration.merchantName}
                  disabled={readOnly}
                  onChange={(event) =>
                    setIntegration((current) => ({
                      ...current,
                      merchantName: event.target.value,
                    }))
                  }
                />
              </Field>
              <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                Татвар төлөгчийн зөвшөөрлийг eBarimt системд гараар батална.
                POS/TIN төхөөрөмжийн мэдээлэлтэй яг таарах ёстой. Admin
                компьютерийн localhost шалгалт баталгаа болохгүй.
              </p>
            </>
          )}
          {(services.cardProvider || services.qr) && (
            <p className="text-sm text-slate-600">
              Банк/QR-ийн нууц тохиргоог{" "}
              <Link
                className="text-indigo-600 underline"
                href={`/sections/vendor-features?organizationId=${encodeURIComponent(organizationId)}`}
              >
                одоо байгаа төлбөрийн тохиргоонд
              </Link>{" "}
              оруулна. Нууц түлхүүрийг энэ хуудсанд оруулахгүй.
            </p>
          )}
        </>
      )}
      <SaveButton busy={busy} disabled={readOnly || !view.session.registerId} />
    </form>
  );
}

export function PreparationStep({
  view,
  takeawayOnly,
  setTakeawayOnly,
  organizationId,
  readOnly,
  busy,
  saveStep,
}: CommonProps & {
  takeawayOnly: boolean;
  setTakeawayOnly: (value: boolean) => void;
  organizationId: string;
}) {
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void saveStep({ takeawayOnly });
      }}
    >
      <p className="text-sm text-slate-600">
        {view.session.mode === "RETAIL"
          ? "Үнэтэй, борлуулах боломжтой бараа шаардлагатай."
          : "Борлуулах цэс, ширээ эсвэл авч явах горим, кассын эрхтэй ажилтан шаардлагатай."}
      </p>
      <div className="grid grid-cols-2 gap-3">
        {Object.entries(view.preparation ?? {})
          .filter(([, value]) => typeof value === "number")
          .map(([key, value]) => (
            <div key={key} className="rounded-xl bg-slate-50 p-3 text-sm">
              <span className="block text-slate-500">
                {{
                  productCount: "Бараа",
                  menuItemCount: "Цэсний бүтээгдэхүүн",
                  tableCount: "Ширээ",
                  cashierCount: "Кассын ажилтан",
                  kitchenItemCount: "Гал тогоонд чиглүүлсэн бараа",
                  chefCount: "Гал тогооны ажилтан",
                }[key] ?? key}
              </span>
              <strong>{value}</strong>
            </div>
          ))}
      </div>
      {view.session.mode === "RESTAURANT" && (
        <Toggle
          label="Зөвхөн авч явах үйлчилгээтэй (ширээгүй)"
          checked={takeawayOnly}
          onChange={setTakeawayOnly}
          disabled={readOnly}
        />
      )}
      <Link
        className={secondaryClass}
        href={`/sections/vendor-features?organizationId=${encodeURIComponent(organizationId)}&returnTo=${encodeURIComponent(`/partners/${organizationId}/pos-setup?session=${view.session.id}`)}`}
      >
        Бараа / ресторан / ажилтны тохиргоо нээх
      </Link>
      <p className="text-xs text-slate-500">
        Тохиргооны дараа энэ хуудсанд буцаж ирээд дахин шалгана.
      </p>
      <SaveButton
        busy={busy}
        disabled={readOnly || !view.session.registerId}
        label="Бэлтгэлийг дахин шалгах"
      />
    </form>
  );
}

export function VerificationStep({
  view,
  services,
  printed,
  setPrinted,
  readOnly,
  busy,
  saveStep,
  finish,
}: CommonProps & {
  services: PosSetupServices;
  printed: boolean;
  setPrinted: (value: boolean) => void;
  finish: () => Promise<void>;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Сонгосон үйлчилгээ бүрийн шинэ шалгалт, төхөөрөмжийн асалт болон
        принтерийн баталгааг шалгана.
      </p>
      {services.printer && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void saveStep({ printed });
          }}
        >
          <Toggle
            label="Кассын принтерээс туршилтын баримт цаасан дээр гарсныг баталж байна"
            checked={printed}
            onChange={setPrinted}
            disabled={readOnly}
          />
          <p className="text-xs text-slate-500">
            Энэ нь таны физик баталгаа. Төхөөрөмжийн принтерийн шалгалт тусдаа
            ирэх ёстой.
          </p>
          <SaveButton
            busy={busy}
            disabled={readOnly || !printed}
            label="Хэвлэлтийг батлах"
          />
        </form>
      )}
      {!services.printer && (
        <button
          className={secondaryClass}
          disabled={readOnly}
          onClick={() => void saveStep({ printed: false })}
        >
          Сонгосон шалгалтуудыг баталгаажуулах
        </button>
      )}
      <div
        className={`rounded-xl border p-4 ${view.readiness.ready ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}
      >
        <h3 className="text-sm font-semibold">
          {view.readiness.ready
            ? "Шаардлагатай шалгалтууд бэлэн"
            : "Дуусгахад хүлээгдэж буй шалгалтууд"}
        </h3>
        {view.readiness.blockers.length > 0 && (
          <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
            {view.readiness.blockers.map((item) => (
              <li key={item}>{displayStatus(item)}</li>
            ))}
          </ul>
        )}
      </div>
      <button
        disabled={readOnly || !view.readiness.ready}
        className={primaryClass}
        onClick={() => void finish()}
      >
        Тохиргоо дуусгах
      </button>
    </div>
  );
}
