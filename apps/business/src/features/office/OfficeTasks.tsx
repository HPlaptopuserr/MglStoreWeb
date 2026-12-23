"use client";
import { useEffect, useState } from "react";
import type { OfficeOrganization, OfficeTask } from "./contracts";
import { errorText, officePath, officeRequest, officeStamp } from "./api";
import {
  taskAssignments,
  taskProgress,
  taskStatuses,
  taskDueYear,
} from "./task-model";
import { OfficeTaskDetail } from "./OfficeTaskDialogs";
import { OfficeTaskCreate } from "./OfficeTaskCreate";
export function OfficeTasks({
  organization,
  userId,
}: {
  organization: OfficeOrganization;
  userId: string;
}) {
  const [scope, setScope] = useState<"assigned" | "all">("assigned"),
    [year, setYear] = useState(""),
    [status, setStatus] = useState(""),
    [search, setSearch] = useState("");
  const selectedScope = organization.canManageTasks ? scope : "assigned";
  return (
    <>
      <div className="office-row">
        <div>
          <h1>{selectedScope === "assigned" ? "Миний ажил" : "Багийн ажил"}</h1>
          <p className="office-muted">
            Апптай ижил ажлын жагсаалт. Нэмэлт өдөр тутмын тайлан шаардахгүй.
          </p>
        </div>
      </div>
      <div className="office-task-filters">
        {organization.canManageTasks && (
          <div className="office-segment">
            <button
              aria-pressed={scope === "assigned"}
              onClick={() => setScope("assigned")}
            >
              Миний ажил
            </button>
            <button
              aria-pressed={scope === "all"}
              onClick={() => setScope("all")}
            >
              Багийн ажил
            </button>
          </div>
        )}
        <label>
          Хайх
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Ажлын нэр, ажилтан"
          />
        </label>
        <label>
          Дуусах он
          <select value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">Бүх он</option>
            {Array.from({ length: 5 }, (_, i) =>
              String(new Date().getFullYear() - 2 + i),
            ).map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Төлөв
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Бүх төлөв</option>
            {Object.entries(taskStatuses).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <TaskContent
        key={`${organization.id}:${selectedScope}`}
        organization={organization}
        userId={userId}
        scope={selectedScope}
        year={year}
        status={status}
        search={search}
      />
    </>
  );
}
function TaskContent({
  organization,
  userId,
  scope,
  year,
  status,
  search,
}: {
  organization: OfficeOrganization;
  userId: string;
  scope: "assigned" | "all";
  year: string;
  status: string;
  search: string;
}) {
  const [tasks, setTasks] = useState<OfficeTask[] | null>(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [create, setCreate] = useState(false),
    [detailId, setDetailId] = useState<string | null>(null);
  const refresh = () => {
    setError("");
    setRevision((v) => v + 1);
  };
  useEffect(() => {
    const abort = new AbortController();
    void officeRequest<OfficeTask[]>(
      officePath("tasks", organization.id, { scope }),
      { signal: abort.signal },
    )
      .then((result) => {
        if (!abort.signal.aborted) setTasks(result);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [organization.id, scope, revision]);
  const rows = taskAssignments(tasks ?? [], userId, scope).filter(
    ({ task, assignment }) =>
      (!year || taskDueYear(task) === year) &&
      (!status || assignment.status === status) &&
      `${task.title} ${assignment.fullName}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
  );
  const progress = taskProgress(rows.map((row) => row.assignment));
  const detail = tasks?.find((task) => task.id === detailId);
  return (
    <>
      <div className="office-row office-section-actions">
        <p role="status">
          {progress.approved} / {progress.total} батлагдсан ·{" "}
          {progress.submitted} хянаж батлах
          {progress.percent === null ? "" : ` · ${progress.percent}%`}
        </p>
        <div className="office-actions">
          <button onClick={refresh}>Шинэчлэх</button>
          {organization.canManageTasks && (
            <button className="office-primary" onClick={() => setCreate(true)}>
              + Ажил үүсгэх
            </button>
          )}
        </div>
      </div>
      <p className="office-muted">
        Биелэлт нь батлагдсан ажлын тоогоор автоматаар гарна. Хянуулахаар
        илгээсэн ажил батлагдсанд тооцогдохгүй.
      </p>
      {error && (
        <p className="office-error" role="alert">
          {error} <button onClick={refresh}>Дахин оролдох</button>
        </p>
      )}
      {tasks === null && !error && <p role="status">Ажлууд ачаалж байна…</p>}
      {tasks !== null && rows.length === 0 && (
        <section className="office-panel">
          <h2>Энэ шүүлтээр ажил алга</h2>
          <p>
            {organization.canManageTasks
              ? "Ажил үүсгээд хариуцах ажилтан, дуусах хугацааг нэг удаа тохируулна."
              : "Танд оноосон ажил энд харагдана. Орлогын төлөвлөгөө, давхар тайлан оруулах шаардлагагүй."}
          </p>
        </section>
      )}
      <div className="office-task-list">
        {rows.map(({ task, assignment }) => (
          <button
            className="office-task-card"
            key={assignment.id}
            onClick={() => setDetailId(task.id)}
          >
            <div className="office-row">
              <span className={`office-status status-${assignment.status}`}>
                {taskStatuses[assignment.status]}
              </span>
              <span>{task.dueAt ? officeStamp(task.dueAt) : "Хугацаагүй"}</span>
            </div>
            <h2>{task.title}</h2>
            <p>{assignment.fullName}</p>
            <div className="office-row">
              <span>
                Дэд ажил:{" "}
                {task.subTasks.filter((item) => item.isCompleted).length}/
                {task.subTasks.length}
              </span>
              <span>Дэлгэрэнгүй →</span>
            </div>
          </button>
        ))}
      </div>
      {create && (
        <OfficeTaskCreate
          organizationId={organization.id}
          onClose={() => setCreate(false)}
          onSaved={() => {
            setCreate(false);
            refresh();
          }}
        />
      )}
      {detail && (
        <OfficeTaskDetail
          task={detail}
          organization={organization}
          userId={userId}
          onClose={() => setDetailId(null)}
          onSaved={(updated) =>
            setTasks(
              (previous) =>
                previous?.map((task) =>
                  task.id === updated.id ? updated : task,
                ) ?? null,
            )
          }
        />
      )}
    </>
  );
}
