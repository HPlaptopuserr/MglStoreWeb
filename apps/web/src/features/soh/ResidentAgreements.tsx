"use client";

import { useRef, useState, type FormEvent } from "react";
import { ChevronDown, FileCheck2 } from "lucide-react";
import { AgreementDocument, AgreementStatus, agreementRoleLabels, type Agreement } from "./AgreementDocument";
import { useSohLoad, useSohRequest } from "./hooks";
import { Notice, SectionHeader, Status, panel, placeLabel, primary, secondary } from "./ui";

export function ResidentAgreements({
  compact = false,
  onVerifyEmail,
}: {
  compact?: boolean;
  onVerifyEmail: () => void;
}) {
  const state = useSohLoad<{ agreements: Agreement[]; emailVerified: boolean }>("/agreements");
  const data = state.data;

  const contents = (
    <>
      <Status error={state.error} loading={state.loading} retry={state.refresh} />
      {data?.agreements.length === 0 && (
        <p className="text-sm text-soh-muted">Танд илгээсэн гэрээ одоогоор алга.</p>
      )}
      {data && data.agreements.length > 0 && (
        <ul className="space-y-2">
          {data.agreements.map((agreement) => (
            <li key={agreement.id}>
              <ResidentAgreement
                agreement={agreement}
                emailVerified={data.emailVerified}
                onVerifyEmail={onVerifyEmail}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );

  if (compact) return (
    <details className="group/agreements rounded-[24px] border border-soh-line bg-white" aria-label="Миний гэрээнүүд">
      <summary className="flex min-h-[64px] cursor-pointer list-none items-center gap-3 rounded-[24px] px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-soh-primary [&::-webkit-details-marker]:hidden">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-soh-primary-soft text-soh-primary">
          <FileCheck2 size={19} aria-hidden="true" />
        </span>
        <span className="flex-1 font-extrabold text-soh-ink">Миний гэрээнүүд</span>
        {Boolean(data?.agreements.length) && (
          <span className="shrink-0 text-xs font-semibold text-soh-muted">{data?.agreements.length} гэрээ</span>
        )}
        <ChevronDown size={18} className="shrink-0 text-soh-muted motion-safe:transition-transform group-open/agreements:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-3 border-t border-soh-divider p-4">{contents}</div>
    </details>
  );

  return (
    <section className={`${panel} space-y-3`} aria-label="Миний гэрээнүүд">
      <SectionHeader icon={FileCheck2} title="Миний гэрээнүүд" />
      {contents}
    </section>
  );
}

function ResidentAgreement({
  agreement: initial,
  emailVerified,
  onVerifyEmail,
}: {
  agreement: Agreement;
  emailVerified: boolean;
  onVerifyEmail: () => void;
}) {
  const request = useSohRequest();
  const [saved, setSaved] = useState<Agreement | null>(null);
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const agreement = saved ?? initial;

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checked || busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const result = await request<{ agreement: Agreement }>(`/agreements/${encodeURIComponent(agreement.id)}/accept`, {
        method: "POST",
        body: JSON.stringify({ accepted: true, contentHash: agreement.contentHash }),
      });
      setSaved(result.agreement);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Гэрээг хадгалахад алдаа гарлаа.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <details className="rounded-xl border border-soh-line">
      <summary className="cursor-pointer rounded-xl px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary">
        <span className="inline-flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-2 gap-y-1 align-middle">
          <span className="text-sm font-bold text-soh-ink">{agreement.title}</span>
          <AgreementStatus status={agreement.status} />
          <span className="w-full text-xs text-soh-muted">
            {placeLabel(agreement)} · {agreementRoleLabels[agreement.role]}
          </span>
        </span>
      </summary>
      <div className="space-y-3 border-t border-soh-line p-4">
        <AgreementDocument agreement={agreement} />
        {saved && <Notice tone="success">Таны зөвшөөрлийг хадгаллаа.</Notice>}
        {agreement.status === "PENDING" && !emailVerified && (
          <div className="space-y-2">
            <p className="text-sm text-soh-muted">Гэрээг зөвшөөрөхийн тулд имэйл хаягаа баталгаажуулна уу.</p>
            <button type="button" className={secondary} onClick={onVerifyEmail}>Имэйл баталгаажуулах</button>
          </div>
        )}
        {agreement.status === "PENDING" && emailVerified && (
          <form className="space-y-3" onSubmit={(event) => void accept(event)}>
            <label className="flex items-start gap-3 rounded-xl border border-soh-line p-3 text-sm leading-5 text-soh-ink">
              <input
                className="mt-0.5 h-4 w-4 shrink-0 accent-soh-primary"
                type="checkbox"
                required
                checked={checked}
                disabled={pending}
                onChange={(event) => setChecked(event.target.checked)}
              />
              <span>{agreement.acceptanceText}</span>
            </label>
            <Status error={error} />
            <button type="submit" className={primary} disabled={!checked || pending}>
              {pending ? "Хадгалж байна…" : "Зөвшөөрч хадгалах"}
            </button>
          </form>
        )}
      </div>
    </details>
  );
}
