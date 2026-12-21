"use client";

import Link from "next/link";
import {
  isKitchenOnlyMember,
  isKitchenQueueStatus,
  partitionKitchenQueue,
  KITCHEN_TIME_ZONE,
  type KitchenQueuePeriod,
} from "@mgl/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChefHat,
  Coffee,
  Expand,
  Flame,
  GlassWater,
  Loader2,
  Radio,
  RefreshCw,
  Salad,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useOrg } from "@/components/org/OrgContext";
import {
  getRestaurantKitchenBranches,
  getRestaurantKitchenTickets,
  updateRestaurantKitchenTicketStatus,
  type RestaurantKitchenBranch,
  type RestaurantKitchenTicket,
} from "@/lib/restaurant-pos-api";
import { KitchenQueuePeriodTabs } from "./KitchenQueuePeriodTabs";
import {
  KitchenTicketCard,
  type KitchenStationFilter,
} from "./KitchenTicketCard";
import { KitchenTicketBoard } from "./KitchenTicketBoard";
import { formatRestaurantOrderNumber } from "@/lib/restaurant-order-number";

type StationFilter = KitchenStationFilter;

const BRANCH_STORAGE_KEY = "org_restaurant_kds_branch_id";
const SPEAKER_STORAGE_KEY = "org_restaurant_kds_speaker_enabled";
const REFRESH_INTERVAL_MS = 3_000;

const mongolianUnits = [
  "",
  "нэг",
  "хоёр",
  "гурав",
  "дөрөв",
  "тав",
  "зургаа",
  "долоо",
  "найм",
  "ес",
];
const mongolianExactTens = [
  "",
  "арав",
  "хорь",
  "гуч",
  "дөч",
  "тавь",
  "жар",
  "дал",
  "ная",
  "ер",
];
const mongolianJoiningTens = [
  "",
  "арван",
  "хорин",
  "гучин",
  "дөчин",
  "тавин",
  "жаран",
  "далан",
  "наян",
  "ерэн",
];
const mongolianHundreds = [
  "",
  "нэг",
  "хоёр",
  "гурван",
  "дөрвөн",
  "таван",
  "зургаан",
  "долоон",
  "найман",
  "есөн",
];

const getSpokenOrderNumber = (value: string) => {
  const number = Math.max(0, Math.min(999, Number.parseInt(value, 10) || 0));
  if (number === 0) return "тэг";

  const hundreds = Math.floor(number / 100);
  const remainder = number % 100;
  const tens = Math.floor(remainder / 10);
  const units = remainder % 10;
  const parts: string[] = [];

  if (hundreds > 0) {
    parts.push(
      `${mongolianHundreds[hundreds]} ${remainder > 0 ? "зуун" : "зуу"}`,
    );
  }
  if (tens > 0) {
    parts.push(
      units > 0 ? mongolianJoiningTens[tens] : mongolianExactTens[tens],
    );
  }
  if (units > 0) parts.push(mongolianUnits[units]);

  return parts.join(" ");
};

const stationOptions: Array<{
  value: StationFilter;
  label: string;
  icon: typeof ChefHat;
}> = [
  { value: "ALL", label: "Бүх хэсэг", icon: ChefHat },
  { value: "HOT_KITCHEN", label: "Халуун", icon: Flame },
  { value: "COLD_KITCHEN", label: "Хүйтэн", icon: Salad },
  { value: "BAR", label: "Бар", icon: GlassWater },
];

