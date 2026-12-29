import { BookOpen, ChevronDown, Download, Monitor, ReceiptText, Search, Usb } from "lucide-react";
import {
  USB_BRIDGE_FIRST_INSTALL_URL,
  USB_BRIDGE_UPDATE_URL,
} from "@/features/pos/utils/bridge-downloads";
import { GuideSteps, programGuides } from "./RequestGuides";

const programs = [
  {
    guide: programGuides.ebarimt,
    description: "Төлбөрийн баримт үүсгэх · Windows",
    icon: ReceiptText,
    iconStyle: "bg-emerald-50 text-emerald-700",
    files: [
      { label: "Суулгац (.zip)", href: "https://share.itc.gov.mn/share/developer/PosService_3.0.12-Prod.zip" },
    ],
  },
  {
    guide: programGuides.bridge,
    description: "USB картын терминал холбох · Windows",
    icon: Usb,
    iconStyle: "bg-blue-50 text-blue-700",
    files: [
      { label: "Суулгагч (.exe)", href: USB_BRIDGE_FIRST_INSTALL_URL },
      { label: "Шинэчлэлт (.zip)", href: USB_BRIDGE_UPDATE_URL },
    ],
  },
  {
    guide: programGuides.anydesk,
    description: "Кассандаа алсаас тусламж авах",
    icon: Monitor,
    iconStyle: "bg-red-50 text-red-600",
    files: [
      { label: "Windows", href: "https://download.anydesk.com/AnyDesk.exe" },
      { label: "macOS", href: "https://download.anydesk.com/anydesk.dmg" },
    ],
  },
];

export function CashierDownloads({ onCheckTax }: { onCheckTax: () => void }) {
  return (
    <section
      id="cashier-downloads"
      aria-labelledby="cashier-downloads-title"
      className="min-w-0 scroll-mt-20 rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <h2 id="cashier-downloads-title" className="border-b border-slate-100 px-5 py-4 text-lg font-bold text-slate-950">
        Кассын програмууд
      </h2>
      <ul className="divide-y divide-slate-100 px-5">
        {programs.map(({ guide, description, icon: Icon, iconStyle, files }) => (
          <li key={guide.title} className="space-y-3 py-4">
            <div className="flex items-center gap-3">
              <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${iconStyle}`}>
                <Icon size={20} aria-hidden="true" />
              </span>
              <div>
                <h3 className="font-bold text-slate-900">{guide.title}</h3>
                <p className="text-sm text-slate-600">{description}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {files.map(({ label, href }) => (
                <a
                  key={href}
                  href={href}
                  download
                  referrerPolicy="no-referrer"
                  aria-label={`${guide.title} · ${label} татах`}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-blue-200 bg-blue-50 px-3 text-sm font-semibold text-blue-800 hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <Download size={16} aria-hidden="true" />
                  {label}
                </a>
              ))}
              {guide === programGuides.ebarimt && (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={onCheckTax}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  <Search size={16} aria-hidden="true" />
                  PosAPI шалгах
                </button>
              )}
            </div>
            <details className="group">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-semibold text-slate-700 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 [&::-webkit-details-marker]:hidden">
                <BookOpen size={16} aria-hidden="true" />
                {guide === programGuides.anydesk ? "Ашиглах заавар" : "Суулгах заавар"}
                <span className="sr-only"> · {guide.title}</span>
                <ChevronDown size={16} className="ml-auto group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="mt-2 rounded-xl bg-slate-50 p-4">
                <GuideSteps guide={guide} />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
