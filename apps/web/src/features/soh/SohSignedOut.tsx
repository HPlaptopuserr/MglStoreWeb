"use client";
import Link from "next/link";
import { ArrowRight, Building2, LogIn, MailCheck, ReceiptText, ShieldCheck, UserRound } from "lucide-react";
import { primary, secondary } from "./ui";

const onboarding = [
  { icon: LogIn, title: "Нэвтрэх", detail: "MGL Store бүртгэлээрээ нэвтэрнэ." },
  { icon: MailCheck, title: "Имэйл баталгаажуулах", detail: "Сануулга ирэх хаягаа 6 оронтой кодоор баталгаажуулна." },
  { icon: Building2, title: "Айлтайгаа холбогдох", detail: "СӨХ-өөс өгсөн урилгын кодыг оруулна." },
];
const features = [
  { icon: ReceiptText, title: "Сарын төлбөр", detail: "Нэхэмжлэл, төлсөн түүхээ харах" },
  { icon: ShieldCheck, title: "Minu Dynamic QR", detail: "Өөрийн банкны апп-аар төлөх" },
  { icon: MailCheck, title: "Имэйл сануулга", detail: "СӨХ-ийн тогтоосон өдөр мэдэгдэл авах" },
];

/** App-аас ирсэн нэвтрэлтийг (handoff) шалгах хооронд. */
export function AppSigningIn() {
  return (
          // App-аас ирсэн нэвтрэлтийг (handoff) шалгах хооронд — брэндтэй, тайван төлөв
          <section
            role="status"
            className="flex flex-col items-center rounded-[28px] border border-soh-line bg-white px-5 py-10 text-center"
          >
            <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-soh-primary-soft text-soh-primary">
              <Building2 size={26} />
              <span className="absolute -bottom-1 -right-1 h-5 w-5 animate-spin rounded-full border-2 border-soh-primary border-t-transparent bg-white" />
            </span>
            <p className="mt-4 font-bold text-soh-ink">MGL Store бүртгэлээр нэвтэрч байна…</p>
            <p className="mt-1 text-sm text-soh-muted">Түр хүлээнэ үү.</p>
            <div className="mt-6 w-full space-y-3" aria-hidden="true">
              <div className="h-28 animate-pulse rounded-3xl bg-soh-primary-soft" />
              <div className="h-16 animate-pulse rounded-2xl bg-soh-canvas" />
              <div className="h-16 animate-pulse rounded-2xl bg-soh-canvas" />
            </div>
          </section>
  );
}

/** App дотор нэвтрээгүй үед: нэг зорилготой карт. */
export function AppSignedOutCard({ onLogin }: { onLogin: () => void }) {
  return (
          // App дотор: маркетинггүй, нэг зорилготой нэвтрэх карт (figure/ground)
          <section className="rounded-[28px] border border-soh-line bg-white p-5">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-soh-primary-soft text-soh-primary">
              <Building2 size={24} />
            </span>
            <h1 className="mt-4 text-xl font-extrabold text-soh-ink">
              Гэрийнхээ төлбөрийг хялбар хяная
            </h1>
            <p className="mt-1 text-sm leading-6 text-soh-muted">
              Нэхэмжлэл харах, Minu QR-аар төлөх, сануулга авах.
            </p>
            <p className="mt-4 flex items-start gap-2 rounded-2xl bg-soh-primary-soft px-3.5 py-3 text-[13px] leading-5 text-soh-primary-strong">
              <UserRound size={16} className="mt-0.5 shrink-0" />
              MGL Store app-д нэвтэрсэн бүртгэлээрээ (утас эсвэл имэйл) нэвтэрнэ үү.
            </p>
            <ol className="mt-5 space-y-3">
              {onboarding.map((step, index) => (
                <li key={step.title} className="flex items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-soh-primary-soft text-xs font-bold text-soh-primary">
                    {index + 1}
                  </span>
                  <span className="pt-0.5">
                    <span className="block text-sm font-bold text-soh-ink">{step.title}</span>
                    <span className="block text-[13px] text-soh-muted">{step.detail}</span>
                  </span>
                </li>
              ))}
            </ol>
            <button
              type="button"
              onClick={() => onLogin()}
              className={`${primary} mt-6 w-full`}
            >
              <LogIn size={16} />
              Нэвтрэх / Бүртгүүлэх
            </button>
          </section>
  );
}

