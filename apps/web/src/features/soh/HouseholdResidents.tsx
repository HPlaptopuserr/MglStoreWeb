"use client";

import { useRef, useState } from "react";
import { UserMinus, Users } from "lucide-react";
import { useSohLoad, useSohRequest } from "./hooks";
import type { MaskedResident } from "./types";
import { Badge, Status, ghost } from "./ui";

type LinkedAccount = MaskedResident & { primary: boolean };

export function HouseholdResidents({
  path,
  selection,
  onClearSelection,
  onUnlinked,
}: {
  path: string;
  selection?: MaskedResident | null;
  onClearSelection?: () => void;
  onUnlinked?: () => void;
}) {
  const request = useSohRequest();
  const accounts = useSohLoad<{ accounts: LinkedAccount[] }>(`${path}/residents`);
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const busy = useRef(false);

  async function unlink(id: string) {
    if (busy.current) return;
    busy.current = true;
    setPending(id);
    setError("");
    try {
      await request(`${path}/resident`, {
        method: "DELETE",
        body: JSON.stringify({ expectedUserId: id }),
      });
      setConfirm("");
      accounts.refresh();
      onUnlinked?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Хэрэглэгчийг салгаж чадсангүй.");
    } finally {
      busy.current = false;
      setPending("");
    }
  }

  const linked = accounts.data?.accounts ?? [];
  const draft = selection && !linked.some(({ id }) => id === selection.id) ? selection : null;

  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-bold text-soh-ink">
        <Users size={16} aria-hidden="true" /> Тоотын хэрэглэгчид
        {accounts.data && <span className="text-soh-muted">· {linked.length + Number(Boolean(draft))}</span>}
      </h3>
      <Status loading={accounts.loading} error={accounts.error} retry={accounts.refresh} />
      {(linked.length > 0 || draft) ? (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
          {linked.map((account) => (
            <li key={account.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-soh-ink">
                {account.maskedName}{account.maskedPhone && ` · ${account.maskedPhone}`}
                {account.primary ? <Badge tone="info">Үндсэн</Badge> : <Badge tone="success">Холбогдсон</Badge>}
              </span>
              {confirm === account.id ? (
                <div className="flex flex-wrap gap-1">
                  <button type="button" className={ghost} disabled={Boolean(pending)} onClick={() => setConfirm("")}>Болих</button>
                  <button type="button" className={`${ghost} text-red-700`} disabled={Boolean(pending)}
                    onClick={() => void unlink(account.id)}>
                    {pending === account.id ? "Салгаж байна…" : "Салгахыг батлах"}
                  </button>
                </div>
              ) : (
                <button type="button" className={ghost} disabled={Boolean(pending)}
                  aria-label={`${account.maskedName} бүртгэлийг салгах`}
                  onClick={() => { setError(""); setConfirm(account.id); }}>
                  <UserMinus size={14} aria-hidden="true" /> Салгах
                </button>
              )}
            </li>
          ))}
          {draft && (
            <li className="flex flex-wrap items-center justify-between gap-2 bg-soh-primary-soft/50 px-3 py-2">
              <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-soh-ink">
                {draft.maskedName}{draft.maskedPhone && ` · ${draft.maskedPhone}`}
                <Badge tone="warning">Хадгалаагүй</Badge>
              </span>
              <button type="button" className={ghost} onClick={onClearSelection}>
                Сонголт цуцлах
              </button>
            </li>
          )}
        </ul>
      ) : accounts.data && <p className="text-sm text-soh-muted">Холбогдсон бүртгэл алга.</p>}
      <Status error={error} />
    </section>
  );
}
