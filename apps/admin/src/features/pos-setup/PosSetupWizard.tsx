"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { LocalQrTest } from "./LocalQrTest";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  Settings2,
  Store,
  Plus,
  CheckCircle2,
  Copy,
  Loader2,
  Monitor,
  RefreshCw,
} from "lucide-react";
import type { PosSetupMode, PosSetupServices, PosSetupStep } from "@mgl/types";
import {
  displayStatus,
  getCashierUrl,
  displayTime,
  setupBase,
  setupRequest,
  SetupApiError,
  stepLabels,
  stepOrder,
  type SetupContext,
  type SetupView,
  type StepInput,
} from "./api";
import {
  Field,
  SaveButton,
  fieldClass,
  primaryClass,
  secondaryClass,
} from "./SetupFields";
import {
  ServicesStep,
  IntegrationsStep,
  PreparationStep,
  VerificationStep,
} from "./SetupServiceSteps";

const stepDescriptions: Record<PosSetupStep, string> = {
  BUSINESS:
    "Байгууллагын үйл ажиллагааны төрлийг сонгоно. Дараагийн тохиргоо энэ сонголтод тохирно.",
  REGISTER: "Салбар болон кассаа сонгох эсвэл шинэ касс үүсгэнэ.",
  SERVICES: "Касс дээр ашиглах үйлчилгээ, төлбөрийн сувгуудаа сонгоно.",
  DEVICE:
    "Кассын төхөөрөмжийг нэг удаагийн кодоор холбоод төлөвийг нь шалгана.",
  INTEGRATIONS: "Татвар болон төлбөрийн холболтын мэдээллийг баталгаажуулна.",
  SALES_PREPARATION: "Бараа, цэс, ажилтны бэлтгэлийг шалгана.",
  VERIFICATION:
    "Принтер болон шаардлагатай шалгалтуудаа баталгаажуулж тохиргоог дуусгана.",
};

