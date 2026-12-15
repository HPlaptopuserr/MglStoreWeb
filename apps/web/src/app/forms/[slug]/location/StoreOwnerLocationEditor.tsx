"use client";

import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  MapPin,
  ShieldCheck,
  Store,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { API } from "@/lib/api";
import {
  VerifyMnPanel,
  type VerifyMnSession,
} from "@/components/organisms/auth/VerifyMnPanel";
import {
  isEditableStore,
  isRecord,
  type EditableStore,
} from "./location-types";
import { StoreLocationForm } from "./StoreLocationForm";

function isSession(value: unknown): value is VerifyMnSession {
  return (
    isRecord(value) &&
    [
      "sessionId",
      "phone",
      "shortcode",
      "text",
      "smsUri",
      "displayInstruction",
      "expiresAt",
    ].every((key) => typeof value[key] === "string") &&
    typeof value.expiresAt === "string" &&
    Number.isFinite(Date.parse(value.expiresAt))
  );
}
async function request(path: string, body: Record<string, string>) {
  const response = await fetch(`${API}/forms/ii8jbLVL/location/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const data: unknown = await response.json();
  if (!response.ok || !isRecord(data))
    throw new Error(
      isRecord(data) && typeof data.message === "string"
        ? data.message
        : "Холболтоо шалгаад дахин оролдоно уу.",
    );
  return data;
}

export function StoreOwnerLocationEditor() {
  const [session, setSession] = useState<VerifyMnSession | null>(null);
  const [challenge, setChallenge] = useState("");
  const [stores, setStores] = useState<EditableStore[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!session) return;
    const expiresAt = Date.parse(session.expiresAt);
    function tick() {
      setRemaining(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    }
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [session]);
  const selected = stores?.find((store) => store.id === selectedId);
  function restart() {
    setSession(null);
    setChallenge("");
    setStores(null);
    setSelectedId("");
    setError("");
  }
  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const phone = new FormData(event.currentTarget).get("phone");
    if (typeof phone !== "string") return;
    setPending(true);
    setError("");
    try {
      const data = await request("start", { phone });
      if (!isSession(data.session) || typeof data.challengeToken !== "string")
        throw new Error("Баталгаажуулалтын мэдээлэл буруу байна.");
      setSession(data.session);
      setChallenge(data.challengeToken);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Холболтоо шалгана уу.",
      );
    } finally {
      setPending(false);
    }
  }
  async function verify() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const data = await request("verify", { challengeToken: challenge });
      if (!Array.isArray(data.stores) || !data.stores.every(isEditableStore))
        throw new Error("Дэлгүүрийн мэдээллийг ачаалж чадсангүй.");
      setStores(data.stores);
      setSelectedId(data.stores.length === 1 ? data.stores[0].id : "");
      setSession(null);
      setChallenge("");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Холболтоо шалгана уу.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="bg-[radial-gradient(ellipse_at_top_left,#eff6ff,transparent_60%)] px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-3xl">
        <Link
          href="/mgl-store"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-semibold text-slate-600 hover:text-blue-700"
        >
          <ArrowLeft aria-hidden className="h-4 w-4" /> MGL Store руу буцах
        </Link>
        <header className="py-6 sm:py-8">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.15em] text-blue-700">
            <MapPin aria-hidden className="h-4 w-4" /> Дэлгүүрийн эзэд
          </p>
          <h1 className="mt-3 text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
            Дэлгүүрийн байршлаа нэмэх
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-7 text-slate-600 sm:text-base">
            Өмнөх бүртгэлээ дахин бөглөх шаардлагагүй. Утсаа баталгаажуулаад
            дэлгүүрийнхээ хаяг, байршлыг шинэчлээрэй.
          </p>
        </header>
        <ol
          aria-label="Байршил нэмэх алхмууд"
          className="mb-6 grid grid-cols-3 gap-2 text-xs font-semibold sm:text-sm"
        >
          {[
            "Утсаа баталгаажуулах",
            "Дэлгүүрээ сонгох",
            "Байршлаа хадгалах",
          ].map((text, index) => (
            <li
              key={text}
              className={`flex items-center gap-2 rounded-xl px-2 py-3 sm:px-3 ${index === (stores === null ? 0 : selected ? 2 : 1) ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-500"}`}
            >
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-current text-[10px]">
                {index + 1}
              </span>
              {text}
            </li>
          ))}
        </ol>
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
          {stores === null ? (
            session ? (
              <VerifyMnPanel
                session={session}
                remainingSeconds={remaining}
                timeText={`${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`}
                loading={pending}
                error={error}
                onRestart={restart}
                onVerify={verify}
              />
            ) : (
              <form onSubmit={start} className="space-y-5">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
                  <ShieldCheck aria-hidden className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-950">
                    Бүртгэлтэй утасны дугаар
                  </h2>
                  <p className="mt-2 text-sm leading-6 text-slate-500">
                    Дэлгүүрийн бүртгэлд өгсөн эзний утасны дугаарыг оруулна уу.
                    Өөрийн дэлгүүрийг л шинэчлэх боломжтой.
                  </p>
                </div>
                <label className="block text-sm font-semibold text-slate-700">
                  Утасны дугаар
                  <input
                    name="phone"
                    type="tel"
                    autoComplete="tel-national"
                    inputMode="numeric"
                    pattern="[0-9]{8}"
                    minLength={8}
                    maxLength={8}
                    required
                    placeholder="8 оронтой дугаар"
                    className="mt-2 min-h-12 w-full rounded-xl border border-slate-200 px-4 text-base text-slate-950 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                </label>
                {error && (
                  <p
                    role="alert"
                    className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
                  >
                    {error}
                  </p>
                )}
                <button
                  disabled={pending}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {pending ? "Бэлдэж байна…" : "Үргэлжлүүлэх"}
                  <ArrowRight aria-hidden className="h-4 w-4" />
                </button>
              </form>
            )
          ) : selected ? (
            <>
              <button
                type="button"
                onClick={() => setSelectedId("")}
                className="mb-5 inline-flex min-h-10 items-center gap-2 rounded text-sm font-semibold text-slate-500 hover:text-blue-700"
              >
                <ArrowLeft aria-hidden className="h-4 w-4" />
                Миний дэлгүүрүүд
              </button>
              <StoreLocationForm
                key={selected.id}
                store={selected}
                onSaved={(location) =>
                  setStores(
                    (previous) =>
                      previous?.map((store) =>
                        store.id === selected.id
                          ? { ...store, location }
                          : store,
                      ) ?? null,
                  )
                }
              />
            </>
          ) : (
            <>
              <h2 className="text-xl font-bold text-slate-950">
                {stores.length
                  ? "Дэлгүүрээ сонгоно уу"
                  : "Энэ дугаарт бүртгэл олдсонгүй"}
              </h2>
              {!stores.length && (
                <p className="mt-3 text-sm leading-6 text-slate-500">
                  Бүртгэлдээ өөр дугаар өгсөн бол тэр дугаараар дахин шалгаарай.
                  Утасны дугаар дутуу, буруу бүртгэгдсэн бол бүртгэлийг админаар
                  засуулах шаардлагатай.
                </p>
              )}
              <ul className="mt-5 space-y-3">
                {stores.map((store) => (
                  <li key={store.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(store.id)}
                      className="flex min-h-20 w-full items-center gap-3 rounded-2xl border border-slate-200 p-4 text-left hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-700"
                    >
                      <Store
                        aria-hidden
                        className="h-5 w-5 shrink-0 text-blue-700"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-bold text-slate-900">
                          {store.name}
                        </span>
                        <span className="mt-1 block text-xs text-slate-500">
                          {store.number} ·{" "}
                          {store.location
                            ? "Байршил бүртгэгдсэн"
                            : "Байршлаа нэмэх"}
                        </span>
                      </span>
                      <ArrowRight
                        aria-hidden
                        className="h-4 w-4 shrink-0 text-slate-400"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        {stores !== null && (
          <button
            type="button"
            onClick={restart}
            className="mt-4 min-h-11 rounded-lg text-sm font-semibold text-slate-500 underline"
          >
            Өөр дугаараар баталгаажуулах
          </button>
        )}
      </div>
    </main>
  );
}
