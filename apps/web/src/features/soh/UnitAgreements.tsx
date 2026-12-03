"use client";

import { useRef, useState, type FormEvent } from "react";
import { AgreementDocument, AgreementStatus, agreementRoleLabels, type Agreement, type AgreementTemplate } from "./AgreementDocument";
import { useSohLoad, useSohRequest } from "./hooks";
import type { BuildingUnit, MaskedResident } from "./types";
import { Field, Notice, Status, input, primary, secondary } from "./ui";

export function UnitAgreements({
  associationId,
  buildingId,
  unit,
}: {
  associationId: string;
  buildingId: string;
  unit: BuildingUnit;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className="border-t border-soh-divider pt-4" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer rounded text-sm font-bold text-soh-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary">
        Цахим гэрээ
      </summary>
      {open && <UnitAgreementList associationId={associationId} buildingId={buildingId} unit={unit} />}
    </details>
  );
}

function UnitAgreementList({
  associationId,
  buildingId,
  unit,
}: {
  associationId: string;
  buildingId: string;
  unit: BuildingUnit;
}) {
  const request = useSohRequest();
  const base = `/associations/${encodeURIComponent(associationId)}`;
  const path = `${base}/buildings/${encodeURIComponent(buildingId)}/agreements`;
  const state = useSohLoad<{ agreements: Agreement[]; templates: AgreementTemplate[] }>(
    `${path}?householdId=${encodeURIComponent(unit.householdId)}`,
  );
  const [role, setRole] = useState("");
  const [recipient, setRecipient] = useState<"linked" | "lookup">(unit.resident ? "linked" : "lookup");
  const [identifier, setIdentifier] = useState("");
  const [found, setFound] = useState<MaskedResident | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  const template = state.data?.templates.find((item) => item.role === role);
  const lookupRecipient = recipient === "lookup" || !unit.resident;
  const selectedUser = lookupRecipient ? found : unit.resident;

  async function run(action: string, operation: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(action);
    setError("");
    setMessage("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Үйлдэл хийхэд алдаа гарлаа.");
    } finally {
      busy.current = false;
      setPending("");
    }
  }

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("lookup", async () => {
      setFound(null);
      const result = await request<{ user: MaskedResident }>(`${base}/users/lookup`, {
        method: "POST",
        body: JSON.stringify({ identifier: identifier.trim() }),
      });
      setFound(result.user);
    });
  }

  function issue() {
    if (!template || !selectedUser || unit.archivedAt) return;
    void run("issue", async () => {
      await request<{ agreement: Agreement }>(path, {
        method: "POST",
        body: JSON.stringify({
          householdId: unit.householdId,
          role: template.role,
          templateVersion: template.version,
          expectedUserId: selectedUser.id,
          identifier: lookupRecipient ? identifier.trim() : undefined,
        }),
      });
      setRole("");
      setFound(null);
      setIdentifier("");
      setMessage("Хэрэглэгчийн «Миний гэрээнүүд» хэсэгт гэрээ бэлэн боллоо.");
      state.refresh();
    });
  }

  function revoke(agreement: Agreement) {
    void run(agreement.id, async () => {
      await request(`${path}/${encodeURIComponent(agreement.id)}/revoke`, { method: "POST" });
      setConfirmRevoke(null);
      setMessage("Хүлээгдэж байсан гэрээг цуцаллаа.");
      state.refresh();
    });
  }

  return (
    <div className="mt-3 space-y-3">
      <Status error={state.error} loading={state.loading} retry={state.refresh} />
      <Status error={error} />
      {message && <Notice tone="success">{message}</Notice>}
      {state.data && (
        <>
          {state.data.agreements.length === 0 && <p className="text-sm text-soh-muted">Энэ тоотод гэрээ үүсгээгүй байна.</p>}
          <ul className="space-y-2">
            {state.data.agreements.map((agreement) => (
              <li key={agreement.id} className="rounded-xl border border-soh-line p-3">
                <details>
                  <summary className="cursor-pointer rounded text-sm font-semibold text-soh-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary">
                    {agreementRoleLabels[agreement.role]} · {agreement.residentName}
                  </summary>
                  <div className="mt-3">
                    <AgreementDocument agreement={agreement} />
                  </div>
                </details>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <AgreementStatus status={agreement.status} />
                  {agreement.status === "PENDING" && (
                    <button
                      type="button"
                      className={secondary}
                      disabled={Boolean(pending)}
                      onClick={() => setConfirmRevoke(confirmRevoke === agreement.id ? null : agreement.id)}
                    >
                      Цуцлах
                    </button>
                  )}
                </div>
                {confirmRevoke === agreement.id && (
                  <div className="mt-2 space-y-2 text-sm">
                    <p>Энэ гэрээг цуцлах уу?</p>
                    <button className={secondary} type="button" disabled={Boolean(pending)} onClick={() => revoke(agreement)}>
                      {pending === agreement.id ? "Цуцалж байна…" : "Цуцлахыг батлах"}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {!unit.archivedAt && (
            <div className="space-y-3 rounded-xl border border-soh-line p-4">
              <h4 className="text-sm font-bold text-soh-ink">Гэрээ илгээх</h4>
              <label className="block text-sm font-semibold text-soh-ink">
                Гэрээний төрөл
                <select className={input} value={role} disabled={Boolean(pending)} onChange={(event) => setRole(event.target.value)}>
                  <option value="">Төрөл сонгох</option>
                  {state.data.templates.map((item) => (
                    <option key={item.role} value={item.role}>{agreementRoleLabels[item.role]}</option>
                  ))}
                </select>
              </label>
              {template && (
                <details key={template.role}>
                  <summary className="cursor-pointer rounded text-sm font-semibold text-soh-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary">
                    Загварыг унших · Хувилбар {template.version}
                  </summary>
                  <p className="mt-2 text-sm font-bold text-soh-ink">{template.title}</p>
                  <div className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-soh-muted">{template.content}</div>
                </details>
              )}
              <label className="block text-sm font-semibold text-soh-ink">
                Хүлээн авах хэрэглэгч
                <select
                  className={input}
                  value={unit.resident ? recipient : "lookup"}
                  disabled={Boolean(pending)}
                  onChange={(event) => {
                    setRecipient(event.target.value === "linked" ? "linked" : "lookup");
                    setFound(null);
                    setIdentifier("");
                  }}
                >
                  {unit.resident && <option value="linked">{unit.resident.maskedName} · Холбогдсон хэрэглэгч</option>}
                  <option value="lookup">Утас, имэйлээр хайх</option>
                </select>
              </label>
              {lookupRecipient && (
                <form className="space-y-2" onSubmit={lookup}>
                  <Field
                    label="MGL Store утас эсвэл имэйл"
                    value={identifier}
                    onChange={(event) => {
                      setIdentifier(event.target.value);
                      setFound(null);
                    }}
                    maxLength={254}
                    required
                    disabled={Boolean(pending)}
                  />
                  <button type="submit" className={secondary} disabled={!identifier.trim() || Boolean(pending)}>
                    {pending === "lookup" ? "Хайж байна…" : "Хэрэглэгч хайх"}
                  </button>
                  {found && <p className="text-sm font-semibold">{found.maskedName}{found.maskedPhone && ` · ${found.maskedPhone}`}</p>}
                </form>
              )}
              <button type="button" className={primary} disabled={!template || !selectedUser || Boolean(pending)} onClick={issue}>
                {pending === "issue" ? "Илгээж байна…" : "Гэрээ илгээх"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
