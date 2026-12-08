"use client";
import { useEffect, useState, type FormEvent } from "react";
import { CreditCard, RefreshCw, X } from "lucide-react";
import type { User } from "./contracts";
import { request } from "./api";
interface Billing {
  amount: number;
  currency: string;
  exempt: boolean;
  startedAt: number | null;
  paidUntil: number | null;
  dueAt: number | null;
  blockedAt: number | null;
  canSend: boolean;
  overdue: boolean;
  invoice: {
    id: string;
    status: string;
    qrImage?: string;
    urls?: { name: string; link: string }[];
  } | null;
  history: {
    id: string;
    method: string;
    amount: number;
    paidAt: number;
    validUntil: number;
  }[];
}
const date = (value: number | null) =>
  value
    ? new Intl.DateTimeFormat("mn-MN", {
        timeZone: "Asia/Ulaanbaatar",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(value)
    : "—";
function safeBankLink(link: string) {
  try {
    const url = new URL(link);
    return url.protocol === "https:" ||
      /^(?:[a-z0-9-]*bank|qpaywallet|socialpay|monpay|most|mbank|tdbm|xac|khan|golomt|state|bogd|capitron|arig):$/.test(
        url.protocol,
      )
      ? link
      : null;
  } catch {
    return null;
  }
}
export function BillingPanel() {
  const [billing, setBilling] = useState<Billing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      setBilling((await request<{ billing: Billing }>("/api/billing")).billing);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Ачаалж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function action(check: boolean) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{ billing: Billing }>(
        check ? "/api/billing/check" : "/api/billing",
        {
          method: "POST",
          ...(check
            ? { body: JSON.stringify({ id: billing?.invoice?.id }) }
            : {}),
        },
      );
      setBilling(result.billing);
      if (check)
        setNotice(
          result.billing.invoice
            ? "Төлбөр хараахан баталгаажаагүй байна."
            : "Төлбөр баталгаажиж, нэг сараар сунгагдлаа.",
        );
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Төлбөрийг шалгаж чадсангүй.",
      );
      await request<{ billing: Billing }>("/api/billing")
        .then((result) => setBilling(result.billing))
        .catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (billing?.invoice?.status !== "pending") return;
    const id = billing.invoice.id;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !busy) {
        void request<{ billing: Billing }>("/api/billing/check", {
          method: "POST",
          body: JSON.stringify({ id }),
        })
          .then((result) => setBilling(result.billing))
          .catch(() => undefined);
      }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [billing?.invoice?.id, billing?.invoice?.status, busy]);
  return (
    <section className="admin-content billing-content">
      <div className="section-heading">
        <div>
          <div className="section-kicker">OFFICE MAIL</div>
          <h1>Сарын төлбөр</h1>
          <p>Хэрэглэгч тус бүр 5,000₮ / сар</p>
        </div>
        <button
          className="icon-button"
          disabled={busy}
          onClick={() => void refresh()}
          aria-label="Төлбөрийн төлөв шинэчлэх"
        >
          <RefreshCw size={19} />
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!billing ? (
        <p role="status">
          {busy
            ? "Ачаалж байна…"
            : "Мэдээлэл ачаалагдсангүй. Шинэчлэх товчийг дарна уу."}
        </p>
      ) : (
        <>
          <section className="office-card">
            <h2>
              {billing.exempt
                ? "Үндсэн админы бүртгэл"
                : billing.paidUntil && !billing.overdue
                  ? "Төлбөр төлөгдсөн"
                  : billing.canSend
                    ? "Төлбөр төлөх хугацаа"
                    : "Илгээх эрх түр хаагдсан"}
            </h2>
            {billing.exempt ? (
              <p>Үндсэн админы бүртгэлд сарын төлбөр тооцохгүй.</p>
            ) : (
              <>
                <p>
                  Төлсөн хугацаа: <b>{date(billing.paidUntil)}</b>
                </p>
                <p>
                  Төлөх өдөр: <b>{date(billing.dueAt)}</b> · Илгээх эрх хаагдах
                  өдөр: <b>{date(billing.blockedAt)}</b>
                </p>
                <p>
                  Төлбөрийн хугацаанаас 7 хоногийн дараа зөвхөн илгээх эрх
                  хаагдана. Захидал хүлээн авах, хуучин захидлаа унших боломж
                  үлдэнэ.
                </p>
                {!billing.invoice && (
                  <button
                    className="primary"
                    disabled={busy || !billing.startedAt}
                    onClick={() => void action(false)}
                  >
                    <CreditCard size={18} />
                    {busy
                      ? "Нэхэмжлэл бэлтгэж байна…"
                      : "QPay / банкны QR · 5,000₮"}
                  </button>
                )}
                {billing.invoice && (
                  <div className="office-invoice">
                    {billing.invoice.qrImage ? (
                      <>
                        <img
                          src={billing.invoice.qrImage}
                          alt="Office Mail сарын 5,000 төгрөгийн төлбөрийн QR"
                          width={260}
                          height={260}
                        />
                        <p>
                          Банкны апп-аар уншуулж 5,000₮ төлнө үү. Нэхэмжлэл:{" "}
                          {billing.invoice.id.slice(0, 8)}
                        </p>
                        <div className="bank-links">
                          {billing.invoice.urls?.map((bank, index) => {
                            const link = safeBankLink(bank.link);
                            return link ? (
                              <a
                                key={`${bank.name}-${index}`}
                                href={link}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {bank.name}
                              </a>
                            ) : null;
                          })}
                        </div>
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() => void action(true)}
                        >
                          {busy ? "Шалгаж байна…" : "Төлбөр шалгах"}
                        </button>
                      </>
                    ) : (
                      <p role="status">
                        {billing.invoice.status === "creating"
                          ? "Нэхэмжлэл бэлтгэж байна. Түр хүлээгээд төлөвийг шинэчилнэ үү."
                          : "Банкны нэхэмжлэлийг баталгаажуулж чадсангүй. Давхар төлбөрөөс сэргийлж админтай холбогдоно уу."}
                      </p>
                    )}
                  </div>
                )}
                <p className="modal-note">
                  Шилжүүлгээр төлсөн бол гүйлгээний баримтаа админд өгч, гараар
                  бүртгүүлж болно.
                </p>
              </>
            )}
          </section>
          <section className="office-card">
            <h2>Төлбөрийн түүх</h2>
            {billing.history.length ? (
              <div className="billing-history">
                {billing.history.map((payment) => (
                  <div key={payment.id}>
                    <b>{payment.amount.toLocaleString()}₮</b>
                    <span>
                      {payment.method === "manual"
                        ? "Админ бүртгэсэн"
                        : "Банкны QR"}
                    </span>
                    <span>{date(payment.paidAt)}</span>
                    <span>Хүчинтэй: {date(payment.validUntil)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p>Бүртгэгдсэн төлбөр байхгүй.</p>
            )}
          </section>
        </>
      )}
    </section>
  );
}
export function ManualPaymentForm({
  user,
  onClose,
  onPaid,
}: {
  user: User;
  onClose: () => void;
  onPaid: () => void;
}) {
  const [reference, setReference] = useState("");
  const [intent, setIntent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const id = intent ?? crypto.randomUUID();
    setIntent(id);
    try {
      await request("/api/admin/billing", {
        method: "POST",
        body: JSON.stringify({ userId: user.id, id, reference }),
      });
      onPaid();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Бүртгэж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="office-card">
      <div className="office-card-heading">
        <h2>Төлбөр бүртгэх · {user.name}</h2>
        <button
          className="icon-button"
          disabled={busy}
          onClick={onClose}
          aria-label="Төлбөрийн маягт хаах"
        >
          <X size={18} />
        </button>
      </div>
      <p>
        {user.phone} · {user.email} · 5,000₮ төлбөрөөр нэг сар сунгана.
      </p>
      <form onSubmit={submit}>
        <label>
          Банкны гүйлгээ / баримтын давтагдашгүй дугаар
          <input
            required
            minLength={4}
            maxLength={100}
            value={reference}
            disabled={busy}
            onChange={(event) => {
              setReference(event.target.value);
              setIntent(null);
            }}
          />
        </label>
        <label className="billing-confirm">
          <input type="checkbox" required disabled={busy} />
          5,000₮ бодитоор хүлээн авсан, баримтыг шалгасан.
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? "Бүртгэж байна…" : "5,000₮ төлбөр бүртгэх"}
        </button>
      </form>
    </section>
  );
}

export function SubscriptionNotice({ onManage }: { onManage: () => void }) {
  const [billing, setBilling] = useState<Billing | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (document.visibilityState === "visible")
        void request<{ billing: Billing }>("/api/billing")
          .then((result) => {
            if (active) setBilling(result.billing);
          })
          .catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);
  if (!billing || billing.exempt || !billing.overdue) return null;
  return (
    <div className="subscription-notice" role="status">
      <span>
        {billing.canSend
          ? `Сарын 5,000₮ төлбөрөө ${date(billing.blockedAt)}-наас өмнө төлнө үү.`
          : "Сарын төлбөрийн хугацаа дууссан тул илгээх эрх түр хаагдсан. Унших, хүлээн авах боломжтой."}
      </span>
      <button className="text-button" onClick={onManage}>
        Төлбөр төлөх
      </button>
    </div>
  );
}
