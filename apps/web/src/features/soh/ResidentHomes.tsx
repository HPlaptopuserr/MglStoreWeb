import type { ReactNode } from "react";
import { Building2, ChevronRight, House, HousePlus, KeyRound, MapPin, Phone, ReceiptText } from "lucide-react";
import { ResidentAgreements } from "./ResidentAgreements";
import type { ResidentHousehold } from "./types";
import { Notice, placeLabel, secondary } from "./ui";

const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-soh-primary";

function HomeCard({ home, openPayments }: {
  home: ResidentHousehold;
  openPayments: (householdId: string) => void;
}) {
  const building = /байр/i.test(home.building) ? home.building : `${home.building} байр`;
  const { name, phone } = home.association.organization;
  const location = [
    { label: "Тоот", value: home.unitNumber },
    { label: "Орц", value: home.entrance },
    { label: "Давхар", value: home.floor?.toString() },
  ].filter((entry) => entry.value);

  return (
    <article className="overflow-hidden rounded-[26px] border border-soh-line bg-white shadow-[0_4px_18px_rgba(7,21,47,0.05)]">
      <header className="space-y-4 bg-gradient-to-br from-soh-primary-soft to-soh-canvas p-4 sm:p-5">
        <div className="flex items-center gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-soh-primary text-white shadow-sm">
            <House size={24} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="break-words text-[clamp(1.25rem,5vw,1.6rem)] font-extrabold leading-tight tracking-tight text-soh-ink">{building}</h3>
            {home.address && (
              <p className="mt-1 flex items-start gap-1.5 break-words text-xs leading-5 text-soh-muted">
                <MapPin size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0">{home.address}</span>
              </p>
            )}
          </div>
        </div>
        <dl className="flex flex-wrap items-stretch gap-2">
          {location.map(({ label, value }) => (
            <div key={label} className="min-w-[4.5rem] flex-1 rounded-xl border border-soh-line/70 bg-white/85 px-3 py-2">
              <dt className="text-xs font-medium text-soh-muted">{label}</dt>
              <dd className="mt-0.5 break-words text-base font-extrabold leading-tight text-soh-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </header>
      <div className="space-y-3 border-t border-soh-divider p-4 sm:p-5">
        <div className="flex items-center gap-2.5">
          <Building2 size={18} className="shrink-0 text-soh-primary" aria-hidden="true" />
          <p className="min-w-0 break-words text-sm font-bold text-soh-ink">{name}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => openPayments(home.id)}
            aria-label={`${placeLabel(home)} төлбөр харах`}
            className={`${action} flex-1 bg-soh-primary-soft text-soh-primary-strong hover:bg-soh-primary-100`}
          >
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <ReceiptText size={16} aria-hidden="true" /> Төлбөр харах
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
          {phone && (
            <a href={`tel:${phone}`} aria-label={`${name} рүү залгах (${phone})`}
              className={`${action} border border-soh-line text-soh-ink-soft hover:bg-soh-canvas`}>
              <Phone size={16} aria-hidden="true" /> Залгах
            </a>
          )}
        </div>
      </div>
    </article>
  );
}

export function ResidentHomes({
  households, invitationForm, inviteOpen, showJoinedNotice, onToggleInvite, onOpenPayments, onVerifyEmail,
}: {
  households: ResidentHousehold[];
  invitationForm: ReactNode;
  inviteOpen: boolean;
  showJoinedNotice: boolean;
  onToggleInvite: () => void;
  onOpenPayments: (householdId: string) => void;
  onVerifyEmail: () => void;
}) {
  const hasHomes = households.length > 0;
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <h2 className="text-2xl font-extrabold tracking-tight text-soh-ink">Миний айлууд</h2>
        {hasHomes && (
          <button type="button" className={secondary} aria-expanded={inviteOpen} aria-controls="soh-join" onClick={onToggleInvite}>
            <HousePlus size={17} className="text-soh-primary" aria-hidden="true" /> {inviteOpen ? "Хаах" : "Айл нэмэх"}
          </button>
        )}
      </header>

      {showJoinedNotice && <Notice tone="success">Айл амжилттай холбогдлоо.</Notice>}
      <section id="soh-join" hidden={hasHomes && !inviteOpen}
        className="scroll-mt-4 space-y-3 rounded-[24px] border border-soh-line bg-white p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-soh-primary-soft text-soh-primary">
            <KeyRound size={19} aria-hidden="true" />
          </span>
          <h3 className="font-extrabold text-soh-ink">{hasHomes ? "Өөр айл холбох" : "Айлтайгаа холбогдох"}</h3>
        </div>
        {invitationForm}
      </section>

      {hasHomes && (
        <ul className="space-y-4">
          {households.map((home) => (
            <li key={home.id}><HomeCard home={home} openPayments={onOpenPayments} /></li>
          ))}
        </ul>
      )}
      <ResidentAgreements compact onVerifyEmail={onVerifyEmail} />
    </div>
  );
}
