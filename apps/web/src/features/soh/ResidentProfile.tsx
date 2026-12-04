"use client";
import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  Building2,
  ChevronRight,
  ExternalLink,
  HousePlus,
  MailCheck,
  Phone,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { ResidentAgreements } from "./ResidentAgreements";
import type { EmailProfile, ResidentHousehold } from "./types";
import { placeLabel } from "./ui";

/*
 * Native (Flutter) `_profile()`-тэй ижил бүтэц:
 * identity карт (common region) → 3 stat (proximity) → ижил хэлбэрийн бүлгүүд (similarity).
 */

type Icon = ComponentType<{ size?: number; className?: string }>;

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 px-1.5 text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-soh-hint">
        {title}
      </h3>
      <ul className="overflow-hidden rounded-[22px] border border-soh-line bg-white">
        {children}
      </ul>
    </section>
  );
}

function Row({
  icon: RowIcon,
  title,
  subtitle,
  trailing,
  accent = false,
  href,
  external = false,
  onClick,
}: {
  icon: Icon;
  title: string;
  subtitle?: string | null;
  trailing?: ReactNode;
  accent?: boolean;
  href?: string;
  external?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span
        className={`flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl ${
          accent ? "bg-soh-primary text-white" : "bg-soh-primary-soft text-soh-primary"
        }`}
      >
        <RowIcon size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate font-bold ${accent ? "text-soh-primary" : "text-soh-ink"}`}
        >
          {title}
        </span>
        {subtitle && (
          <span className="mt-0.5 block truncate text-[12.5px] text-soh-muted">
            {subtitle}
          </span>
        )}
      </span>
      <span className="shrink-0">
        {trailing ?? <ChevronRight size={20} className="text-soh-hint" />}
      </span>
    </>
  );
  const cls =
    "flex w-full items-center gap-3 px-3.5 py-3 text-left transition hover:bg-soh-canvas focus-visible:bg-soh-canvas focus-visible:outline-none";
  return (
    <li className="relative before:absolute before:left-16 before:right-0 before:top-0 before:h-px before:bg-soh-divider first:before:hidden">
      {href ? (
        external ? (
          <a href={href} className={cls}>
            {body}
          </a>
        ) : (
          <Link href={href} className={cls}>
            {body}
          </Link>
        )
      ) : (
        <button type="button" onClick={onClick} className={cls}>
          {body}
        </button>
      )}
    </li>
  );
}

function Stat({ value, label, color }: { value: number; label: string; color?: string }) {
  return (
    <div className="flex-1 py-3.5 text-center">
      <p className="text-xl font-extrabold tabular-nums" style={{ color: color ?? "#07152F" }}>
        {value}
      </p>
      <p className="mt-0.5 text-xs text-soh-muted">{label}</p>
    </div>
  );
}

export function ResidentProfile({
  profile,
  households,
  onBack,
  onEditEmail,
  onAddHome,
  embedded,
}: {
  profile: EmailProfile;
  households: ResidentHousehold[];
  onBack: () => void;
  onEditEmail: () => void;
  onAddHome: () => void;
  embedded: boolean;
}) {
  const { user } = useAuth();
  const name = user?.fullName?.trim() || "Оршин суугч";
  const charges = households.flatMap((household) => household.charges);
  const unpaid = charges.filter((charge) => !charge.paidAt).length;
  const paid = charges.length - unpaid;
  const phones = new Map<string, string>();
  for (const household of households) {
    const { name: org, phone } = household.association.organization;
    if (phone) phones.set(org, phone);
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-soh-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary"
      >
        <ArrowLeft size={16} />
        Айл өрх рүү буцах
      </button>

      {/* Common region: хэн бэ гэдэг мэдээлэл нэг картад */}
      <section className="rounded-[28px] border border-soh-line bg-white px-[18px] pt-5">
        <div className="flex items-center gap-3.5">
          <span className="flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-soh-primary-light to-soh-primary text-2xl font-extrabold text-white">
            {name.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[19px] font-extrabold text-soh-ink">{name}</h2>
            <p className="truncate text-[13px] text-soh-muted">{profile.email}</p>
            {profile.verified && (
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-soh-success-soft px-2 py-0.5 text-[11.5px] font-bold text-soh-success">
                <BadgeCheck size={13} />
                Имэйл баталгаажсан
              </span>
            )}
          </div>
        </div>
        {/* Proximity: гурван тоо нэг мөрөнд */}
        <div className="mt-[18px] flex divide-x divide-soh-divider border-t border-soh-divider">
          <Stat value={households.length} label="Айл" />
          <Stat value={unpaid} label="Төлөгдөөгүй" color={unpaid ? "#A15C00" : undefined} />
          <Stat value={paid} label="Төлсөн" color="#0F7A4D" />
        </div>
      </section>

      <Group title="Мэдэгдэл">
        <Row
          icon={MailCheck}
          title="Сануулга ирэх имэйл"
          subtitle={profile.email}
          trailing={<span className="text-sm font-bold text-soh-primary">{profile.verified ? "Солих" : "Холбох"}</span>}
          onClick={onEditEmail}
        />
      </Group>

      <Group title="Миний айлууд">
        {households.map((household) => (
          <Row
            key={household.id}
            icon={Building2}
            title={household.association.organization.name}
            subtitle={placeLabel(household)}
            onClick={onBack}
          />
        ))}
        <Row
          icon={HousePlus}
          title="Айл нэмэх"
          subtitle="СӨХ-өө хайж, тоотоо холбох"
          accent
          onClick={onAddHome}
        />
      </Group>

      <ResidentAgreements onVerifyEmail={onEditEmail} />

      {(!embedded || phones.size > 0) && (
        <Group title="СӨХ">
          {[...phones].map(([org, phone]) => (
            <Row
              key={org}
              icon={Phone}
              title={org}
              subtitle={phone}
              href={`tel:${phone}`}
              external
            />
          ))}
          {!embedded && (
            <Row
              icon={Building2}
              title="Байгууллагын удирдлага"
              subtitle="СӨХ-ийн ажилтнуудад зориулсан web удирдлага"
              trailing={<ExternalLink size={18} className="text-soh-hint" />}
              href="/soh/manage"
            />
          )}
        </Group>
      )}
    </div>
  );
}