export function WebAdminSignedOut({ onLogin }: { onLogin: () => void }) {
  return (
    <section
      aria-labelledby="soh-admin-login-title"
      className="mx-auto max-w-lg rounded-3xl border border-soh-line bg-white p-6 shadow-sm sm:p-8"
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-soh-primary-soft text-soh-primary">
        <Building2 size={24} aria-hidden="true" />
      </span>
      <h1 id="soh-admin-login-title" className="mt-4 text-2xl font-bold tracking-tight text-soh-ink sm:text-3xl">
        СӨХ-ийн удирдлагад нэвтрэх
      </h1>
      <p className="mt-2 text-sm leading-6 text-soh-muted">
        Байр, тоот болон нэхэмжлэлээ удирдахын тулд MGL Store бүртгэлээрээ нэвтэрнэ үү.
      </p>
      <button type="button" onClick={onLogin} className={`${primary} mt-6 w-full sm:w-auto`}>
        <LogIn size={16} aria-hidden="true" />
        Нэвтрэх
      </button>
    </section>
  );
}

export function WebResidentSignedOut({ onLogin }: { onLogin: () => void }) {
  return (
          <div className="space-y-5">
            <section className="grid overflow-hidden rounded-3xl bg-gradient-to-br from-soh-navy to-soh-navy-light text-white md:grid-cols-[1.4fr_1fr]">
              <div className="p-6 sm:p-10">
                <p className="text-sm font-semibold text-soh-primary-200">
                  Таны байр. Таны төлбөр.
                </p>
                <h2 className="mt-3 max-w-md text-[1.75rem] font-bold leading-tight sm:text-4xl">
                  Ил тод бүртгэл,
                  <br />
                  амар тайван амьдрал.
                </h2>
                {/* Continuity: эхлэх 3 алхамыг нэг шугамаар */}
                <ol className="mt-7 space-y-0">
                  {onboarding.map((step, index) => (
                    <li key={step.title} className="relative flex gap-4 pb-5 last:pb-0">
                      {index < onboarding.length - 1 && (
                        <span
                          aria-hidden="true"
                          className="absolute left-4 top-9 h-[calc(100%-2.5rem)] w-px bg-soh-primary"
                        />
                      )}
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-soh-primary-strong text-sm font-bold text-soh-primary-100 ring-1 ring-soh-primary">
                        {index + 1}
                      </span>
                      <div className="pt-1">
                        <h3 className="text-sm font-bold">{step.title}</h3>
                        <p className="mt-0.5 text-sm text-soh-primary-100/80">
                          {step.detail}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
                <button
                  type="button"
                  onClick={() => onLogin()}
                  className="mt-8 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-6 text-sm font-bold text-soh-navy shadow-sm transition hover:bg-soh-primary-soft active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-soh-navy sm:w-auto"
                >
                  Нэвтрэх / Бүртгүүлэх
                  <ArrowRight size={16} />
                </button>
              </div>
              <div className="flex flex-col justify-center gap-3 border-t border-white/10 bg-white/5 p-6 sm:p-7 md:border-l md:border-t-0">
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-soh-primary-300">
                  Юу хийж болох вэ
                </p>
                {features.map((item) => (
                  <div
                    key={item.title}
                    className="flex gap-3 rounded-2xl bg-white/5 p-4 ring-1 ring-inset ring-white/10"
                  >
                    <item.icon className="mt-0.5 h-5 w-5 shrink-0 text-soh-primary-200" />
                    <div>
                      <h3 className="text-sm font-semibold">{item.title}</h3>
                      <p className="mt-0.5 text-sm text-soh-primary-100/80">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-slate-300 bg-white p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <span className="rounded-xl bg-slate-100 p-2.5 text-slate-600">
                  <Building2 className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-bold">СӨХ-ийн байгууллага удирддаг уу?</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Байгууллагаа web-ээр бүртгүүлж, айлын төлбөрөө хөтлөөрэй.
                  </p>
                </div>
              </div>
              <Link className={secondary} href="/soh/manage">
                СӨХ бүртгүүлэх
                <ArrowRight size={16} />
              </Link>
            </div>
          </div>
  );
}
