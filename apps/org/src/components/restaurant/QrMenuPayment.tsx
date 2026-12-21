import { useMemo, useState } from "react";
import { Loader2, RefreshCw, Smartphone } from "lucide-react";
import Image from "next/image";
import { QrGenerator } from "@mgl/ui";
import { money } from "@/lib/org-format";
import type { RestaurantPublicQPayInvoice } from "@/lib/restaurant-pos-api";
import { QrMenuDialog } from "./QrMenuDialog";
import styles from "./QrMenu.module.css";

const LOCAL_BANK_APP_LOGOS = [
  {
    src: "/payment-apps/khan-bank.png",
    patterns: ["khan bank", "khan", "хаан банк", "хаан"],
  },
  {
    src: "/payment-apps/state-bank.png",
    patterns: ["state bank", "statebank", "төрийн банк", "төрийн"],
  },
  {
    src: "/payment-apps/xac-bank.png",
    patterns: [
      "xac bank",
      "xac",
      "khas bank",
      "khas",
      "хас банк",
      "хасбанк",
      "хас",
    ],
  },
  {
    src: "/payment-apps/tdb.png",
    patterns: [
      "trade and development",
      "tdb online",
      "tdb",
      "худалдаа хөгжлийн",
      "худалдаа",
    ],
  },
  {
    src: "/payment-apps/social-pay.png",
    patterns: ["social pay", "socialpay"],
  },
  {
    src: "/payment-apps/most-money.png",
    patterns: ["most money", "mostmoney", "most"],
  },
  {
    src: "/payment-apps/national-investment-bank.png",
    patterns: [
      "national investment bank",
      "national investment",
      "investment bank",
      "nib",
      "үндэсний хөрөнгө оруулалтын банк",
      "үндэсний хөрөнгө",
    ],
  },
  {
    src: "/payment-apps/chinggis-khaan-bank.png",
    patterns: [
      "chinggis khaan",
      "chinggis",
      "chingis",
      "чингис хаан",
      "чингис",
    ],
  },
  {
    src: "/payment-apps/capitron-bank.png",
    patterns: ["capitron bank", "capitron", "капитрон банк", "капитрон"],
  },
  {
    src: "/payment-apps/bogd-bank.png",
    patterns: ["bogd bank", "bogd", "богд банк", "богд"],
  },
  {
    src: "/payment-apps/toki.png",
    patterns: ["toki app", "toki pay", "toki"],
  },
  {
    src: "/payment-apps/arig-bank.png",
    patterns: ["arig bank", "arig", "ариг банк", "ариг"],
  },
  {
    src: "/payment-apps/monpay.png",
    patterns: ["monpay", "mon pay", "мон пэй"],
  },
  {
    src: "/payment-apps/hipay.png",
    patterns: ["hipay", "hi pay"],
  },
  {
    src: "/payment-apps/happy-pay.png",
    patterns: ["happy pay mn", "happy pay", "happypay"],
  },
  {
    src: "/payment-apps/sono.png",
    patterns: ["sono"],
  },
  {
    src: "/payment-apps/payon.png",
    patterns: ["payon", "pay on"],
  },
] as const;

type BankDeepLinkLike = {
  name?: string;
  description?: string;
  logo?: string;
  link?: string;
};

const normalizeBankText = (value?: string) =>
  String(value || "")
    .trim()
    .toLowerCase();

function findLocalBankLogo(link: BankDeepLinkLike) {
  const haystack = normalizeBankText(
    [link.name, link.description, link.link].filter(Boolean).join(" "),
  );
  let bestMatch: { src: string; score: number } | null = null;

  for (const logo of LOCAL_BANK_APP_LOGOS) {
    for (const pattern of logo.patterns) {
      const normalizedPattern = normalizeBankText(pattern);
      if (!normalizedPattern || !haystack.includes(normalizedPattern)) continue;
      if (!bestMatch || normalizedPattern.length > bestMatch.score) {
        bestMatch = { src: logo.src, score: normalizedPattern.length };
      }
    }
  }

  return bestMatch?.src;
}

function looksLikeBase64Image(value: string) {
  if (value.length < 80 || value.includes("/") || value.includes("\\")) {
    return false;
  }
  return /^[A-Za-z0-9+/=]+$/.test(value);
}

function getBankLogoCandidates(link: BankDeepLinkLike) {
  const logo = String(link.logo || "").trim();
  const localLogo = findLocalBankLogo(link);
  const candidates: string[] = [];

  if (logo.startsWith("data:image")) {
    candidates.push(logo);
  } else if (looksLikeBase64Image(logo)) {
    candidates.push(`data:image/png;base64,${logo}`);
  } else if (logo.startsWith("//")) {
    candidates.push(`https:${logo}`);
  } else if (logo.startsWith("http://")) {
    candidates.push(`https://${logo.slice("http://".length)}`, logo);
  } else if (logo.startsWith("https://") || logo.startsWith("/payment-apps/")) {
    candidates.push(logo);
  } else if (logo) {
    const path = logo.replace(/^\/+/, "");
    candidates.push(
      `https://api.minu.mn/${path}`,
      `https://api.minu.mn/qrpay/${path}`,
      `https://api.minu.mn/deeplink/${path}`,
    );
  }

  if (localLogo) candidates.push(localLogo);
  return [...new Set(candidates)];
}

