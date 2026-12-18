"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import {
  parseProjectProgressContent,
  parseProjectProgressState,
  type ProjectProgressContent,
  type ProjectProgressState,
} from "@mgl/types";
import { API, authFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { companySiteOrigin } from "@/lib/company-site-url";
import { WebsiteImageField } from "./WebsiteImageField";
import styles from "./project-progress.module.css";
const AuthDialog = dynamic(() => import("./profile/ClubAuthDialog"), {
  ssr: false,
});
const endpoint = `${API}/building/reference-projects/euro-plaza`;
const publicUrl = `${companySiteOrigin}/building/projects/euro-plaza?view=details`;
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
export function ProjectProgressEditor() {
  const { user, loading: authLoading, logout } = useAuth();
  const [authOpen, setAuthOpen] = useState(false),
    [state, setState] = useState<ProjectProgressState | null>(null),
    [draft, setDraft] = useState<ProjectProgressContent | null>(null),
    [phase, setPhase] = useState<
      "loading" | "ready" | "denied" | "error" | "expired"
    >("loading"),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [saving, setSaving] = useState(false),
    [uploads, setUploads] = useState<Set<string>>(new Set()),
    [reload, setReload] = useState(0),
    [conflict, setConflict] = useState(false);
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    async function load() {
      setPhase("loading");
      setState(null);
      setDraft(null);
      setError("");
      try {
        const access = await authFetch(
          `${API}/building/reference-projects/mine`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (access.status === 401) {
          setPhase("expired");
          return;
        }
        if (!access.ok) throw new Error();
        if (!hasProjectAccess(await access.json())) {
          setPhase("denied");
          return;
        }
        const response = await authFetch(endpoint, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const loaded = parseProjectProgressState(await response.json());
        if (!loaded) throw new Error();
        setState(loaded);
        setDraft(loaded.content);
        setPhase("ready");
        setConflict(false);
      } catch {
        if (!controller.signal.aborted) {
          setPhase("error");
          setError("Мэдээллийг ачаалж чадсангүй. Дахин оролдоно уу.");
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [userId, reload]);
  const dirty = Boolean(
    draft && state && JSON.stringify(draft) !== JSON.stringify(state.content),
  );
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  const busy = useCallback(
    (id: string, active: boolean) =>
      setUploads((previous) => {
        const next = new Set(previous);
        if (active) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );
  function change(patch: Partial<ProjectProgressContent>) {
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous));
    setMessage("");
  }
  function image(
    id: string,
    url: string,
    caption: string,
    onChange: (patch: { imageUrl?: string; imageAlt?: string }) => void,
  ) {
    return (
      <WebsiteImageField
        companyId="euro-plaza"
        uploadUrl={`${endpoint}/images`}
        url={url}
        previewUrl={
          url.startsWith("/building/")
            ? `${companySiteOrigin}${url}`
            : undefined
        }
        alt={caption}
        demo={false}
        disabled={saving}
        onBusy={(active) => busy(id, active)}
        onChange={onChange}
      />
    );
  }
  async function save() {
    if (!draft || !state || saving || uploads.size) return;
    const content = parseProjectProgressContent(draft);
    if (!content) {
      setError(
        "Гарчиг, үзүүлэлт болон нэмсэн хэсгүүдээ гүйцээнэ үү. Зураг бүрд файл сонгосон байх шаардлагатай.",
      );
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await authFetch(endpoint, {
        method: "PATCH",
        body: JSON.stringify({ content, version: state.version }),
        signal: AbortSignal.timeout(30000),
      });
      if (response.status === 409) {
        setConflict(true);
        throw new Error(
          "Өөр цонхноос мэдээлэл шинэчлэгдсэн байна. Таны бичсэн зүйл хэвээр байгаа. Хэрэгтэй өөрчлөлтөө хуулж аваад дахин ачаална уу.",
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
          "Хадгалсан мэдээллийг шалгаж чадсангүй. Дахин ачаална уу.",
        );
      setState(saved);
      setDraft(saved.content);
      setMessage("Хадгалж нийтэллээ. MGL Plaza-ийн хуудсанд өөрчлөлт орлоо.");
      setConflict(false);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Хадгалж чадсангүй.");
    } finally {
      setSaving(false);
    }
  }
  function field(
    key:
      | "title"
      | "summary"
      | "description"
      | "address"
      | "statusLabel"
      | "completionLabel"
      | "contactPhone"
      | "masterplanTitle"
      | "masterplanDescription",
    label: string,
    maxLength: number,
    multiline = false,
  ) {
    if (!draft) return null;
    const props = {
      value: draft[key],
      maxLength,
      disabled: saving,
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        change({ [key]: event.target.value }),
    };
    return (
      <label>
        {label}
        {multiline ? (
          <textarea {...props} rows={key === "description" ? 6 : 3} />
        ) : (
          <input {...props} />
        )}
      </label>
    );
  }
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <a href="/mgl-club/profile">← Миний клуб</a>
          <h1>MGL Plaza-ийн мэдээлэл засах</h1>
          <p>
            Төслийн танилцуулгын хуудсанд харагдах текст, зураг, мэдээллийн
            хэсгүүд.
          </p>
        </div>
        <a
          href={publicUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.preview}
        >
          Хуудсыг харах ↗
        </a>
      </header>
      {authLoading ? (
        <p role="status">Нэвтрэлт шалгаж байна…</p>
      ) : !user ? (
        <section className={styles.card}>
          <h2>Төслийн эзэмшигчээр нэвтрэх</h2>
          <p>
            95114691 утасны дугаараар бүртгэлтэй MGL хэрэглэгч нэвтэрч энэ
            хуудсыг засна.
          </p>
          <button onClick={() => setAuthOpen(true)}>Нэвтрэх</button>
        </section>
      ) : phase === "loading" ? (
        <p role="status">Мэдээлэл болон засах эрхийг шалгаж байна…</p>
      ) : phase === "expired" ? (
        <section className={styles.card}>
          <h2>Дахин нэвтрэнэ үү</h2>
          <button
            onClick={() => {
              logout();
              setAuthOpen(true);
            }}
          >
            Дахин нэвтрэх
          </button>
        </section>
      ) : phase === "denied" ? (
        <section className={styles.card}>
          <h2>Энэ төслийг засах эрхгүй байна</h2>
          <p>
            MGL Plaza-ийн эзэмшигч 95114691 дугаартай хэрэглэгчээр нэвтэрнэ үү.
          </p>
          <button
            onClick={() => {
              logout();
              setAuthOpen(true);
            }}
          >
            Өөр хэрэглэгчээр нэвтрэх
          </button>
        </section>
      ) : phase === "error" ? (
        <section className={styles.card}>
          <p role="alert">{error}</p>
          <button onClick={() => setReload((value) => value + 1)}>
            Дахин оролдох
          </button>
        </section>
      ) : (
        draft &&
        state && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset className={styles.formFields} disabled={saving}>
              <section className={styles.card}>
                <p className={styles.eyebrow}>ЭЗЭМШИГЧИЙН ЭРХ · MGL PLAZA</p>
                <h2>Үндсэн мэдээлэл</h2>
                {field("title", "Төслийн нэр", 120)}
                {field("summary", "Нүүрний товч тайлбар", 300, true)}
                {field("address", "Байршил", 300)}
                {field("description", "Төслийн тухай", 6000, true)}
                {field("contactPhone", "Холбоо барих утас", 60)}
                <details>
                  <summary>Нүүрний зураг</summary>
                  {image(
                    "hero",
                    draft.heroImageUrl,
                    "Төслийн нүүрний зураг",
                    (patch) => {
                      if (patch.imageUrl !== undefined)
                        change({ heroImageUrl: patch.imageUrl });
                    },
                  )}
                </details>
                <details>
                  <summary>Төслийн тухай хэсгийн зураг</summary>
                  {image(
                    "about",
                    draft.aboutImageUrl,
                    "Төслийн тухай зураг",
                    (patch) => {
                      if (patch.imageUrl !== undefined)
                        change({ aboutImageUrl: patch.imageUrl });
                    },
                  )}
                </details>
              </section>
              <section className={styles.card}>
                <h2>Төслийн үзүүлэлтүүд</h2>
                {draft.facts.map((fact, index) => (
                  <div key={fact.id} className={styles.row}>
                    <label>
                      Үзүүлэлт
                      <input
                        maxLength={100}
                        value={fact.value}
                        onChange={(event) =>
                          change({
                            facts: draft.facts.map((item, i) =>
                              i === index
                                ? { ...item, value: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <label>
                      Тайлбар
                      <input
                        maxLength={150}
                        value={fact.label}
                        onChange={(event) =>
                          change({
                            facts: draft.facts.map((item, i) =>
                              i === index
                                ? { ...item, label: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className={styles.remove}
                      onClick={() =>
                        change({
                          facts: draft.facts.filter((_, i) => i !== index),
                        })
                      }
                      aria-label={`${fact.label || index + 1} үзүүлэлтийг хасах`}
                    >
                      Хасах
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  disabled={draft.facts.length >= 12}
                  onClick={() =>
                    change({
                      facts: [
                        ...draft.facts,
                        { id: crypto.randomUUID(), value: "", label: "" },
                      ],
                    })
                  }
                >
                  + Үзүүлэлт нэмэх
                </button>
              </section>
              <section className={styles.card}>
                <h2>Ерөнхий төлөвлөлт</h2>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={draft.showMasterplan}
                    onChange={(event) =>
                      change({ showMasterplan: event.target.checked })
                    }
                  />
                  Ерөнхий төлөвлөлтийн хэсгийг харуулах
                </label>
                {field("masterplanTitle", "Хэсгийн гарчиг", 200)}
                {field("masterplanDescription", "Хэсгийн тайлбар", 1000, true)}
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={draft.showLayouts}
                    onChange={(event) =>
                      change({ showLayouts: event.target.checked })
                    }
                  />
                  Орон сууцны төлөвлөлтийн хэсгийг харуулах
                </label>
              </section>
              <section className={styles.card}>
                <h2>Мэдээллийн хэсгүүд</h2>
                <p>
                  Хэсэг бүрд гарчиг, тайлбар, зураг оруулна. Дарааллыг өөрчилж
                  эсвэл хэсгийг бүхэлд нь хасаж болно.
                </p>
                {draft.sections.map((section, index) => (
                  <fieldset key={section.id}>
                    <legend>Хэсэг {index + 1}</legend>
                    <label>
                      Гарчиг
                      <input
                        maxLength={200}
                        value={section.title}
                        onChange={(event) =>
                          change({
                            sections: draft.sections.map((item, i) =>
                              i === index
                                ? { ...item, title: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <label>
                      Мэдээлэл
                      <textarea
                        rows={6}
                        maxLength={6000}
                        value={section.body}
                        onChange={(event) =>
                          change({
                            sections: draft.sections.map((item, i) =>
                              i === index
                                ? { ...item, body: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <details>
                      <summary>Зураг, тайлбар</summary>
                      {image(
                        section.id,
                        section.imageUrl,
                        section.caption,
                        (patch) =>
                          setDraft((previous) =>
                            previous
                              ? {
                                  ...previous,
                                  sections: previous.sections.map((item) =>
                                    item.id === section.id
                                      ? {
                                          ...item,
                                          ...(patch.imageUrl !== undefined
                                            ? { imageUrl: patch.imageUrl }
                                            : {}),
                                          ...(patch.imageAlt !== undefined
                                            ? { caption: patch.imageAlt }
                                            : {}),
                                        }
                                      : item,
                                  ),
                                }
                              : previous,
                          ),
                      )}
                    </details>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        disabled={index === 0 || saving || uploads.size > 0}
                        onClick={() => {
                          const next = [...draft.sections];
                          [next[index - 1], next[index]] = [
                            next[index],
                            next[index - 1],
                          ];
                          change({ sections: next });
                        }}
                      >
                        ↑ Дээш
                      </button>
                      <button
                        type="button"
                        disabled={
                          index === draft.sections.length - 1 ||
                          saving ||
                          uploads.size > 0
                        }
                        onClick={() => {
                          const next = [...draft.sections];
                          [next[index + 1], next[index]] = [
                            next[index],
                            next[index + 1],
                          ];
                          change({ sections: next });
                        }}
                      >
                        ↓ Доош
                      </button>
                      <button
                        type="button"
                        className={styles.remove}
                        disabled={saving || uploads.size > 0}
                        onClick={() =>
                          change({
                            sections: draft.sections.filter(
                              (item) => item.id !== section.id,
                            ),
                          })
                        }
                      >
                        Хэсэг хасах
                      </button>
                    </div>
                  </fieldset>
                ))}
                <button
                  type="button"
                  disabled={draft.sections.length >= 30 || saving}
                  onClick={() =>
                    change({
                      sections: [
                        ...draft.sections,
                        {
                          id: crypto.randomUUID(),
                          title: "",
                          body: "",
                          imageUrl: "",
                          caption: "",
                        },
                      ],
                    })
                  }
                >
                  + Мэдээллийн хэсэг нэмэх
                </button>
              </section>
              <section className={styles.card}>
                <h2>Бодит үйл явц</h2>
                {field("statusLabel", "Одоогийн явц", 160)}
                {field(
                  "completionLabel",
                  "Гүйцэтгэл / хугацааны мэдээлэл",
                  160,
                )}
                <p>
                  Энд бодит зургаа оруулна. Огноо, тайлбар нь зургийн хамт
                  харагдана.
                </p>
                {draft.photos.map((photo) => (
                  <fieldset key={photo.id}>
                    <legend>Бодит зураг</legend>
                    {image(photo.id, photo.imageUrl, photo.caption, (patch) =>
                      setDraft((previous) =>
                        previous
                          ? {
                              ...previous,
                              photos: previous.photos.map((item) =>
                                item.id === photo.id
                                  ? {
                                      ...item,
                                      ...(patch.imageUrl !== undefined
                                        ? { imageUrl: patch.imageUrl }
                                        : {}),
                                      ...(patch.imageAlt !== undefined
                                        ? { caption: patch.imageAlt }
                                        : {}),
                                    }
                                  : item,
                              ),
                            }
                          : previous,
                      ),
                    )}
                    <label>
                      Зураг авсан огноо
                      <input
                        type="date"
                        value={photo.takenOn}
                        onChange={(event) =>
                          change({
                            photos: draft.photos.map((item) =>
                              item.id === photo.id
                                ? { ...item, takenOn: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className={styles.remove}
                      disabled={saving || uploads.has(photo.id)}
                      onClick={() =>
                        change({
                          photos: draft.photos.filter(
                            (item) => item.id !== photo.id,
                          ),
                        })
                      }
                    >
                      Зургийг хасах
                    </button>
                  </fieldset>
                ))}
                <button
                  type="button"
                  disabled={draft.photos.length >= 30 || saving}
                  onClick={() =>
                    change({
                      photos: [
                        ...draft.photos,
                        {
                          id: crypto.randomUUID(),
                          imageUrl: "",
                          caption: "",
                          takenOn: "",
                        },
                      ],
                    })
                  }
                >
                  + Бодит зураг нэмэх
                </button>
              </section>
            </fieldset>
            <footer className={styles.savebar}>
              <div>
                <strong>
                  {dirty
                    ? "Хадгалаагүй өөрчлөлт байна"
                    : "Өөрчлөлт хадгалагдсан"}
                </strong>
                <p>Хадгалсан мэдээлэл нийтэд харагдана.</p>
              </div>
              <button
                type="submit"
                disabled={!dirty || saving || uploads.size > 0 || conflict}
              >
                {saving
                  ? "Хадгалж байна…"
                  : uploads.size
                    ? "Зураг оруулж байна…"
                    : "Хадгалж нийтлэх"}
              </button>
            </footer>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            {conflict && (
              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      "Хадгалаагүй өөрчлөлтийг орхиод шинэ мэдээллийг ачаалах уу?",
                    )
                  )
                    setReload((value) => value + 1);
                }}
              >
                Шинэ мэдээлэл ачаалах
              </button>
            )}
            {message && (
              <p className={styles.success} role="status">
                {message}{" "}
                <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                  Харах ↗
                </a>
              </p>
            )}
          </form>
        )
      )}
      {authOpen && !user && <AuthDialog onClose={() => setAuthOpen(false)} />}
    </main>
  );
}
