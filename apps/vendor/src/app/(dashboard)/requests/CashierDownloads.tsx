import { Download, Monitor, ReceiptText, Usb } from "lucide-react";
import {
  USB_BRIDGE_FIRST_INSTALL_URL,
  USB_BRIDGE_UPDATE_URL,
} from "@/features/pos/utils/bridge-downloads";

const programs = [
  {
    name: "PAX A35 Bridge",
    description: "USB картын терминал холбох · Windows",
    icon: Usb,
    iconStyle: "bg-blue-50 text-blue-700",
    files: [
      { label: "Суулгагч (.exe)", href: USB_BRIDGE_FIRST_INSTALL_URL },
      { label: "Шинэчлэлт (.zip)", href: USB_BRIDGE_UPDATE_URL },
    ],
    instructions: "Анх суулгах бол EXE файлыг ажиллуулна. Шинэчлэх бол ZIP-ээ задлаад apply-fix.cmd файлыг ажиллуулна.",
  },
  {
    name: "AnyDesk",
    description: "Кассандаа алсаас тусламж авах",
    icon: Monitor,
    iconStyle: "bg-red-50 text-red-600",
    files: [
      { label: "Windows", href: "https://download.anydesk.com/AnyDesk.exe" },
      { label: "macOS", href: "https://download.anydesk.com/anydesk.dmg" },
    ],
  },
  {
    name: "eBarimt PosAPI 3.0",
    description: "Төлбөрийн баримт үүсгэх",
    icon: ReceiptText,
    iconStyle: "bg-emerald-50 text-emerald-700",
    files: [
      { label: "Суулгац (.zip)", href: "https://share.itc.gov.mn/share/developer/PosService_3.0.12-Prod.zip" },
    ],
    instructions: "Windows дээр ZIP-ээ задлаад Package/windows хавтас дахь PosAPI_Setup-ийг ажиллуулна.",
  },
];

export function CashierDownloads() {
  return (
    <section
      id="cashier-downloads"
      aria-labelledby="cashier-downloads-title"
      className="rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <h2 id="cashier-downloads-title" className="border-b border-slate-100 px-5 py-4 text-lg font-bold text-slate-950">
        Кассын програмууд
      </h2>
      <ul className="divide-y divide-slate-100 px-5">
        {programs.map(({ name, description, icon: Icon, iconStyle, files, instructions }) => (
          <li key={name} className="space-y-3 py-5">
            <div className="flex items-center gap-3">
              <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${iconStyle}`}>
                <Icon size={20} aria-hidden="true" />
              </span>
              <div>
                <h3 className="font-bold text-slate-900">{name}</h3>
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
                  aria-label={`${name} · ${label} татах`}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-blue-200 bg-blue-50 px-3 text-sm font-semibold text-blue-800 hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <Download size={16} aria-hidden="true" />
                  {label}
                </a>
              ))}
            </div>
            {instructions && (
              <details className="text-sm text-slate-600">
                <summary className="w-fit cursor-pointer rounded text-sm font-medium text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600">
                  Суулгах заавар
                </summary>
                <p className="mt-2 leading-6">{instructions}</p>
              </details>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
