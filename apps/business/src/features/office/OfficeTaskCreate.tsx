"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { OfficeMember } from "./contracts";
import { OfficeDialog } from "./OfficeDialog";
import { useOfficeSignal } from "./useOfficeSignal";
import { errorText, jsonBody, officePath, officeRequest } from "./api";
export function OfficeTaskCreate({
  organizationId,
  onClose,
  onSaved,
}: {
  organizationId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [members, setMembers] = useState<OfficeMember[] | null>(null),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false);
  const getSignal = useOfficeSignal();
  useEffect(() => {
    const abort = new AbortController();
    void officeRequest<OfficeMember[]>(officePath("members", organizationId), {
      signal: abort.signal,
    })
      .then((value) => {
        if (!abort.signal.aborted) setMembers(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [organizationId]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const signal = getSignal();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const deadline = new Date(String(form.get("dueAt")));
      await officeRequest(officePath("tasks", organizationId), {
        ...jsonBody("POST", {
          organizationId,
          title: form.get("title"),
          description: form.get("description"),
          priority: "NORMAL",
          dueAt: deadline.toISOString(),
          assigneeIds: [form.get("assigneeId")],
          subTasks: String(form.get("subTasks") ?? "")
            .split("\n")
            .map((title) => title.trim())
            .filter(Boolean),
        }),
        signal,
      });
      if (!signal?.aborted) onSaved();
    } catch (e) {
      if (!signal?.aborted) setError(errorText(e));
    } finally {
      if (!signal?.aborted) setPending(false);
    }
  }
  return (
    <OfficeDialog title="Ажил үүсгэх" onClose={onClose}>
      <form onSubmit={save}>
        <p className="office-muted">
          Ажилтны апп болон энэ вебэд шууд харагдана. Жилийн зорилгод жилийн
          эцсийн хугацаа сонгож болно.
        </p>
        {members === null && !error && (
          <p role="status">Ажилтны жагсаалт ачаалж байна…</p>
        )}
        {error && (
          <p className="office-error" role="alert">
            {error}
          </p>
        )}
        <fieldset disabled={pending || members === null}>
          <label>
            Ажлын нэр
            <input name="title" required maxLength={200} />
          </label>
          <label>
            Хариуцах ажилтан
            <select name="assigneeId" required defaultValue="">
              <option value="" disabled>
                Ажилтан сонгох
              </option>
              {members?.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Дуусах хугацаа · таны төхөөрөмжийн цагаар
            <input name="dueAt" type="datetime-local" required />
          </label>
          <details>
            <summary>Тайлбар, дэд ажил нэмэх</summary>
            <label>
              Ажлын тайлбар
              <textarea name="description" rows={3} maxLength={5000} />
            </label>
            <label>
              Дэд ажлууд · мөр бүрд нэг
              <textarea
                name="subTasks"
                rows={4}
                placeholder="Бэлтгэл хийх\nГүйцэтгэх\nҮр дүнгээ шалгах"
                maxLength={4000}
              />
            </label>
          </details>
          <button className="office-primary">
            {pending ? "Хадгалж байна…" : "Ажил оноох"}
          </button>
        </fieldset>
      </form>
    </OfficeDialog>
  );
}
