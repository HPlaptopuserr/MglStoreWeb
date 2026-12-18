"use client";
import { useCallback, useEffect, useState } from "react";
import {
  parseProjectProgressContent,
  parseProjectProgressState,
  type ProjectProgressContent,
  type ProjectProgressState,
} from "@mgl/types";
import { useAuth } from "@/lib/auth-context";
import { API, authFetch } from "@/lib/api";
import type { ProjectEditorIssue } from "./project-editor-types";
import { validateProjectEditorContent } from "./project-editor-validation";

export type ProjectEditorPhase =
  | "loading"
  | "ready"
  | "denied"
  | "error"
  | "expired";
export const projectProgressEndpoint = `${API}/building/reference-projects/euro-plaza`;
export function hasProjectAccess(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === "object" &&
    "projects" in value &&
    Array.isArray(value.projects) &&
    value.projects.some(
      (row: unknown) =>
        row &&
        typeof row === "object" &&
        "slug" in row &&
        row.slug === "euro-plaza",
    ),
  );
}

export function useProjectProgressEditor() {
  const { user, loading: authLoading, logout } = useAuth();
  const [state, setState] = useState<ProjectProgressState | null>(null),
    [draft, setDraft] = useState<ProjectProgressContent | null>(null),
    [phase, setPhase] = useState<ProjectEditorPhase>("loading"),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [saving, setSaving] = useState(false),
    [uploads, setUploads] = useState<Set<string>>(new Set()),
    [revision, setRevision] = useState(0),
    [conflict, setConflict] = useState(false),
    [issue, setIssue] = useState<ProjectEditorIssue | null>(null);
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    async function load() {
      setPhase("loading");
      setError("");
      setState(null);
      setDraft(null);
      setIssue(null);
      try {
        const access = await authFetch(
          `${API}/building/reference-projects/mine`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (controller.signal.aborted) return;
        if (access.status === 401) {
          setPhase("expired");
          return;
        }
        if (!access.ok) throw new Error();
        if (!hasProjectAccess(await access.json())) {
          if (!controller.signal.aborted) setPhase("denied");
          return;
        }
        const response = await authFetch(projectProgressEndpoint, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const loaded = parseProjectProgressState(await response.json());
        if (!loaded) throw new Error();
        if (controller.signal.aborted) return;
        setState(loaded);
        setDraft(loaded.content);
        setPhase("ready");
        setConflict(false);
        setMessage("");
      } catch {
        if (!controller.signal.aborted) {
          setPhase("error");
          setError("Мэдээллийг ачаалж чадсангүй. Дахин оролдоно уу.");
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [userId, revision]);
  const dirty = Boolean(
    draft && state && JSON.stringify(draft) !== JSON.stringify(state.content),
  );
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  const updateContent = useCallback(
    (update: (content: ProjectProgressContent) => ProjectProgressContent) => {
      setDraft((previous) => (previous ? update(previous) : previous));
      setMessage("");
      setIssue(null);
    },
    [],
  );
  const change = useCallback(
    (patch: Partial<ProjectProgressContent>) =>
      updateContent((content) => ({ ...content, ...patch })),
    [updateContent],
  );
  const setUploadBusy = useCallback(
    (id: string, busy: boolean) =>
      setUploads((previous) => {
        const next = new Set(previous);
        if (busy) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  async function save() {
    if (!draft || !state || saving || uploads.size || conflict) return;
    const validation = validateProjectEditorContent(draft);
    if (validation) {
      setIssue(validation);
      setError(validation.message);
      setMessage("");
      return;
    }
    const content = parseProjectProgressContent(draft);
    if (!content) {
      setError("Мэдээллийн талбаруудаа шалгана уу.");
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    setIssue(null);
    try {
      const response = await authFetch(projectProgressEndpoint, {
        method: "PATCH",
        body: JSON.stringify({ content, version: state.version }),
        signal: AbortSignal.timeout(30000),
      });
      if (response.status === 409) {
        setConflict(true);
        throw new Error(
          "Өөр цонхноос мэдээлэл шинэчлэгдсэн байна. Таны өөрчлөлт хэвээр байгаа. Хэрэгтэй зүйлээ хуулж аваад шинэ мэдээлэл ачаална уу.",
        );
      }
      if (response.status === 401)
        throw new Error(
          "Нэвтрэх хугацаа дууссан байна. Өөрчлөлтөө хуулж аваад дахин нэвтэрнэ үү.",
        );
      if (response.status === 403)
        throw new Error("Энэ төслийг засах эрхгүй байна.");
      if (!response.ok)
        throw new Error("Хадгалж чадсангүй. Дахин оролдоно уу.");
      const saved = parseProjectProgressState(await response.json());
      if (!saved)
        throw new Error(
          "Хадгалсан мэдээллийг шалгаж чадсангүй. Шинэ мэдээлэл ачаална уу.",
        );
      setState(saved);
      setDraft(saved.content);
      setMessage("Хадгалж нийтэллээ. Төслийн хуудас шинэчлэгдлээ.");
      setConflict(false);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Хадгалж чадсангүй.");
    } finally {
      setSaving(false);
    }
  }
  return {
    user,
    authLoading,
    logout,
    phase,
    state,
    draft,
    change,
    updateContent,
    setUploadBusy,
    uploads,
    dirty,
    saving,
    error,
    message,
    conflict,
    reload,
    save,
    issue,
  };
}