function BankAppLogo({ link }: { link: BankDeepLinkLike }) {
  const candidates = useMemo(() => getBankLogoCandidates(link), [link]);
  const [candidateIndex, setCandidateIndex] = useState(0);
  const src = candidates[candidateIndex];

  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        onError={() => setCandidateIndex((index) => index + 1)}
        className="h-full w-full object-contain p-1"
      />
    );
  }

  return <Smartphone className="h-4 w-4" />;
}

type Props = {
  invoice: RestaurantPublicQPayInvoice | null;
  tableLabel?: string;
  checking: boolean;
  hasCart: boolean;
  error: string;
  onClose: () => void;
  onCheck: () => void;
  onExpired: () => void;
  onCancel: () => void;
  cancelling: boolean;
};

export function QrMenuPayment({
  invoice,
  tableLabel,
  checking,
  hasCart,
  error,
  onClose,
  onCheck,
  onExpired,
  onCancel,
  cancelling,
}: Props) {
  const expired = invoice?.status === "EXPIRED";
  const pending = invoice?.status === "PENDING";
  const bankLinks = invoice?.deepLinks ?? [];
  const subtitle =
    invoice?.orderMode === "DELIVERY"
      ? "Хүргэлтийн захиалга"
      : tableLabel
        ? `Ширээ ${tableLabel}`
        : "Таны захиалга";

  return (
    <QrMenuDialog
      title="Захиалгын төлбөр"
      subtitle={subtitle}
      onClose={onClose}
      busy={cancelling}
      footer={
        <div className="space-y-2">
          {pending && (
            <button
              type="button"
              onClick={onCancel}
              disabled={cancelling}
              className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm font-bold disabled:opacity-50"
            >
              {cancelling ? "Цуцалж байна…" : "QR цуцлаад сагс засах"}
            </button>
          )}
          <button
            type="button"
            onClick={expired ? onExpired : onCheck}
            disabled={checking || cancelling}
            className={`${styles.primary} flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold`}
          >
            {checking ? (
              <Loader2
                size={17}
                aria-hidden="true"
                className="motion-safe:animate-spin"
              />
            ) : (
              <RefreshCw size={17} aria-hidden="true" />
            )}
            {expired
              ? hasCart
                ? "Сагс руу буцах"
                : "Цэс рүү буцах"
              : "Төлбөр шалгах"}
          </button>
        </div>
      }
    >
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700"
        >
          {error}
        </p>
      )}
      {!invoice ? (
        <p role="status" className="py-7 text-center text-sm text-stone-600">
          {error
            ? "Банкнаас төлбөрийн мэдээлэл хүлээгдэж байна."
            : "Нэхэмжлэлийн төлөв шалгаж байна…"}
        </p>
      ) : (
        <>
          <div
            className={`${styles.amountPanel} mb-5 rounded-2xl p-4 text-center`}
          >
            <p className="text-sm text-stone-600">Нийт төлөх дүн</p>
            <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums">
              {money(invoice.amount)}
            </p>
            {expired && (
              <p
                role="status"
                className="mt-2 text-sm font-semibold text-amber-800"
              >
                Нэхэмжлэлийн хугацаа дууссан.
              </p>
            )}
            {invoice.status === "PAID" && (
              <p role="status" className="mt-2 text-sm text-[var(--red)]">
                Төлбөр төлөгдсөн. Захиалгын дугаарыг авч байна…
              </p>
            )}
          </div>
          {pending && !cancelling && (
            <>
              {bankLinks.length > 0 ? (
                <>
                  <h3 className="mb-3 font-bold">Төлөх банкаа сонгоно уу</h3>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {bankLinks.map((link, index) => (
                      <a
                        key={`${link.link}-${index}`}
                        href={link.link}
                        className="flex min-h-20 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-stone-200 p-2 text-center hover:bg-stone-50"
                      >
                        <span className="grid size-10 place-items-center overflow-hidden rounded-lg bg-stone-50">
                          <BankAppLogo link={link} />
                        </span>
                        <span className="text-xs leading-4 font-semibold [overflow-wrap:anywhere]">
                          {link.name || link.description || "Банкны апп"}
                        </span>
                      </a>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-stone-200 p-4">
                  <p className="text-center text-sm text-stone-600">
                    Өөр төхөөрөмжөөр энэ QR кодыг уншуулж төлнө үү.
                  </p>
                  {invoice.qrText ? (
                    <QrGenerator value={invoice.qrText} size={180} level="M" />
                  ) : invoice.qrImage ? (
                    <Image
                      src={`data:image/png;base64,${invoice.qrImage}`}
                      unoptimized
                      width={180}
                      height={180}
                      alt="Төлбөрийн QR код"
                    />
                  ) : (
                    <p className="text-sm text-stone-600">
                      Төлбөрийн QR код хүлээгдэж байна.
                    </p>
                  )}
                </div>
              )}
              <p className="mt-4 text-center text-xs text-stone-600">
                {new Date(invoice.expiresAt).toLocaleTimeString("mn-MN", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}{" "}
                хүртэл төлөх боломжтой
              </p>
            </>
          )}
        </>
      )}
    </QrMenuDialog>
  );
}
