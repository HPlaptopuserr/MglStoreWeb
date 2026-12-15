"use client";

import dynamic from "next/dynamic";
import { LocateFixed, MapPin, Save } from "lucide-react";
import { useState, type FormEvent } from "react";
import { API } from "@/lib/api";
import {
  isRecord,
  type EditableStore,
  type StoreLocation,
} from "./location-types";

const Picker = dynamic(
  () =>
    import("./StoreLocationPicker").then(
      (module) => module.StoreLocationPicker,
    ),
  {
    ssr: false,
    loading: () => (
      <p
        role="status"
        className="grid h-[300px] place-items-center rounded-2xl bg-blue-50 text-sm text-blue-700 sm:h-[360px]"
      >
        Газрын зураг ачаалж байна…
      </p>
    ),
  },
);
const inputClass =
  "mt-2 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-4 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100";

export function StoreLocationForm({
  store,
  onSaved,
}: {
  store: EditableStore;
  onSaved: (location: StoreLocation) => void;
}) {
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(
    store.location,
  );
  const [address, setAddress] = useState(store.location?.address ?? "");
  const [consent, setConsent] = useState(
    store.location?.publishConsent ?? false,
  );
  const [pending, setPending] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function locate() {
    setError("");
    if (!navigator.geolocation) {
      setError(
        "Таны төхөөрөмж байршил тодорхойлох боломжгүй. Газрын зураг дээр цэг сонгоно уу.",
      );
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setPoint({ lat: coords.latitude, lng: coords.longitude });
        setSaved(false);
        setLocating(false);
      },
      () => {
        setError(
          "Байршил авах зөвшөөрөл олгогдоогүй эсвэл тодорхойлж чадсангүй. Газрын зураг дээр дэлгүүрээ сонгоно уу.",
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError("");
    setSaved(false);
    if (
      !point ||
      point.lat < 41.5 ||
      point.lat > 52.2 ||
      point.lng < 87.5 ||
      point.lng > 120
    ) {
      setError(
        "Монгол дахь дэлгүүрийнхээ байршлыг газрын зураг дээр сонгоно уу.",
      );
      return;
    }
    const location = {
      ...point,
      address: address.trim(),
      publishConsent: consent,
    };
    setPending(true);
    try {
      const response = await fetch(
        `${API}/forms/ii8jbLVL/location/${encodeURIComponent(store.id)}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${store.editToken}`,
          },
          body: JSON.stringify({ location }),
          signal: AbortSignal.timeout(20000),
        },
      );
      const data: unknown = await response.json();
      if (!response.ok)
        throw new Error(
          isRecord(data) && typeof data.message === "string"
            ? data.message
            : "Байршлыг хадгалж чадсангүй.",
        );
      setSaved(true);
      onSaved(location);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Холболтоо шалгаад дахин оролдоно уу.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-blue-700">
          {store.number || "Миний дэлгүүр"}
        </p>
        <h2 className="mt-2 text-2xl font-black text-slate-950">
          {store.name}
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          Газрын зураг дээр дэлгүүрийнхээ үүдийг сонгоно уу. Цэгийг чирж
          байрлалыг нарийвчлан тохируулж болно.
        </p>
      </div>
      <button
        type="button"
        onClick={locate}
        disabled={locating || pending}
        className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 text-sm font-bold text-blue-700 disabled:opacity-50"
      >
        <LocateFixed aria-hidden className="h-4 w-4" />
        {locating ? "Байршил тодорхойлж байна…" : "Одоогийн байршлаа авах"}
      </button>
      <p className="text-xs leading-5 text-slate-500">
        Одоогийн байршлыг зөвхөн дэлгүүр дээрээ байгаа үед ашиглаарай.
        Хадгалахаас өмнө цэгээ шалгана уу.
      </p>
      <Picker
        value={point}
        onChange={(value) => {
          setPoint(value);
          setSaved(false);
        }}
      />
      <details className="rounded-xl border border-slate-200 p-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-600">
          Координатаар нарийвчлан оруулах
        </summary>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {(["lat", "lng"] as const).map((key) => (
            <label key={key} className="text-sm font-semibold text-slate-700">
              {key === "lat" ? "Өргөрөг" : "Уртраг"}
              <input
                type="number"
                step="any"
                min={key === "lat" ? 41.5 : 87.5}
                max={key === "lat" ? 52.2 : 120}
                value={point?.[key] ?? ""}
                onChange={(event) => {
                  const number = event.target.valueAsNumber;
                  if (Number.isFinite(number))
                    setPoint((previous) => ({
                      lat: previous?.lat ?? 47.918,
                      lng: previous?.lng ?? 106.917,
                      [key]: number,
                    }));
                  setSaved(false);
                }}
                className={inputClass}
              />
            </label>
          ))}
        </div>
      </details>
      <label className="block text-sm font-bold text-slate-800">
        <MapPin aria-hidden className="mr-1 inline h-4 w-4 text-blue-700" />{" "}
        Дэлгүүрийн хаяг
        <input
          required
          maxLength={500}
          autoComplete="street-address"
          value={address}
          onChange={(event) => {
            setAddress(event.target.value);
            setSaved(false);
          }}
          placeholder="Аймаг / хот, сум / дүүрэг, хороо, байр…"
          className={inputClass}
        />
      </label>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-600">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => {
            setConsent(event.target.checked);
            setSaved(false);
          }}
          className="mt-1 h-4 w-4 shrink-0 accent-blue-700"
        />
        Дэлгүүрийн хаяг, байршлыг MGL Store-ийн нийтийн газрын зураг дээр
        харуулахыг зөвшөөрч байна.
      </label>
      {error && (
        <p
          role="alert"
          className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"
        >
          {error}
        </p>
      )}
      {saved && (
        <p
          role="status"
          className="rounded-xl bg-emerald-50 p-4 text-sm font-medium text-emerald-800"
        >
          {consent
            ? "Байршил хадгалагдлаа. Дэлгүүрийн газрын зурагт шинэчлэгдэнэ."
            : "Байршил хадгалагдлаа. Нийтийн газрын зурагт харагдахгүй."}
        </p>
      )}
      <button
        disabled={pending || locating}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50"
      >
        <Save aria-hidden className="h-4 w-4" />
        {pending ? "Хадгалж байна…" : "Байршлаа хадгалах"}
      </button>
    </form>
  );
}
