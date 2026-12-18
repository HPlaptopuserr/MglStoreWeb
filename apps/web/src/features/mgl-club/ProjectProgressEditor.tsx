"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { companySiteOrigin } from "@/lib/company-site-url";
import { ProjectEditorWorkspace } from "./ProjectEditorWorkspace";
import {
  useProjectProgressEditor,
  projectProgressEndpoint,
} from "./useProjectProgressEditor";
import type { ProjectEditorPanel } from "./project-editor-types";
import styles from "./project-progress.module.css";
const AuthDialog = dynamic(() => import("./profile/ClubAuthDialog"), {
  ssr: false,
});
export function ProjectProgressEditor({
  initialPanel = "overview",
}: {
  initialPanel?: ProjectEditorPanel;
}) {
  const editor = useProjectProgressEditor();
  const [authOpen, setAuthOpen] = useState(false);
  if (editor.user && editor.phase === "ready" && editor.draft && editor.state)
    return (
      <ProjectEditorWorkspace
        content={editor.draft}
        initialPanel={initialPanel}
        disabled={editor.saving}
        uploadUrl={`${projectProgressEndpoint}/images`}
        onChange={editor.change}
        onUpdate={editor.updateContent}
        onBusy={editor.setUploadBusy}
        dirty={editor.dirty}
        saving={editor.saving}
        uploading={editor.uploads.size > 0}
        error={editor.error}
        message={editor.message}
        conflict={editor.conflict}
        issue={editor.issue}
        updatedAt={editor.state.updatedAt}
        onSave={editor.save}
        onReload={editor.reload}
      />
    );
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <a href="/mgl-club/profile">← Миний клуб</a>
          <h1>MGL Plaza · Танилцуулга удирдах</h1>
          <p>Сайтын хэсгүүдээ засаж, өөрчлөлтөө хажууд нь шууд хараарай.</p>
        </div>
        <a
          className={styles.preview}
          href={`${companySiteOrigin}/building/projects/euro-plaza?view=details`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Нийтэлсэн хуудсыг харах ↗
        </a>
      </header>
      {editor.authLoading ? (
        <p role="status">Нэвтрэлт шалгаж байна…</p>
      ) : !editor.user ? (
        <section className={styles.card}>
          <h2>Төслийн эзэмшигчээр нэвтрэх</h2>
          <p>
            95114691 утасны дугаартай MGL хэрэглэгчээр нэвтэрч танилцуулгаа
            засна.
          </p>
          <button onClick={() => setAuthOpen(true)}>Нэвтрэх</button>
        </section>
      ) : editor.phase === "loading" ? (
        <p role="status">Мэдээлэл болон засах эрхийг шалгаж байна…</p>
      ) : editor.phase === "error" ? (
        <section className={styles.card}>
          <p role="alert">{editor.error}</p>
          <button onClick={editor.reload}>Дахин оролдох</button>
        </section>
      ) : (
        <section className={styles.card}>
          <h2>
            {editor.phase === "expired"
              ? "Дахин нэвтрэнэ үү"
              : "Энэ төслийг засах эрхгүй байна"}
          </h2>
          <p>Төслийн эзэмшигч 95114691 хэрэглэгчээр нэвтэрнэ үү.</p>
          <button
            onClick={() => {
              editor.logout();
              setAuthOpen(true);
            }}
          >
            Нэвтрэх хэрэглэгч солих
          </button>
        </section>
      )}
      {authOpen && !editor.user && (
        <AuthDialog onClose={() => setAuthOpen(false)} />
      )}
    </main>
  );
}