export function KitchenDisplayScreen() {
  const { user, features, logout } = useOrg();
  const kitchenOnly = isKitchenOnlyMember(user);
  const isCafe = features.selfServiceMode === "CAFE" && !features.restaurantPos;
  const [branches, setBranches] = useState<RestaurantKitchenBranch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [tickets, setTickets] = useState<RestaurantKitchenTicket[]>([]);
  const [queuePeriod, setQueuePeriod] = useState<KitchenQueuePeriod>("today");
  const [stationFilter, setStationFilter] = useState<StationFilter>("ALL");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [busyTicketId, setBusyTicketId] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const audioContextRef = useRef<AudioContext | null>(null);
  const ticketSnapshotRef = useRef<{
    branchId: string;
    ids: Set<string>;
  } | null>(null);

  const selectedBranch =
    branches.find((branch) => branch.id === selectedBranchId) ?? null;

  const getAudioContext = useCallback(async () => {
    if (typeof window === "undefined") return null;
    const AudioContextConstructor =
      window.AudioContext ||
      (
        window as typeof window & {
          webkitAudioContext?: typeof AudioContext;
        }
      ).webkitAudioContext;
    if (!AudioContextConstructor) return null;

    const context = audioContextRef.current || new AudioContextConstructor();
    audioContextRef.current = context;
    if (context.state === "suspended") {
      await context.resume().catch(() => undefined);
    }
    return context.state === "running" ? context : null;
  }, []);

  const playNewOrderChime = useCallback(
    async (force = false) => {
      if (!speakerEnabled && !force) return;
      const context = await getAudioContext();
      if (!context) return;

      const startAt = context.currentTime + 0.02;
      const notes = [
        { frequency: 880, offset: 0, duration: 0.16 },
        { frequency: 1174.66, offset: 0.2, duration: 0.24 },
      ];
      for (const note of notes) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const noteStart = startAt + note.offset;
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(note.frequency, noteStart);
        gain.gain.setValueAtTime(0.0001, noteStart);
        gain.gain.exponentialRampToValueAtTime(0.35, noteStart + 0.02);
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          noteStart + note.duration,
        );
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(noteStart);
        oscillator.stop(noteStart + note.duration + 0.02);
      }
    },
    [getAudioContext, speakerEnabled],
  );

  const loadSetup = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const nextBranches = await getRestaurantKitchenBranches();
      setBranches(nextBranches);
      const savedBranchId =
        typeof window !== "undefined"
          ? window.localStorage.getItem(BRANCH_STORAGE_KEY)
          : null;
      const nextBranchId =
        nextBranches.find((branch) => branch.id === savedBranchId)?.id ??
        nextBranches[0]?.id ??
        "";
      setSelectedBranchId(nextBranchId);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Гал тогооны тохиргоо ачаалахад алдаа гарлаа",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTickets = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!selectedBranchId) {
        setTickets([]);
        return;
      }
      if (!options?.silent) setRefreshing(true);
      try {
        const nextTickets = await getRestaurantKitchenTickets(selectedBranchId);
        const previousSnapshot = ticketSnapshotRef.current;
        const hasNewTicket =
          previousSnapshot?.branchId === selectedBranchId &&
          nextTickets.some((ticket) => !previousSnapshot.ids.has(ticket.id));
        ticketSnapshotRef.current = {
          branchId: selectedBranchId,
          ids: new Set(nextTickets.map((ticket) => ticket.id)),
        };
        setTickets(nextTickets);
        setError("");
        setNow(Date.now());
        if (hasNewTicket) void playNewOrderChime();
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Гал тогооны захиалга ачаалахад алдаа гарлаа",
        );
      } finally {
        if (!options?.silent) setRefreshing(false);
      }
    },
    [playNewOrderChime, selectedBranchId],
  );

  useEffect(() => {
    void loadSetup();
  }, [loadSetup]);

  useEffect(() => {
    try {
      setSpeakerEnabled(
        window.localStorage.getItem(SPEAKER_STORAGE_KEY) !== "false",
      );
    } catch {
      // Local storage may be unavailable in a restricted kiosk browser.
    }
  }, []);

  useEffect(() => {
    if (!speakerEnabled) return;
    const unlockAudio = () => {
      void getAudioContext();
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, [getAudioContext, speakerEnabled]);

  useEffect(
    () => () => {
      void audioContextRef.current?.close();
      audioContextRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!selectedBranchId) return;
    window.localStorage.setItem(BRANCH_STORAGE_KEY, selectedBranchId);
    void loadTickets();
    const refreshTimer = window.setInterval(() => {
      void loadTickets({ silent: true });
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(refreshTimer);
  }, [loadTickets, selectedBranchId]);

  useEffect(() => {
    const clockTimer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(clockTimer);
  }, []);

  const queues = useMemo(
    () => partitionKitchenQueue(tickets, now),
    [tickets, now],
  );
  const activeTickets = queues[queuePeriod];
  const visibleTickets = useMemo(
    () =>
      activeTickets.filter(
        (ticket) =>
          stationFilter === "ALL" ||
          ticket.items.some((item) => item.kitchenStation === stationFilter),
      ),
    [activeTickets, stationFilter],
  );
  const clockLabel = useMemo(
    () =>
      new Intl.DateTimeFormat("mn-MN", {
        timeZone: KITCHEN_TIME_ZONE,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(now),
    [now],
  );
  const dateLabel = useMemo(
    () =>
      new Intl.DateTimeFormat("mn-MN", {
        timeZone: KITCHEN_TIME_ZONE,
        month: "short",
        day: "numeric",
        weekday: "short",
      }).format(now),
    [now],
  );

  const getStationTicketCount = (station: StationFilter) =>
    station === "ALL"
      ? activeTickets.length
      : activeTickets.filter((ticket) =>
          ticket.items.some((item) => item.kitchenStation === station),
        ).length;

  const requestFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      setError("Бүтэн дэлгэцийн горим нээж чадсангүй.");
    }
  };

  const speakMessage = useCallback((message: string, repetitions = 1) => {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof window.SpeechSynthesisUtterance === "undefined"
    ) {
      setError("Энэ browser speaker дуудлага дэмжихгүй байна.");
      return false;
    }

    const voice = window.speechSynthesis
      .getVoices()
      .find((item) => item.lang.toLowerCase().startsWith("mn"));
    for (let index = 0; index < repetitions; index += 1) {
      const utterance = new window.SpeechSynthesisUtterance(message);
      utterance.lang = "mn-MN";
      utterance.rate = 0.82;
      utterance.pitch = 1;
      utterance.volume = 1;
      if (voice) utterance.voice = voice;
      utterance.onerror = (event) => {
        if (event.error === "canceled" || event.error === "interrupted") {
          return;
        }
        setError(
          "Speaker дуудлага ажилласангүй. Төхөөрөмжийн дуу болон Text-to-Speech тохиргоог шалгана уу.",
        );
      };
      window.speechSynthesis.speak(utterance);
    }
    return true;
  }, []);

  const announceReadyOrder = useCallback(
    (ticket: RestaurantKitchenTicket) => {
      if (!speakerEnabled || ticket.restaurantTicket.table || ticket.restaurantTicket.orderMode === "DELIVERY") return;
      const orderNumber = formatRestaurantOrderNumber(
        ticket.restaurantTicket.ticketNo,
        ticket.restaurantTicket.id,
      );
      speakMessage(
        `Захиалга ${getSpokenOrderNumber(orderNumber)}, ${isCafe ? "захиалгаа" : "хоолоо"} аваарай.`,
        2,
      );
    },
    [isCafe, speakerEnabled, speakMessage],
  );

  const toggleSpeaker = () => {
    const nextEnabled = !speakerEnabled;
    setSpeakerEnabled(nextEnabled);
    try {
      window.localStorage.setItem(SPEAKER_STORAGE_KEY, String(nextEnabled));
    } catch {
      // The current session can still use the selected setting.
    }
    if (nextEnabled) {
      void playNewOrderChime(true);
      speakMessage("Дуудлага идэвхжлээ.");
    } else {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      void audioContextRef.current?.suspend();
    }
  };

  const handleStatusChange = async (ticket: RestaurantKitchenTicket) => {
    if (!isKitchenQueueStatus(ticket.status)) return;
    const nextStatus = ticket.status === "NEW" ? "PREPARING" : "READY";
    if (!selectedBranchId) return;
    setBusyTicketId(ticket.id);
    setError("");
    try {
      const updated = await updateRestaurantKitchenTicketStatus({
        branchId: selectedBranchId,
        kitchenTicketId: ticket.id,
        status: nextStatus,
      });
      setTickets((current) =>
        nextStatus === "READY"
          ? current.filter((item) => item.id !== ticket.id)
          : current.map((item) => (item.id === ticket.id ? updated : item)),
      );
      if (updated.orderCompleted) announceReadyOrder(updated);
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : "Ticket-ийн төлөв шинэчлэхэд алдаа гарлаа",
      );
      await loadTickets({ silent: true });
    } finally {
      setBusyTicketId("");
    }
  };

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#11151b] px-6 text-slate-200">
        <div className="text-center">
          <div className="mx-auto flex size-20 items-center justify-center rounded-3xl border border-white/10 bg-white/[0.06] text-slate-100">
            {isCafe ? (
              <Coffee className="size-10" />
            ) : (
              <ChefHat className="size-10" />
            )}
          </div>
          <div className="mt-6 flex items-center justify-center gap-2 text-sm font-black">
            <Loader2 className="size-4 animate-spin text-slate-300" />
            {isCafe ? "Бариста дэлгэц" : "Гал тогооны дэлгэц"} ачаалж байна
          </div>
          <p className="mt-2 text-xs font-semibold text-slate-600">
            Захиалгын мэдээллийг бэлтгэж байна...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen min-h-0 flex-col bg-[#11151b] text-slate-100">
      <header className="relative z-20 shrink-0 border-b border-white/[0.08] bg-[#171b22] px-4 py-3 lg:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {kitchenOnly ? (
              <button
                type="button"
                onClick={logout}
                className="rounded-xl border border-white/10 px-3 py-2 text-sm font-bold text-slate-300 hover:bg-white/10"
              >
                Гарах
              </button>
            ) : (
              <Link
                href="/dashboard"
                className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
                aria-label="Dashboard руу буцах"
              >
                <ArrowLeft className="size-5" />
              </Link>
            )}
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.07] text-slate-100">
              {isCafe ? (
                <Coffee className="size-6" strokeWidth={2.2} />
              ) : (
                <ChefHat className="size-6" strokeWidth={2.2} />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-bold tracking-tight sm:text-lg">
                  {isCafe ? "Бариста дэлгэц" : "Гал тогооны дэлгэц"}
                </h1>
                <span className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 sm:inline-flex">
                  <Radio className="size-3" />
                  Live
                </span>
              </div>
              <p className="truncate text-xs font-semibold text-slate-500">
                {user.organizationName || (isCafe ? "Кофе шоп" : "Ресторан")} ·{" "}
                {selectedBranch?.name || "Салбар сонгоно уу"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {kitchenOnly && <nav aria-label="Гал тогооны ажлын хэсгүүд" className="flex flex-wrap gap-2">
              <Link href="/dashboard/supply" className="rounded-xl border border-white/10 px-3 py-2 text-sm font-bold text-slate-300 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300">Нэгдсэн бараа</Link>
              <Link href="/dashboard/preorder" className="rounded-xl border border-white/10 px-3 py-2 text-sm font-bold text-slate-300 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300">Захиалгын бараа</Link>
            </nav>}
            <div className="hidden min-w-24 text-right md:block">
              <p className="text-xl font-black tabular-nums leading-none text-white">
                {clockLabel}
              </p>
              <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                {dateLabel}
              </p>
            </div>
            {branches.length > 1 ? (
              <select
                value={selectedBranchId}
                onChange={(event) => {
                  setSelectedBranchId(event.target.value);
                  setQueuePeriod("today");
                }}
                className="h-11 max-w-48 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm font-bold text-white outline-none transition focus:border-white/30"
                aria-label="Салбар сонгох"
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              onClick={toggleSpeaker}
              className={`flex h-11 items-center gap-2 rounded-xl border px-3.5 text-sm font-black transition ${
                speakerEnabled
                  ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-200 hover:bg-emerald-300/15"
                  : "border-white/10 bg-white/[0.04] text-slate-500 hover:bg-white/[0.08] hover:text-white"
              }`}
              aria-pressed={speakerEnabled}
              aria-label={
                speakerEnabled
                  ? "Speaker дуудлагыг унтраах"
                  : "Speaker дуудлагыг асаах"
              }
              title={
                speakerEnabled
                  ? "Speaker дуудлага асаалттай"
                  : "Speaker дуудлага унтраалттай"
              }
            >
              {speakerEnabled ? (
                <Volume2 className="size-4" />
              ) : (
                <VolumeX className="size-4" />
              )}
              <span className="hidden lg:inline">Дуудлага</span>
            </button>
            <button
              type="button"
              onClick={() => void requestFullscreen()}
              className="flex size-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
              aria-label="Бүтэн дэлгэц"
            >
              <Expand className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => void loadTickets()}
              disabled={!selectedBranchId || refreshing}
              className="flex h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 text-sm font-black text-slate-300 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`size-4 ${refreshing ? "animate-spin" : ""}`}
              />
              <span className="hidden sm:inline">Шинэчлэх</span>
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
          <div className="flex max-w-full gap-2 overflow-x-auto pb-0.5">
            {stationOptions.map((station) => {
              const Icon = station.icon;
              const active = stationFilter === station.value;
              return (
                <button
                  key={station.value}
                  type="button"
                  onClick={() => setStationFilter(station.value)}
                  className={`flex h-10 shrink-0 items-center gap-2 rounded-xl border px-3 text-xs font-black transition ${
                    active
                      ? "border-slate-100 bg-slate-100 text-slate-950"
                      : "border-white/[0.08] bg-white/[0.04] text-slate-400 hover:bg-white/[0.08] hover:text-white"
                  }`}
                >
                  <Icon className="size-4" />
                  {station.label}
                  <span
                    className={`rounded-md px-1.5 py-0.5 tabular-nums ${
                      active ? "bg-black/10" : "bg-white/[0.07] text-slate-300"
                    }`}
                  >
                    {getStationTicketCount(station.value)}
                  </span>
                </button>
              );
            })}
          </div>

          <KitchenQueuePeriodTabs
            value={queuePeriod}
            todayCount={queues.today.length}
            previousCount={queues.previous.length}
            onChange={setQueuePeriod}
          />
        </div>

        {error ? (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-2 text-sm font-bold text-rose-200">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError("")}
              className="shrink-0 text-xs font-black uppercase tracking-wide text-rose-100/70 hover:text-white"
            >
              Хаах
            </button>
          </div>
        ) : null}
      </header>

      <main className="min-h-0 flex-1 overflow-auto p-4 lg:p-5">
        {queuePeriod === "previous" && activeTickets.length > 0 ? (
          <p className="mb-3 rounded-xl border border-amber-300/20 bg-amber-300/10 px-4 py-3 text-sm text-amber-200">
            Эдгээр захиалга өмнөх өдрөөс дуусаагүй төлөвтэй үлдсэн байна. Бодит
            гүйцэтгэлийг шалгаж төлөвийг шинэчилнэ үү.
          </p>
        ) : null}
        {!selectedBranchId ? (
          <EmptyState
            title="Салбар олдсонгүй"
            description="Байгууллагын салбарыг тохируулсны дараа гал тогооны дэлгэц ашиглана."
          />
        ) : visibleTickets.length === 0 ? (
          <EmptyState
            title={
              queuePeriod === "today"
                ? "Өнөөдрийн захиалга алга"
                : "Өмнөх өдрийн дуусаагүй захиалга алга"
            }
            description={
              stationFilter !== "ALL"
                ? "Сонгосон хэсэгт захиалга алга. Бусад хэсгийг шалгахын тулд Бүх хэсэг сонгоно уу."
                : queuePeriod === "today"
                  ? "Шинэ захиалга орж ирмэгц энэ дэлгэц дээр автоматаар харагдана."
                  : "Өмнөх өдрийн дуусаагүй захиалга энд тусдаа харагдана."
            }
          />
        ) : (
          <KitchenTicketBoard>
            {[...visibleTickets]
              .sort(
                (first, second) =>
                  new Date(first.sentAt).getTime() -
                  new Date(second.sentAt).getTime(),
              )
              .map((ticket) => (
                <KitchenTicketCard
                  key={ticket.id}
                  ticket={ticket}
                  now={now}
                  stationFilter={stationFilter}
                  busy={busyTicketId === ticket.id}
                  onAdvance={() => void handleStatusChange(ticket)}
                />
              ))}
          </KitchenTicketBoard>
        )}
      </main>
    </div>
  );
}

function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex h-full min-h-72 items-center justify-center">
      <div className="max-w-md text-center">
        <ChefHat className="mx-auto size-12 text-slate-600" />
        <h2 className="mt-4 text-xl font-black">{title}</h2>
        <p className="mt-2 text-sm leading-6 text-slate-400">{description}</p>
      </div>
    </div>
  );
}
