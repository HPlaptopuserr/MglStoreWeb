"use client";
import { useEffect, useId, useRef, useState } from "react";
import {
  Building2,
  FileText,
  BarChart3,
  Map,
  Layers,
  Camera,
  ArrowUpRight,
  Save,
  Eye,
  PenLine,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Phone,
} from "lucide-react";
import { companySiteOrigin } from "@/lib/company-site-url";
import { ProjectInformationFields } from "./ProjectInformationFields";
import { ProjectPhotoFields } from "./ProjectPhotoFields";
import { ProjectEditorPreview } from "./ProjectEditorPreview";
import {
  projectEditorPanels,
  type ProjectEditorPanel,
  type ProjectEditorIssue,
  type ProjectEditorFieldsProps,
} from "./project-editor-types";
import styles from "./project-admin.module.css";
const icons = {
  overview: FileText,
  facts: BarChart3,
  masterplan: Map,
  sections: Layers,
  photos: Camera,
};
interface WorkspaceProps extends ProjectEditorFieldsProps {
  initialPanel?: ProjectEditorPanel;
  dirty: boolean;
  saving: boolean;
  uploading: boolean;
  error: string;
  message: string;
  conflict: boolean;
  issue: ProjectEditorIssue | null;
  updatedAt: string | null;
  onSave: () => Promise<void>;
  onReload: () => void;
}
export function ProjectEditorWorkspace({
  content,
  initialPanel = "overview",
  dirty,
  saving,
  uploading,
  error,
  message,
  conflict,
  issue,
  updatedAt,
  onSave,
  onReload,
  ...fields
}: WorkspaceProps) {
  const previewId = useId();
  const issueRef = useRef<HTMLDivElement>(null);
  const previewBodyRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLFormElement>(null);
  const [panel, setPanel] = useState<ProjectEditorPanel>(initialPanel),
    [mode, setMode] = useState<"edit" | "preview">("edit"),
    [overviewPreviewTarget, setOverviewPreviewTarget] = useState("hero"),
    [selectedSectionId, setSelectedSectionId] = useState<string | null>(
      content.sections[0]?.id ?? null,
    ),
    [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(
      content.photos[0]?.id ?? null,
    ),
    [previousIssue, setPreviousIssue] = useState<ProjectEditorIssue | null>(
      null,
    );
  if (issue !== previousIssue) {
    setPreviousIssue(issue);
    if (issue) {
      setPanel(issue.panel);
      setMode("edit");
      if (issue.panel === "sections" && issue.itemId)
        setSelectedSectionId(issue.itemId);
      if (issue.panel === "photos" && issue.itemId)
        setSelectedPhotoId(issue.itemId);
    }
  }
  useEffect(() => {
    if (issue?.panel === panel) issueRef.current?.focus();
  }, [issue, panel]);
  useEffect(() => {
    const body = previewBodyRef.current;
    if (!body) return;
    const target =
      panel === "overview"
        ? body.querySelector<HTMLElement>(
            `[data-preview-section="${overviewPreviewTarget}"]`,
          )
        : null;
    body.scrollTo({
      top: target
        ? body.scrollTop +
          target.getBoundingClientRect().top -
          body.getBoundingClientRect().top
        : 0,
    });
  }, [panel, mode, overviewPreviewTarget, selectedSectionId, selectedPhotoId]);
  useEffect(() => {
    const handleSaveShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s")
        return;
      event.preventDefault();
      if (dirty && !saving && !uploading && !conflict) void onSave();
    };
    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, [dirty, saving, uploading, conflict, onSave]);
  const current =
    projectEditorPanels.find((item) => item.id === panel) ??
    projectEditorPanels[0];
  const common = { content, ...fields };
  const navigationDisabled = fields.disabled || saving || uploading;

  function focusEditor(selector?: string) {
    requestAnimationFrame(() => {
      const form = editorRef.current;
      if (!form) return;
      const target = selector
        ? form.querySelector<HTMLElement>(selector)
        : form;
      const element = target ?? form;
      element.focus({ preventScroll: true });
      const group = element.closest<HTMLElement>(
        "[data-preview-target], [data-section-editor]",
      );
      (group ?? element).scrollIntoView({ block: "start" });
    });
  }

  function openPanel(nextPanel: ProjectEditorPanel) {
    if (navigationDisabled) return;
    setPanel(nextPanel);
    setMode("edit");
    if (nextPanel === "overview") setOverviewPreviewTarget("hero");
    focusEditor();
  }

  function openOverview(target: "about" | "contact") {
    if (navigationDisabled) return;
    setPanel("overview");
    setMode("edit");
    setOverviewPreviewTarget(target);
    focusEditor(
      `[data-preview-target="${target}"] :is(input, textarea):not([type="file"])`,
    );
  }

  function openSection(id: string) {
    if (navigationDisabled) return;
    setPanel("sections");
    setMode("edit");
    setSelectedSectionId(id);
    focusEditor("[data-section-editor] input");
  }

  function addSection() {
    if (navigationDisabled || content.sections.length >= 30) return;
    const id = crypto.randomUUID();
    fields.onUpdate((currentContent) =>
      currentContent.sections.length >= 30
        ? currentContent
        : {
            ...currentContent,
            sections: [
              ...currentContent.sections,
              { id, title: "", body: "", imageUrl: "", caption: "" },
            ],
          },
    );
    openSection(id);
  }
  return (
    <div className={styles.workspace}>
      <a className={styles.skip} href="#project-edit-form">
        Засах талбар руу очих
      </a>
      <aside className={styles.sidebar}>
        <a className={styles.brand} href="/mgl-club/profile">
          <span>
            <Building2 size={24} aria-hidden="true" />
          </span>
          <div>
            MGL Plaza<small>ТАНИЛЦУУЛГА УДИРДАХ</small>
          </div>
        </a>
        <div className={styles.sidebarNavigation}>
          <p className={styles.navLabel}>САЙТЫН ХЭСГҮҮД</p>
          <nav aria-label="Засах хэсгээ сонгох">
            {projectEditorPanels.map((item) => {
              const Icon = icons[item.id];
              const count =
                item.id === "facts"
                  ? content.facts.length
                  : item.id === "sections"
                    ? content.sections.length
                    : item.id === "photos"
                      ? content.photos.length
                      : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={panel === item.id ? styles.activeNav : undefined}
                  aria-pressed={panel === item.id}
                  aria-controls="project-edit-form"
                  disabled={navigationDisabled}
                  onClick={() => openPanel(item.id)}
                >
                  <Icon size={19} aria-hidden="true" />
                  <span>{item.label}</span>
                  {count !== null && <small>{count}</small>}
                </button>
              );
            })}
            <button
              type="button"
              disabled={navigationDisabled}
              aria-controls="project-edit-form"
              onClick={() => openOverview("about")}
            >
              <FileText size={19} aria-hidden="true" />
              <span>Төслийн тухай</span>
            </button>
            <button
              type="button"
              disabled={navigationDisabled}
              aria-controls="project-edit-form"
              onClick={() => openOverview("contact")}
            >
              <Phone size={19} aria-hidden="true" />
              <span>Холбоо барих</span>
            </button>
          </nav>
          <p className={styles.navLabel}>Одоо байгаа section-ууд</p>
          <nav
            className={styles.sectionNav}
            aria-label="Одоо байгаа section-ууд"
          >
            {content.sections.map((section, index) => (
              <button
                key={section.id}
                type="button"
                className={
                  panel === "sections" && selectedSectionId === section.id
                    ? styles.activeNav
                    : undefined
                }
                aria-pressed={
                  panel === "sections" && selectedSectionId === section.id
                }
                aria-controls="project-edit-form"
                disabled={navigationDisabled}
                onClick={() => openSection(section.id)}
              >
                <span className={styles.sectionNumber}>{index + 1}</span>
                <span>{section.title.trim() || "Шинэ section"}</span>
              </button>
            ))}
            <button
              type="button"
              className={styles.addSectionNav}
              disabled={navigationDisabled || content.sections.length >= 30}
              onClick={addSection}
            >
              + Шинэ section
            </button>
          </nav>
          {content.sections.length === 0 && (
            <p className={styles.emptySectionNav}>
              Одоогоор нэмэлт section алга. Эхний хэсгээ нэмээрэй.
            </p>
          )}
        </div>
        <div className={styles.owner}>
          <CheckCircle2 size={18} aria-hidden="true" />
          <div>
            Төслийн эзэмшигч<small>Зөвхөн MGL Plaza-г засах эрхтэй</small>
          </div>
        </div>
        <a className={styles.back} href="/mgl-club/profile">
          <ArrowLeft size={16} aria-hidden="true" />
          Миний клуб
        </a>
      </aside>
      <main className={styles.mainColumn}>
        <header className={styles.topbar}>
          <div>
            <p>Миний төсөл / MGL Plaza</p>
            <h1>{current.label}</h1>
          </div>
          <a
            href={`${companySiteOrigin}/building/projects/euro-plaza?view=details`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Нийтэлсэн хуудсыг харах
            <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </header>
        <div className={styles.contentArea}>
          <div className={styles.intro}>
            <div>
              <p>{current.description}</p>
              <span>Өөрчлөлтөө хажуугийн харагдацаас шууд шалгаарай.</span>
            </div>
            <span className={styles.draftBadge}>
              {dirty ? "Хадгалаагүй өөрчлөлт" : "Нийтэлсэн хувилбар"}
            </span>
          </div>
          <div
            className={styles.mobileSwitch}
            role="group"
            aria-label="Засах эсвэл урьдчилан харах"
          >
            <button
              type="button"
              aria-pressed={mode === "edit"}
              aria-controls="project-edit-form"
              onClick={() => setMode("edit")}
            >
              <PenLine size={16} aria-hidden="true" />
              Засах
            </button>
            <button
              type="button"
              aria-pressed={mode === "preview"}
              aria-controls={previewId}
              onClick={() => setMode("preview")}
            >
              <Eye size={16} aria-hidden="true" />
              Харах
            </button>
          </div>
          <div className={styles.editGrid} data-mobile-mode={mode}>
            <form
              id="project-edit-form"
              ref={editorRef}
              className={styles.editor}
              tabIndex={-1}
              aria-busy={saving}
              onFocusCapture={(event) => {
                if (panel !== "overview") return;
                const target = event.target.closest<HTMLElement>(
                  "[data-preview-target]",
                )?.dataset.previewTarget;
                if (target) setOverviewPreviewTarget(target);
              }}
              onSubmit={(event) => {
                event.preventDefault();
                void onSave();
              }}
            >
              {issue?.panel === panel && (
                <div
                  className={styles.validation}
                  ref={issueRef}
                  tabIndex={-1}
                  role="alert"
                >
                  <AlertCircle size={18} aria-hidden="true" />
                  <p>{issue.message}</p>
                </div>
              )}
              <fieldset disabled={fields.disabled || saving}>
                <legend className={styles.visuallyHidden}>
                  {current.label} засах
                </legend>
                {panel === "photos" ? (
                  <ProjectPhotoFields
                    {...common}
                    uploadsBusy={uploading}
                    selectedPhotoId={selectedPhotoId}
                    onSelectPhoto={setSelectedPhotoId}
                  />
                ) : (
                  <ProjectInformationFields
                    {...common}
                    uploadsBusy={uploading}
                    panel={panel}
                    selectedSectionId={selectedSectionId}
                    onSelectSection={setSelectedSectionId}
                  />
                )}
              </fieldset>
            </form>
            <aside
              className={styles.preview}
              id={previewId}
              aria-labelledby={`${previewId}-title`}
            >
              <header>
                <div>
                  <Eye size={17} aria-hidden="true" />
                  <strong id={`${previewId}-title`}>Урьдчилсан харагдац</strong>
                </div>
                <span>Шууд шинэчлэгдэнэ</span>
              </header>
              <div
                ref={previewBodyRef}
                className={styles.previewBody}
                tabIndex={0}
                role="region"
                aria-label={`${current.label} — нийтэд харагдах хувилбар`}
              >
                <ProjectEditorPreview
                  content={content}
                  panel={panel}
                  selectedSectionId={selectedSectionId}
                  selectedPhotoId={selectedPhotoId}
                />
              </div>
              <p>Хадгалсны дараа энэ агуулга нийтэд харагдана.</p>
            </aside>
          </div>
        </div>
        <footer className={styles.savebar}>
          <div>
            <strong>
              {uploading
                ? "Зураг оруулж байна…"
                : dirty
                  ? "Таны өөрчлөлт нийтлэгдээгүй байна"
                  : "Бүх өөрчлөлт хадгалагдсан"}
            </strong>
            {updatedAt && !dirty && (
              <p>
                Сүүлд шинэчилсэн: {new Date(updatedAt).toLocaleString("mn-MN")}
              </p>
            )}
            {error && !issue && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            {message && (
              <p className={styles.success} role="status">
                {message}
              </p>
            )}
            {conflict && (
              <button
                type="button"
                className={styles.reload}
                onClick={() => {
                  if (
                    window.confirm(
                      "Хадгалаагүй өөрчлөлтийг орхиод шинэ мэдээлэл ачаалах уу?",
                    )
                  )
                    onReload();
                }}
              >
                Шинэ мэдээлэл ачаалах
              </button>
            )}
          </div>
          <button
            type="button"
            className={styles.publish}
            disabled={!dirty || saving || uploading || conflict}
            onClick={() => void onSave()}
          >
            <Save size={18} aria-hidden="true" />
            {saving ? "Хадгалж байна…" : "Хадгалж нийтлэх"}
          </button>
        </footer>
      </main>
    </div>
  );
}
