import {
  Building2,
  Clock3,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Truck,
} from "lucide-react";
import type { PartnerProfile } from "./partner-content.shared";

export function PartnerProfileSummary({
  partner,
  onEdit,
  categoryLabel,
}: {
  partner: PartnerProfile;
  onEdit: () => void;
  categoryLabel?: string;
}) {
  const fields = [
    { label: "Утас", value: partner.phone, icon: Phone },
    { label: "И-мэйл", value: partner.email, icon: Mail },
    { label: "Хаяг", value: partner.address, icon: MapPin },
  ];
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 p-5 sm:p-6">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">
            Байгууллагын профайл
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            Вэб дээр харагдах мэдээлэл. Засах горимыг нээсний дараа өөрчилнө.
          </p>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
        >
          <Pencil size={15} />
          Мэдээлэл засах
        </button>
      </div>
      <div className="grid gap-7 p-5 sm:p-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <div>
          <div className="relative aspect-[16/9] overflow-hidden rounded-xl bg-slate-100">
            {partner.bannerUrl ? (
              <img
                src={partner.bannerUrl}
                alt={`${partner.name} ковер`}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-slate-300">
                <Building2 size={36} />
              </div>
            )}
          </div>
          <div className="mt-4 flex items-center gap-3">
            {partner.logoUrl && (
              <img
                src={partner.logoUrl}
                alt=""
                className="h-11 w-11 rounded-xl border border-slate-100 object-cover"
              />
            )}
            <div>
              <p className="font-semibold text-slate-900">{partner.name}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {categoryLabel ||
                  partner.businessCategory ||
                  "Ангилал оруулаагүй"}
              </p>
            </div>
          </div>
          <p className="mt-4 whitespace-pre-line text-sm leading-6 text-slate-600">
            {partner.shortDescription || "Богино танилцуулга оруулаагүй."}
          </p>
        </div>
        <div className="min-w-0 space-y-6">
          <dl className="grid gap-5 sm:grid-cols-2">
            {fields.map(({ label, value, icon: Icon }) => (
              <div
                key={label}
                className={label === "Хаяг" ? "sm:col-span-2" : ""}
              >
                <dt className="flex items-center gap-2 text-xs font-medium text-slate-500">
                  <Icon size={14} />
                  {label}
                </dt>
                <dd className="mt-1.5 break-words text-sm font-medium text-slate-900">
                  {value || "Оруулаагүй"}
                </dd>
              </div>
            ))}
          </dl>
          <div className="border-t border-slate-100 pt-5">
            <h4 className="text-sm font-semibold text-slate-900">
              Байгууллагын тухай
            </h4>
            <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-600">
              {partner.description || "Дэлгэрэнгүй танилцуулга оруулаагүй."}
            </p>
          </div>
          <details className="group rounded-xl border border-slate-200">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700 focus-visible:outline-2 focus-visible:outline-indigo-600">
              Ажиллах цаг, хүргэлтийн мэдээлэл
            </summary>
            <div className="space-y-4 border-t border-slate-100 p-4 text-sm text-slate-600">
              <p className="flex gap-2">
                <Clock3 size={16} className="mt-0.5 shrink-0" />
                <span className="whitespace-pre-line">
                  {partner.openingHours?.length
                    ? partner.openingHours.join("\n")
                    : "Ажиллах цаг оруулаагүй"}
                </span>
              </p>
              <p className="flex gap-2">
                <Truck size={16} className="mt-0.5 shrink-0" />
                <span>
                  {partner.deliveryText || "Хүргэлтийн мэдээлэл оруулаагүй"}
                  {partner.deliveryPrice ? ` · ${partner.deliveryPrice}` : ""}
                </span>
              </p>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