export function PosSetupWizard({ organizationId }: { organizationId: string }) {
  const base = setupBase(organizationId);
  const [context, setContext] = useState<SetupContext | null>(null);
  const [view, setView] = useState<SetupView | null>(null);
  const [step, setStep] = useState<PosSetupStep>("BUSINESS");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mode, setMode] = useState<PosSetupMode>("RETAIL");
  const [selectedRegister, setSelectedRegister] = useState("");
  const [branchId, setBranchId] = useState("");
  const [branchName, setBranchName] = useState("");
  const [registerName, setRegisterName] = useState("");
  const [services, setServices] = useState<PosSetupServices>({
    ebarimt: true,
    cardProvider: null,
    qr: false,
    printer: true,
    kitchen: false,
  });
  const [integration, setIntegration] = useState({
    posApiUrl: "http://localhost:7080",
    merchantTin: "",
    merchantName: "",
    posNo: "",
  });
  const [takeawayOnly, setTakeawayOnly] = useState(false);
  const [printed, setPrinted] = useState(false);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const pendingOperations = useRef(new Map<string, string>());
  const sessionId = view?.session.id;
  const cashierUrl = getCashierUrl();
  useEffect(() => {
    setCode(null);
    setCopied(false);
  }, [sessionId]);

  const loadContext = useCallback(async () => {
    const data = await setupRequest<SetupContext>(`${base}/context`);
    setContext(data);
    return data;
  }, [base]);
  const loadSession = useCallback(
    async (id: string) => {
      const data = await setupRequest<SetupView>(
        `${base}/sessions/${encodeURIComponent(id)}`,
      );
      setView(data);
      return data;
    },
    [base],
  );
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void setupRequest<SetupContext>(`${base}/context`)
      .then(async (data) => {
        if (!active) return;
        setContext(data);
        const requested = new URLSearchParams(window.location.search).get(
          "session",
        );
        const existing =
          data.sessions.find((item) => item.id === requested) ??
          data.sessions.find((item) => item.status !== "CANCELLED");
        if (!existing) return;
        const result = await setupRequest<SetupView>(
          `${base}/sessions/${encodeURIComponent(existing.id)}`,
        );
        if (active) {
          setView(result);
          setStep(result.session.currentStep);
        }
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            cause instanceof Error ? cause.message : "Мэдээлэл татаж чадсангүй",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [base]);
  useEffect(() => {
    if (!sessionId) return;
    const timer = window.setInterval(() => {
      void loadSession(sessionId).catch(() => {
        setNotice(
          "Шинэ төлөв авах боломжгүй байна. Холболтоо шалгаад шинэчилнэ үү.",
        );
      });
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [sessionId, loadSession]);
  const initializedInputs = useRef<string | null>(null);
  // Initialize when the asynchronous view arrives; polling must preserve edits.
  useEffect(() => {
    if (!view || view.session.id !== sessionId) return;
    const key = `${sessionId}:${step}`;
    if (initializedInputs.current === key) return;
    initializedInputs.current = key;
    setMode(view.session.mode);
    setServices(view.suggestedServices ?? view.session.services);
    setBranchId(view.session.branchId ?? "");
    setSelectedRegister(view.session.registerId ?? "");
    const register = context?.registers.find(
      (item) => item.id === view.session.registerId,
    );
    setRegisterName(register?.name ?? "");
    setIntegration({
      posApiUrl: register?.posApiUrl ?? "http://localhost:7080",
      merchantTin: register?.ebarimtMerchantTin ?? "",
      merchantName: register?.ebarimtMerchantName ?? "",
      posNo: register?.ebarimtPosNo ?? "",
    });
    setTakeawayOnly(view.preparation?.takeawayOnly ?? false);
    setPrinted(false);
  }, [view, sessionId, step, context?.registers]);

  function operationId(fingerprint: string) {
    const existing = pendingOperations.current.get(fingerprint);
    if (existing) return existing;
    const id = crypto.randomUUID();
    pendingOperations.current.set(fingerprint, id);
    return id;
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (cause: unknown) {
      const message =
        cause instanceof Error ? cause.message : "Үйлдэл амжилтгүй боллоо";
      if (cause instanceof SetupApiError && cause.status === 409 && sessionId) {
        await loadSession(sessionId).catch(() => undefined);
        setError(
          `${message}. Хамгийн сүүлийн төлөв шинэчлэгдлээ. Оруулсан мэдээллээ шалгаад дахин хадгална уу.`,
        );
      } else setError(message);
    } finally {
      setBusy(false);
    }
  }
  async function startSession() {
    await perform(async () => {
      const body = {
        mode,
        ...(selectedRegister ? { registerId: selectedRegister } : {}),
      };
      const fingerprint = JSON.stringify(["create", body]);
      const result = await setupRequest<{ session: SetupView["session"] }>(
        `${base}/sessions`,
        { ...body, operationId: operationId(fingerprint) },
      );
      pendingOperations.current.delete(fingerprint);
      await loadSession(result.session.id);
      setStep(result.session.currentStep);
      window.history.replaceState(
        null,
        "",
        `?session=${encodeURIComponent(result.session.id)}`,
      );
      await loadContext();
    });
  }
  async function saveStep(input: StepInput) {
    if (!view) return;
    await perform(async () => {
      const fingerprint = JSON.stringify([view.session.id, step, input]);
      type MutationResult = {
        session: SetupView["session"];
        branchId?: string;
      };
      let result: MutationResult;
      if (step === "BUSINESS") {
        result = await setupRequest<MutationResult>(
          `${base}/sessions/${view.session.id}/steps/BUSINESS`,
          {
            expectedRevision: view.session.revision,
            operationId: operationId(fingerprint),
            input,
          },
          "PATCH",
        );
      } else if (step === "REGISTER") {
        let revision = view.session.revision;
        let savedBranch = view.session.branchId;
        if (!selectedRegister) {
          if (!savedBranch) {
            const branchFingerprint = JSON.stringify([
              view.session.id,
              "branch",
              branchId,
              branchName,
            ]);
            const branch = await setupRequest<MutationResult>(
              `${base}/sessions/${view.session.id}/branch`,
              {
                expectedRevision: revision,
                operationId: operationId(branchFingerprint),
                ...(branchId ? { branchId } : { name: branchName.trim() }),
              },
            );
            pendingOperations.current.delete(branchFingerprint);
            revision = branch.session.revision;
            savedBranch = branch.branchId ?? branch.session.branchId;
            setBranchId(savedBranch ?? "");
            setView((current) =>
              current ? { ...current, session: branch.session } : current,
            );
          }
        }
        result = await setupRequest<MutationResult>(
          `${base}/sessions/${view.session.id}/register`,
          {
            expectedRevision: revision,
            operationId: operationId(fingerprint),
            ...(selectedRegister
              ? { registerId: selectedRegister }
              : { branchId: savedBranch, name: registerName.trim() }),
          },
        );
      } else {
        result = await setupRequest<MutationResult>(
          `${base}/sessions/${view.session.id}`,
          {
            expectedRevision: view.session.revision,
            operationId: operationId(fingerprint),
            step,
            input,
          },
          "PATCH",
        );
      }
      pendingOperations.current.delete(fingerprint);
      await loadContext();
      await loadSession(result.session.id);
      setNotice(
        "Хадгаллаа. Шалгалтын төлөв серверийн мэдээллээр шинэчлэгдэнэ.",
      );
      const index = stepOrder.indexOf(step);
      if (step !== "SERVICES" && index < stepOrder.length - 1)
        setStep(stepOrder[index + 1]);
    });
  }
  async function confirmPayment() {
    if (!view?.paymentPreview || view.paymentPreview.changes.length === 0)
      return;
    await perform(async () => {
      const fingerprint = JSON.stringify([
        view.session.id,
        "payment-confirm",
        view.paymentPreview?.diffHash,
        view.session.revision,
      ]);
      await setupRequest(
        `${base}/sessions/${view.session.id}/payment-config/confirm`,
        {
          expectedRevision: view.session.revision,
          operationId: operationId(fingerprint),
          diffHash: view.paymentPreview?.diffHash,
        },
      );
      pendingOperations.current.delete(fingerprint);
      await loadContext();
      await loadSession(view.session.id);
      setNotice("Төлбөрийн тохиргооны өөрчлөлтийг баталгаажууллаа.");
      setStep("DEVICE");
    });
  }
  async function issueEnrollment() {
    if (!view) return;
    await perform(async () => {
      const fingerprint = JSON.stringify([
        view.session.id,
        "enrollment",
        view.session.revision,
      ]);
      const result = await setupRequest<{
        code: string | null;
        expiresAt: string | null;
        codeAvailable?: boolean;
        message?: string;
      }>(`${base}/sessions/${view.session.id}/enrollment-code`, {
        expectedRevision: view.session.revision,
        operationId: operationId(fingerprint),
      });
      pendingOperations.current.delete(fingerprint);
      if (
        typeof result.code === "string" &&
        typeof result.expiresAt === "string"
      )
        setCode({ code: result.code, expiresAt: result.expiresAt });
      else {
        setCode(null);
        setNotice(
          result.message ??
            "Өмнөх кодыг дахин харуулах боломжгүй. Хэрэгтэй бол шинэ код гаргана уу.",
        );
      }
      setCopied(false);
      await loadSession(view.session.id);
    });
  }
  async function finish() {
    if (!view) return;
    await perform(async () => {
      const fingerprint = JSON.stringify([
        view.session.id,
        "finalize",
        view.session.revision,
      ]);
      await setupRequest(`${base}/sessions/${view.session.id}/finalize`, {
        expectedRevision: view.session.revision,
        operationId: operationId(fingerprint),
      });
      pendingOperations.current.delete(fingerprint);
      await loadSession(view.session.id);
      setNotice("Кассын тохиргоо дууслаа.");
    });
  }
  async function reopen() {
    if (!view) return;
    await perform(async () => {
      await setupRequest(
        `${base}/sessions/${view.session.id}/steps/BUSINESS`,
        {
          expectedRevision: view.session.revision,
          operationId: crypto.randomUUID(),
          input: { mode: view.session.mode },
        },
        "PATCH",
      );
      await loadSession(view.session.id);
      setStep("SERVICES");
    });
  }
  async function cancel() {
    if (
      !view ||
      !window.confirm(
        "Тохиргооны явцыг цуцлах уу? Салбар, касс болон борлуулалтын мэдээлэл хадгалагдана.",
      )
    )
      return;
    await perform(async () => {
      await setupRequest(`${base}/sessions/${view.session.id}/cancel`, {
        expectedRevision: view.session.revision,
        operationId: crypto.randomUUID(),
      });
      setView(null);
      setCode(null);
      window.history.replaceState(null, "", window.location.pathname);
      await loadContext();
    });
  }

  if (loading)
    return (
      <div className="flex items-center gap-2 p-8" role="status">
        <Loader2 className="animate-spin" size={20} />
        Кассын мэдээлэл ачаалж байна…
      </div>
    );
  const readOnly =
    busy ||
    view?.session.status === "CANCELLED" ||
    view?.session.status === "READY";
  const integrationRequired =
    view?.session.services.ebarimt ||
    view?.session.services.cardProvider ||
    view?.session.services.qr;
  const completedSteps = view
    ? stepOrder.filter((item) => view.session.steps[item] === "COMPLETED")
        .length
    : 0;
  const currentRegister = context?.registers.find(
    (item) => item.id === view?.session.registerId,
  );
  const currentBranch = context?.branches.find(
    (item) => item.id === view?.session.branchId,
  );
  const isLocalRegister =
    view?.session.registerId?.startsWith("local-") ?? false;
  return (
    <main className="mx-auto max-w-[1240px] space-y-5 p-4 sm:p-6">
      <header className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <Link
            className="inline-flex items-center gap-1.5 rounded text-xs font-medium text-slate-500 hover:text-indigo-600 focus-visible:outline-2 focus-visible:outline-indigo-600"
            href={`/partners/${encodeURIComponent(organizationId)}`}
          >
            <ArrowLeft size={14} />{" "}
            {context?.organization.name ?? "Түншийн profile"}
          </Link>
          <Link
            className="inline-flex items-center gap-1.5 rounded text-xs font-medium text-indigo-600 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600"
            href={`/partners/${encodeURIComponent(organizationId)}?section=payments`}
          >
            <Monitor size={14} /> Кассын хяналт <ArrowUpRight size={13} />
          </Link>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Store size={22} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  Касс холбох
                </h1>
                {isLocalRegister && (
                  <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                    Туршилтын орчин
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {currentRegister?.name ?? "Шинэ кассын тохиргоо"}
                {currentBranch ? ` · ${currentBranch.name}` : ""}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {view && (
              <button
                className={secondaryClass}
                disabled={busy}
                onClick={() => {
                  setView(null);
                  setSelectedRegister("");
                  setBranchId("");
                  setBranchName("");
                  setRegisterName("");
                  setError("");
                  setNotice("");
                  window.history.replaceState(
                    null,
                    "",
                    window.location.pathname,
                  );
                }}
              >
                <Plus size={15} /> Шинэ касс
              </button>
            )}
            {cashierUrl && (
              <a
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-500 hover:bg-slate-50"
                href={cashierUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Касс нээх <ArrowUpRight size={14} />
              </a>
            )}
          </div>
        </div>
        {view && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3 text-xs sm:px-6">
            <span className="font-medium text-slate-700">
              {displayStatus(view.session.status)}
            </span>
            <div className="flex items-center gap-2">
              <progress
                aria-label="Тохиргооны гүйцэтгэл"
                value={completedSteps}
                max={stepOrder.length}
                className="h-1.5 w-24 overflow-hidden rounded-full accent-indigo-600"
              />
              <span className="tabular-nums text-slate-500">
                {completedSteps} / {stepOrder.length} алхам дууссан
              </span>
            </div>
            <span className="text-slate-400 sm:ml-auto">
              Хадгалсан: {displayTime(view.session.updatedAt)}
            </span>
          </div>
        )}
      </header>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
          <button
            className="ml-3 underline"
            onClick={() =>
              void perform(async () => {
                await loadContext();
                if (sessionId) await loadSession(sessionId);
              })
            }
            disabled={busy}
          >
            Дахин ачаалах
          </button>
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl bg-indigo-50 p-3 text-sm text-indigo-800"
        >
          {notice}
        </p>
      )}
      {!view ? (
        <section className="max-w-2xl space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold">Шинэ тохиргоо эхлүүлэх</h2>
          <p className="text-sm text-slate-500">
            Салбар, касс, төхөөрөмж болон үйлчилгээний тохиргоог энэ урсгалаар
            хадгалж, үргэлжлүүлнэ.
          </p>
          <Field label="Үйл ажиллагаа">
            <select
              className={fieldClass}
              value={mode}
              onChange={(event) => setMode(event.target.value as PosSetupMode)}
            >
              <option value="RETAIL">Дэлгүүр</option>
              <option value="RESTAURANT">Ресторан</option>
            </select>
          </Field>
          <Field label="Касс">
            <select
              className={fieldClass}
              value={selectedRegister}
              onChange={(event) => {
                setSelectedRegister(event.target.value);
                const register = context?.registers.find(
                  (item) => item.id === event.target.value,
                );
                if (register) setMode(register.mode);
              }}
            >
              <option value="">Шинэ касс үүсгэх</option>
              {context?.registers.map((register) => (
                <option key={register.id} value={register.id}>
                  {register.name} ·{" "}
                  {register.activationStatus === "APPROVED"
                    ? "Баталгаажсан"
                    : "Зөвшөөрөл хүлээж байна"}
                </option>
              ))}
            </select>
          </Field>
          <button
            className={primaryClass}
            disabled={busy || !context}
            onClick={() => void startSession()}
          >
            {busy && <Loader2 size={16} className="animate-spin" />}Тохиргоо
            эхлүүлэх
          </button>
          {context?.sessions.some((item) => item.status !== "CANCELLED") && (
            <div className="space-y-2 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold">Өмнөх тохиргоонууд</h3>
              {context.sessions
                .filter((item) => item.status !== "CANCELLED")
                .map((item) => (
                  <button
                    key={item.id}
                    className="block text-left text-sm text-indigo-600 underline"
                    onClick={() =>
                      void perform(async () => {
                        await loadSession(item.id);
                        setStep(item.currentStep);
                      })
                    }
                  >
                    {context.registers.find(
                      (register) => register.id === item.registerId,
                    )?.name ?? "Шинэ касс"}{" "}
                    · {displayStatus(item.status)} · Үргэлжлүүлэх
                  </button>
                ))}
            </div>
          )}
        </section>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[248px_minmax(0,1fr)]">
          <nav
            aria-label="Касс тохируулах алхмууд"
            className="rounded-2xl border border-slate-200 bg-white p-3 lg:sticky lg:top-5"
          >
            <div className="px-3 pb-3 pt-2">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                Тохиргооны алхмууд
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Алхмаа сонгоод үргэлжлүүлнэ.
              </p>
            </div>
            <ol className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1">
              {stepOrder.map((item, index) => (
                <li key={item}>
                  <button
                    disabled={busy}
                    aria-current={step === item ? "step" : undefined}
                    onClick={() => {
                      setStep(item);
                      setNotice("");
                    }}
                    className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-50 ${step === item ? "border-indigo-100 bg-indigo-50 text-indigo-700" : "border-transparent text-slate-600 hover:bg-slate-50"}`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${step === item ? "bg-indigo-600 text-white" : view.session.steps[item] === "COMPLETED" ? "bg-emerald-50 text-emerald-600" : "bg-slate-100 text-slate-500"}`}
                    >
                      {view.session.steps[item] === "COMPLETED" ? (
                        <CheckCircle2 size={16} />
                      ) : (
                        index + 1
                      )}
                    </span>
                    <span>
                      {stepLabels[item]}
                      <span className="mt-1 block text-[11px] leading-4 text-slate-400">
                        {view.session.steps[item] === "COMPLETED"
                          ? "Дууссан"
                          : ["FAILED", "NEEDS_RECHECK"].includes(
                                view.session.steps[item],
                              )
                            ? "Шалгах шаардлагатай"
                            : view.session.steps[item] === "SKIPPED"
                              ? "Алгассан"
                              : view.session.steps[item] === "IN_PROGRESS"
                                ? "Хийгдэж байна"
                                : "Хүлээгдэж байна"}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="text-xs font-medium text-slate-500">
                Алхам {stepOrder.indexOf(step) + 1} / {stepOrder.length}
              </span>
              <div className="flex items-center gap-3">
                {view.session.status === "READY" && (
                  <button
                    disabled={busy}
                    className="text-xs font-medium text-indigo-600 hover:underline"
                    onClick={() => void reopen()}
                  >
                    Тохиргоог дахин нээх
                  </button>
                )}
                <button
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded px-1 py-1 text-xs text-slate-500 hover:text-indigo-600 focus-visible:outline-2 focus-visible:outline-indigo-600"
                  onClick={() =>
                    void perform(async () => {
                      await loadContext();
                      await loadSession(view.session.id);
                    })
                  }
                >
                  <RefreshCw size={13} className={busy ? "animate-spin" : ""} />{" "}
                  Шинэчлэх
                </button>
              </div>
            </div>
            <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <div className="border-b border-slate-100 pb-5">
                <h2 className="text-lg font-semibold text-slate-900">
                  {stepLabels[step]}
                </h2>
                <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-500">
                  {stepDescriptions[step]}
                </p>
              </div>
              {step === "BUSINESS" && (
                <form
                  className="max-w-xl space-y-5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveStep({ mode });
                  }}
                >
                  <Field label="Үйл ажиллагааны төрөл">
                    <select
                      disabled={readOnly}
                      className={fieldClass}
                      value={mode}
                      onChange={(event) =>
                        setMode(event.target.value as PosSetupMode)
                      }
                    >
                      <option value="RETAIL">Дэлгүүр</option>
                      <option value="RESTAURANT">Ресторан</option>
                    </select>
                  </Field>
                  <p className="text-sm text-slate-500">
                    Төрлөөс хамаарч бараа эсвэл цэс, ширээний бэлтгэлийг
                    шалгана.
                  </p>
                  <SaveButton busy={busy} disabled={readOnly} />
                </form>
              )}
              {step === "REGISTER" && (
                <form
                  className="max-w-xl space-y-5"
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault();
                    void saveStep(
                      selectedRegister
                        ? { registerId: selectedRegister }
                        : {
                            ...(branchId
                              ? { branchId }
                              : { branchName: branchName.trim() }),
                            registerName: registerName.trim(),
                          },
                    );
                  }}
                >
                  <Field label="Касс сонгох">
                    <select
                      disabled={readOnly}
                      className={fieldClass}
                      value={selectedRegister}
                      onChange={(event) =>
                        setSelectedRegister(event.target.value)
                      }
                    >
                      <option value="">Шинэ касс</option>
                      {context?.registers
                        .filter((item) => item.mode === view.session.mode)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </select>
                  </Field>
                  {!selectedRegister && (
                    <>
                      <Field label="Салбар">
                        <select
                          disabled={readOnly}
                          className={fieldClass}
                          value={branchId}
                          onChange={(event) => setBranchId(event.target.value)}
                        >
                          <option value="">Шинэ салбар</option>
                          {context?.branches.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                      {!branchId && (
                        <Field label="Шинэ салбарын нэр">
                          <input
                            required
                            maxLength={120}
                            disabled={readOnly}
                            className={fieldClass}
                            value={branchName}
                            onChange={(event) =>
                              setBranchName(event.target.value)
                            }
                            placeholder="Жишээ: mgl-013"
                          />
                        </Field>
                      )}
                      <Field label="Кассын нэр">
                        <input
                          required
                          maxLength={120}
                          disabled={readOnly}
                          className={fieldClass}
                          value={registerName}
                          onChange={(event) =>
                            setRegisterName(event.target.value)
                          }
                          placeholder="Жишээ: Төв касс"
                        />
                      </Field>
                    </>
                  )}
                  <p className="text-sm text-slate-500">
                    Зөвшөөрөл хүлээж буй касс сонговол баталгаажих хүртэл
                    дуусгах боломжгүй.
                  </p>
                  <SaveButton busy={busy} disabled={readOnly} />
                </form>
              )}
              {step === "SERVICES" && (
                <ServicesStep
                  view={view}
                  services={services}
                  setServices={setServices}
                  confirmPayment={confirmPayment}
                  continueSetup={() => setStep("DEVICE")}
                  readOnly={readOnly}
                  busy={busy}
                  saveStep={saveStep}
                />
              )}
              {step === "DEVICE" && (
                <div className="space-y-4">
                  <p className="text-sm text-slate-600">
                    Кассын Windows төхөөрөмж дээр суулгаад нэг удаагийн кодоор
                    холбоно. Төлөв зөвхөн тухайн төхөөрөмжөөс ирсэн мэдээллээр
                    баталгаажна.
                  </p>
                  {context?.installer.available && context.installer.url ? (
                    <div className="space-y-2">
                      <a
                        className={secondaryClass}
                        href={context.installer.url}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        Windows суулгац татах · {context.installer.version}
                      </a>
                      {context.installer.sha256 && (
                        <p className="break-all text-xs text-slate-500">
                          SHA-256: {context.installer.sha256}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                      Баталгаажсан суулгацын татах холбоос хараахан
                      нийтлэгдээгүй. Суулгацыг хариуцсан ажилтнаас авна уу.
                    </p>
                  )}
                  <p className="text-sm">
                    Төхөөрөмж:{" "}
                    <strong>
                      {view.device
                        ? displayStatus(view.device.status)
                        : "Холбогдоогүй"}
                    </strong>{" "}
                    · Сүүлд мэдээлэл ирсэн:{" "}
                    {displayTime(view.device?.lastSeenAt)}
                  </p>
                  <button
                    disabled={readOnly || !view.session.registerId}
                    className={primaryClass}
                    onClick={() => void issueEnrollment()}
                  >
                    Холбох код гаргах
                  </button>
                  {code && (
                    <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
                      <p className="text-sm">
                        Кодыг зөвхөн кассын төхөөрөмж дээр оруулна. Дахин код
                        гаргавал өмнөх ашиглаагүй код хүчингүй болно.
                      </p>
                      <p className="break-all font-mono text-lg font-bold">
                        {code.code}
                      </p>
                      <p className="text-xs">
                        Дуусах: {displayTime(code.expiresAt)}
                      </p>
                      <button
                        className={secondaryClass}
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(code.code)
                            .then(() => setCopied(true))
                            .catch(() =>
                              setError(
                                "Хуулах боломжгүй. Кодыг гараар хуулна уу.",
                              ),
                            )
                        }
                      >
                        <Copy size={14} />
                        {copied ? "Хууллаа" : "Код хуулах"}
                      </button>
                    </div>
                  )}
                  {services.cardProvider === "ANDROID_PGW" && (
                    <p className="rounded-xl border border-slate-200 p-3 text-sm">
                      Төхөөрөмжийн холбоос болон PAX терминалын холбоос тусдаа.
                      Терминалын холболтыг{" "}
                      <Link
                        href={`/sections/vendor-features?organizationId=${encodeURIComponent(organizationId)}&returnTo=${encodeURIComponent(window.location.pathname)}`}
                        className="text-indigo-600 underline"
                      >
                        POS тохиргооноос
                      </Link>{" "}
                      баталгаажуулна.
                    </p>
                  )}
                  <button
                    className={secondaryClass}
                    onClick={() => setStep("INTEGRATIONS")}
                  >
                    Дараагийн алхам
                  </button>
                </div>
              )}
              {step === "INTEGRATIONS" && (
                <IntegrationsStep
                  view={view}
                  services={services}
                  integration={integration}
                  setIntegration={setIntegration}
                  integrationRequired={Boolean(integrationRequired)}
                  organizationId={organizationId}
                  readOnly={readOnly}
                  busy={busy}
                  saveStep={saveStep}
                />
              )}
              {step === "SALES_PREPARATION" && (
                <PreparationStep
                  view={view}
                  takeawayOnly={takeawayOnly}
                  setTakeawayOnly={setTakeawayOnly}
                  organizationId={organizationId}
                  readOnly={readOnly}
                  busy={busy}
                  saveStep={saveStep}
                />
              )}
              {step === "VERIFICATION" && (
                <VerificationStep
                  view={view}
                  services={services}
                  printed={printed}
                  setPrinted={setPrinted}
                  readOnly={readOnly}
                  busy={busy}
                  saveStep={saveStep}
                  finish={finish}
                />
              )}
            </section>
            {view.issues.length > 0 && (
              <section className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <h2 className="text-sm font-semibold">Илэрсэн асуудал</h2>
                {view.issues.map((issue) => (
                  <div key={issue.id} className="text-sm">
                    <strong>{issue.code}</strong> ·{" "}
                    {displayStatus(issue.status)} ·{" "}
                    {displayTime(issue.lastSeenAt)}
                    {issue.nextAction && <p>{issue.nextAction}</p>}
                  </div>
                ))}
              </section>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <button
                disabled={busy || step === "BUSINESS"}
                className={secondaryClass}
                onClick={() =>
                  setStep(stepOrder[Math.max(0, stepOrder.indexOf(step) - 1)])
                }
              >
                Өмнөх алхам
              </button>
              {view.session.status !== "READY" &&
                view.session.status !== "CANCELLED" && (
                  <button
                    disabled={busy}
                    className="rounded-lg px-3 py-2 text-xs text-slate-400 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-2 focus-visible:outline-rose-600"
                    onClick={() => void cancel()}
                  >
                    Тохиргоог цуцлах
                  </button>
                )}
            </div>
          </div>
        </div>
      )}
      {isLocalRegister && view?.session.registerId && (
        <details className="group rounded-xl border border-slate-200 bg-white text-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-5 py-3 text-slate-500 focus-visible:outline-2 focus-visible:outline-indigo-600">
            <span className="inline-flex items-center gap-2">
              <Settings2 size={15} /> Туршилтын хэрэгслүүд{" "}
              <span className="text-[11px] text-amber-700">Local</span>
            </span>
            <ChevronDown
              size={15}
              className="transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="space-y-3 border-t border-slate-100 p-4">
            <p className="text-xs leading-relaxed text-slate-500">
              Энэ касс local туршилтын горимд байна. Симуляцын үр дүн нь бодит
              банкны төлбөр болон eBarimt-ийн баталгаа болохгүй.
            </p>
            <LocalQrTest
              key={view.session.registerId}
              registerId={view.session.registerId}
            />
          </div>
        </details>
      )}
    </main>
  );
}
