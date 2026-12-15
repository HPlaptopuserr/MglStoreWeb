"use client";

import { useEffect, useRef, useState } from "react";
import {
  isMglClubPosMembership,
  MGL_CLUB_POS_TIERS,
  normalizeCafeRegularCustomerPhone,
  type MglClubPosMembership,
} from "@mgl/types";

interface Props {
  request: <T>(path: string, options?: { signal?: AbortSignal }) => Promise<T>;
  organizationId: string;
  membership?: MglClubPosMembership;
  disabled: boolean;
  onChange: (membership: MglClubPosMembership | null) => void;
}

export function ClubMembershipPanel({
  request,
  organizationId,
  membership,
  disabled,
  onChange,
}: Props) {
  const [enabled, setEnabled] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const requestVersion = useRef(0);
  const locked = useRef(disabled);
  locked.current = disabled;
  useEffect(() => {
    const controller = new AbortController();
    requestVersion.current += 1;
    setEnabled(false);
    setError("");
    setPhone("");
    setBusy(false);
    if (organizationId)
      void request<{ enabled: boolean }>(
        `/pos/club-membership?organizationId=${encodeURIComponent(organizationId)}`,
        { signal: controller.signal },
      )
        .then((data) => {
          if (!controller.signal.aborted) setEnabled(data.enabled);
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setError("MGL Club тохиргоог шалгаж чадсангүй.");
        });
    return () => {
      controller.abort();
      requestVersion.current += 1;
    };
  }, [organizationId, request, retry]);

  async function lookup() {
    const normalized = normalizeCafeRegularCustomerPhone(phone);
    if (!normalized) {
      setError("8 оронтой утас оруулна уу.");
      return;
    }
    const version = ++requestVersion.current;
    setBusy(true);
    setError("");
    try {
      const data = await request<{ membership: unknown }>(
        `/pos/club-membership?organizationId=${encodeURIComponent(organizationId)}&phone=${normalized}`,
      );
      if (requestVersion.current !== version || locked.current) return;
      if (!isMglClubPosMembership(data.membership)) {
        setError("Идэвхтэй MGL Club гишүүнчлэл олдсонгүй.");
        return;
      }
      onChange(data.membership);
    } catch (cause: unknown) {
      if (requestVersion.current === version)
        setError(
          cause instanceof Error
            ? cause.message
            : "Гишүүнчлэл шалгаж чадсангүй.",
        );
    } finally {
      if (requestVersion.current === version) setBusy(false);
    }
  }

  if (!enabled && !membership && !error) return null;
  return (
    <section
      aria-label="MGL Club хөнгөлөлт"
      className="min-w-0 shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
    >
      <div className="flex min-h-8 items-center justify-between gap-2">
        <span className="shrink-0 font-semibold text-slate-700">MGL Club</span>
        {membership ? (
          <>
            <span
              role="status"
              className="min-w-0 truncate rounded-md bg-amber-50 px-2 py-1 font-semibold text-amber-800"
            >
              {MGL_CLUB_POS_TIERS[membership.tier].label} ·{" "}
              {MGL_CLUB_POS_TIERS[membership.tier].percent}%
            </span>
            <button
              type="button"
              disabled={disabled || busy}
              onClick={() => {
                onChange(null);
                setExpanded(false);
                setPhone("");
              }}
              aria-label="Гишүүний хөнгөлөлт хасах"
              className="shrink-0 rounded-md px-2 py-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40"
            >
              Хасах
            </button>
          </>
        ) : enabled ? (
          <button
            type="button"
            disabled={disabled}
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="rounded-md px-2 py-1.5 font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40"
          >
            {expanded ? "Хаах" : "Гишүүн шалгах"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setRetry((value) => value + 1)}
            className="rounded-md px-2 py-1.5 text-blue-700"
          >
            Дахин шалгах
          </button>
        )}
      </div>
      {membership && (
        <p
          className="truncate text-[11px] text-slate-500"
          title={`${membership.name} · ${membership.phone}`}
        >
          {membership.name} · {membership.phone}
        </p>
      )}
      {!membership && enabled && expanded && (
        <div className="mt-2 flex gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Гишүүний утас</span>
            <input
              value={phone}
              onChange={(event) => {
                requestVersion.current += 1;
                setBusy(false);
                setPhone(event.target.value.replace(/\D/g, "").slice(0, 8));
                setError("");
              }}
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              placeholder="Гишүүний утас"
              disabled={disabled || busy}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!disabled && !busy) void lookup();
                }
              }}
              className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => void lookup()}
            className="h-8 shrink-0 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white disabled:opacity-40"
          >
            {busy ? "Шалгаж байна…" : "Шалгах"}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
