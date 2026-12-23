"use client";
import { useState, type FormEvent } from "react";
import type { OfficeOrganization, OfficeTask } from "./contracts";
import { useOfficeSignal } from "./useOfficeSignal";
import { OfficeDialog } from "./OfficeDialog";
import {
  errorText,
  jsonBody,
  officePath,
  officeRequest,
  officeStamp,
} from "./api";
import { ownActionAllowed, taskStatuses } from "./task-model";
export function OfficeTaskDetail({
  task,
  organization,
  userId,
  onClose,
  onSaved,
}: {
  task: OfficeTask;
  organization: OfficeOrganization;
  userId: string;
  onClose: () => void;
  onSaved: (task: OfficeTask) => void;
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const getSignal = useOfficeSignal();

  const own = task.assignees.find((item) => item.userId === userId),
    editable = ownActionAllowed(own, userId);
  async function run(
    path: string,
    options: RequestInit,
    success = "Өөрчлөлт хадгалагдлаа",
  ) {
    if (pending) return;
    const signal = getSignal();
    setPending(true);
    setError("");
    setNotice("");
    try {
      const updated = await officeRequest<OfficeTask>(
        officePath(path, organization.id),
        {
          ...options,
          signal,
        },
      );
      if (!signal?.aborted) {
        setNotice(success);
        onSaved(updated);
        return true;
      }
    } catch (e) {
      if (!signal?.aborted) setError(errorText(e));
      return false;
    } finally {
      if (!signal?.aborted) setPending(false);
    }
  }
  function submitEvidence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget),
      files = form
        .getAll("images")
        .filter(
          (value): value is File => value instanceof File && value.size > 0,
        );
    if (
      files.length < 1 ||
      files.length > 4 ||
      files.some(
        (file) =>
          !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
          file.size > 8 * 1024 * 1024,
      )
    ) {
      setError(
        "1–4 JPEG, PNG эсвэл WebP зураг сонгоно уу. Нэг зураг 8MB хүртэл.",
      );
      return;
    }
    void run(
      `tasks/${task.id}/submit-completion`,
      { method: "POST", body: form },
      "Ажил хянуулахаар илгээгдлээ. Удирдлага баталгаажуулна.",
    );
  }
  return (
    <OfficeDialog title={task.title} onClose={onClose}>
      <p className="office-muted">
        Үүсгэсэн: {task.createdBy.fullName} · Дуусах:{" "}
        {task.dueAt ? officeStamp(task.dueAt, true) : "Хугацаагүй"}{" "}
        (Улаанбаатар)
      </p>
      <p className="office-prewrap">
        {task.description || "Тайлбар оруулаагүй."}
      </p>
      {error && (
        <p className="office-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="office-notice">
          {notice}
        </p>
      )}
      {editable && (
        <button
          disabled={pending}
          onClick={() =>
            void run(
              `tasks/${task.id}/status`,
              jsonBody("PATCH", {
                status: own?.status === "PENDING" ? "IN_PROGRESS" : "PENDING",
              }),
            )
          }
        >
          {own?.status === "PENDING" ? "Ажил эхлэх" : "Төлөвлөсөн рүү буцаах"}
        </button>
      )}
      <fieldset disabled={pending || !editable}>
        <legend>Дэд ажлууд</legend>
        {task.subTasks.length === 0 && (
          <p className="office-muted">Дэд ажил оруулаагүй.</p>
        )}
        {task.subTasks.map((item) => (
          <label className="office-check" key={item.id}>
            <input
              type="checkbox"
              checked={item.isCompleted}
              onChange={(e) =>
                void run(
                  `tasks/${task.id}/subtasks/${item.id}`,
                  jsonBody("PATCH", { isCompleted: e.target.checked }),
                )
              }
            />
            {item.title}
          </label>
        ))}
      </fieldset>
      {editable && (
        <form onSubmit={submitEvidence}>
          <fieldset disabled={pending}>
            <label>
              Гүйцэтгэлийн нотлох зураг · 1–4 зураг
              <input
                name="images"
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                required
              />
            </label>
            <p className="office-muted">
              Нэг зураг 8MB хүртэл. Илгээсний дараа удирдлага хянаж батална.
            </p>
            <button className="office-primary">
              {pending ? "Илгээж байна…" : "Хянуулахаар илгээх"}
            </button>
          </fieldset>
        </form>
      )}
      <h3>Хариуцагч ба гүйцэтгэл</h3>
      {task.assignees.map((assignment) => (
        <section key={assignment.id} className="office-assignment">
          <div className="office-row">
            <strong>{assignment.fullName}</strong>
            <span className={`office-status status-${assignment.status}`}>
              {taskStatuses[assignment.status]}
            </span>
          </div>
          {assignment.submittedAt && (
            <p>
              Хянуулахаар илгээсэн: {officeStamp(assignment.submittedAt, true)}
            </p>
          )}
          {assignment.approvedAt && (
            <p>
              Батлагдсан: {officeStamp(assignment.approvedAt)} · Үнэлгээ{" "}
              {assignment.performanceStars}/10 · Гүйцэтгэл{" "}
              {assignment.productivityPercent}%
            </p>
          )}
          {assignment.evaluationNote && <p>{assignment.evaluationNote}</p>}
          {assignment.evidenceImages.map((evidence) => {
            const filename = evidence.url.split("/").pop() ?? "";
            return (
              <p key={evidence.id}>
                <a
                  href={officePath(
                    `evidence/${encodeURIComponent(filename)}`,
                    organization.id,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {evidence.originalName || "Нотлох зураг"} ↗
                </a>
              </p>
            );
          })}
          {organization.canManageTasks &&
            assignment.userId !== userId &&
            assignment.status === "PENDING_REVIEW" && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void run(
                    `tasks/${task.id}/approve`,
                    jsonBody("PATCH", {
                      assigneeId: assignment.id,
                      performanceStars: Number(form.get("performanceStars")),
                      productivityPercent: Number(
                        form.get("productivityPercent"),
                      ),
                      note: form.get("note"),
                    }),
                    "Ажлын гүйцэтгэл батлагдлаа.",
                  );
                }}
              >
                <fieldset disabled={pending}>
                  <label>
                    Үнэлгээ · 1–10
                    <input
                      name="performanceStars"
                      type="number"
                      min={1}
                      max={10}
                      step={1}
                      required
                    />
                  </label>
                  <label>
                    Гүйцэтгэл · %
                    <input
                      name="productivityPercent"
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      required
                    />
                  </label>
                  <label>
                    Үнэлгээний тайлбар
                    <textarea name="note" maxLength={2000} rows={2} />
                  </label>
                  <button className="office-primary">Үнэлж батлах</button>
                </fieldset>
              </form>
            )}
        </section>
      ))}
      <h3>Ажлын тэмдэглэл</h3>
      {task.comments.map((comment) => (
        <article key={comment.id}>
          <strong>{comment.author.fullName}</strong>
          <p className="office-prewrap">{comment.body}</p>
        </article>
      ))}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const element = event.currentTarget;
          const form = new FormData(element);
          void run(
            `tasks/${task.id}/comments`,
            jsonBody("POST", { body: form.get("body") }),
          ).then((saved) => {
            if (saved && !getSignal()?.aborted) element.reset();
          });
        }}
      >
        <fieldset disabled={pending}>
          <label>
            Тэмдэглэл нэмэх
            <textarea name="body" rows={2} maxLength={2000} required />
          </label>
          <button>Тэмдэглэл хадгалах</button>
        </fieldset>
      </form>
    </OfficeDialog>
  );
}
