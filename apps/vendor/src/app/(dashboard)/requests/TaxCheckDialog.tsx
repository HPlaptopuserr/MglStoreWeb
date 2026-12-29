import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Loader2, Search } from "lucide-react";
import {
  getCashierPosApi,
  type EbarimtInfo,
  type InvalidReceiptSnapshot,
} from "@/features/pos/api/ebarimt";
import {
  ebarimtTinUrl,
  lookupEbarimtTin,
  type EbarimtTinLookupResult,
} from "@/features/pos/api/ebarimt-tin";
import { PosDialog } from "@/features/pos/components/PosDialog";

const buttonStyle = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50";
const linkStyle = "inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600";

type CheckResult<T> =
  | { status: "idle" | "loading" | "error" }
  | { status: "success"; data: T };

function PosApiCheck<T>({ title, url, read, renderResult }: {
  title: string;
  url: string;
  read: (signal: AbortSignal) => Promise<T>;
  renderResult: (data: T) => ReactNode;
}) {
  const [result, setResult] = useState<CheckResult<T>>({ status: "idle" });
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function check() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setResult({ status: "loading" });
    try {
      const data = await read(controller.signal);
      if (!controller.signal.aborted) setResult({ status: "success", data });
    } catch {
      if (!controller.signal.aborted) setResult({ status: "error" });
    } finally {
      pending.current = null;
    }
  }

  const loading = result.status === "loading";
  return (
    <section className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div>
          <h3 className="font-bold text-slate-950">{title}</h3>
          <a
            href={url}
            title={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${title} · Шинэ цонхонд нээх`}
            className={linkStyle}
          >
            Шинэ цонхонд нээх <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </div>
        <button
          type="button"
          aria-label={`${title} шалгах`}
          disabled={loading}
          onClick={check}
          className={buttonStyle}
        >
          {loading ? <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
          {loading ? "Шалгаж байна…" : "Шалгах"}
        </button>
      </div>
      <div role="status" className="text-sm leading-6">
        {loading && <span className="sr-only">{title} шалгаж байна…</span>}
        {result.status === "error" && (
          <p className="mt-2 rounded-lg bg-rose-50 p-3 text-rose-800">
            PosAPI-д холбогдож чадсангүй. Кассын компьютер дээр PosService-ийг ажиллуулж,
            хөтөч дотоод сүлжээний зөвшөөрөл хүсвэл олгоод дахин шалгана уу.
          </p>
        )}
        {result.status === "success" && (
          <div className="mt-2 rounded-lg bg-slate-50 p-3">{renderResult(result.data)}</div>
        )}
      </div>
    </section>
  );
}

function CashierInfo({ info }: { info: EbarimtInfo | null }) {
  if (!info) return <p className="text-amber-800">Кассын мэдээллийг уншиж чадсангүй. PosAPI-ийн удирдлагаас идэвхжүүлэлтээ шалгана уу.</p>;

  const fields = [
    ["POS дугаар", info.posNo],
    ["Оператор", info.operatorName],
    ["Операторын ТТД", info.operatorTIN],
    ["Сүүлд илгээсэн", info.lastSentDate],
    ["Хувилбар", info.version],
  ];
  const merchants = Array.isArray(info.merchants) ? info.merchants.filter(item => item?.tin || item?.name) : [];
  return (
    <div className="space-y-3 break-words">
      <dl className="grid gap-2 sm:grid-cols-2">
        {fields.map(([label, value]) => value && (
          <div key={label}>
            <dt className="text-slate-600">{label}</dt>
            <dd className="font-semibold tabular-nums">{String(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-slate-200 pt-2">
        <p className="font-semibold">Борлуулагч</p>
        {merchants.length ? (
          <ul className="space-y-2">
            {merchants.map((merchant, index) => (
              <li key={index}>
                {merchant.name && <p>{String(merchant.name)}</p>}
                <p className="tabular-nums">
                  {merchant.tin ? `ТТД ${merchant.tin}` : "ТТД дутуу"}
                  {typeof merchant.vatPayer === "boolean" && (merchant.vatPayer ? " · НӨАТ төлөгч" : " · НӨАТ төлөгч биш")}
                </p>
              </li>
            ))}
          </ul>
        ) : <p className="text-amber-800">Борлуулагчийн мэдээлэл ирсэнгүй. PosAPI-ийн бүртгэлээ шалгана уу.</p>}
      </div>
    </div>
  );
}

function InvalidReceipts({ snapshot }: { snapshot: InvalidReceiptSnapshot }) {
  if (!snapshot.recognized) return <p className="text-amber-800">Алдаатай баримтын жагсаалтыг уншиж чадсангүй. Шинэ цонхонд нээж шалгана уу.</p>;
  if (!snapshot.receipts.length) return <p className="font-semibold text-emerald-800">Энэ PosAPI-д алдаатай баримт алга.</p>;
  return (
    <div className="space-y-1">
      <p className="font-semibold text-amber-800">{snapshot.receipts.length} алдаатай баримт байна.</p>
      <ul className="max-h-36 overflow-y-auto break-all tabular-nums" aria-label="Алдаатай баримтын дугаарууд">
        {snapshot.receipts.map(receipt => <li key={receipt.id}>{receipt.id}</li>)}
      </ul>
    </div>
  );
}

function CompanyLookup() {
  const id = useId();
  const [regNo, setRegNo] = useState("");
  const [company, setCompany] = useState<EbarimtTinLookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const valid = /^\d{7}$/.test(regNo);
  const invalid = regNo.length > 0 && !valid;

  async function checkCompany() {
    if (loading || !valid) return;
    setCompany(null);
    setError("");
    setLoading(true);
    try {
      setCompany(await lookupEbarimtTin(regNo));
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "Байгууллагын ТТД-ийг шалгаж чадсангүй.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={event => { event.preventDefault(); void checkCompany(); }}
      className="space-y-3 rounded-xl border border-slate-200 p-4"
    >
      <label htmlFor={id} className="block font-bold text-slate-950">Байгууллагын регистр</label>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-help` : undefined}
          value={regNo}
          onChange={event => {
            setRegNo(event.target.value.trim());
            setCompany(null);
            setError("");
          }}
          inputMode="numeric"
          autoComplete="off"
          placeholder="7 оронтой дугаар"
          required
          pattern="[0-9]{7}"
          disabled={loading}
          className="min-h-11 min-w-40 flex-1 rounded-lg border border-slate-300 px-3 tabular-nums focus-visible:outline-2 focus-visible:outline-blue-600"
        />
        <button type="submit" disabled={loading || !valid} className={buttonStyle}>
          {loading ? "Лавлаж байна…" : "ТТД шалгах"}
        </button>
      </div>
      {invalid && (
        <p id={`${id}-help`} className="text-sm text-rose-800">
          Байгууллагын регистр 7 оронтой байна.
        </p>
      )}
      {company && (
        <div role="status" className="break-words rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
          {company.name && <p className="font-semibold">{company.name}</p>}
          <p className="tabular-nums">ТТД {company.tin}</p>
        </div>
      )}
      {error && (
        <div className="text-sm">
          <p role="alert" className="text-rose-800">{error}</p>
          <a href={ebarimtTinUrl(regNo)} target="_blank" rel="noopener noreferrer" className={linkStyle}>
            eBarimt-ээс ТТД шалгах <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </div>
      )}
    </form>
  );
}

export function TaxCheckDialog({ onClose }: { onClose: () => void }) {
  const [posApi] = useState(getCashierPosApi);
  return (
    <PosDialog title="Татвар шалгах" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 p-4">
          <div>
            <p className="font-bold text-emerald-950">Энэ компьютерийн PosAPI</p>
            <p className="break-all text-sm text-emerald-800">{posApi.origin}</p>
          </div>
          <a
            href={posApi.webUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            PosAPI нээх <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </div>
        <PosApiCheck
          title="Кассын мэдээлэл"
          url={posApi.infoUrl}
          read={posApi.readInfo}
          renderResult={info => <CashierInfo info={info} />}
        />
        <PosApiCheck
          title="Алдаатай баримт"
          url={posApi.invalidReceiptsUrl}
          read={posApi.readInvalidReceipts}
          renderResult={snapshot => <InvalidReceipts snapshot={snapshot} />}
        />
        <CompanyLookup />
      </div>
    </PosDialog>
  );
}
