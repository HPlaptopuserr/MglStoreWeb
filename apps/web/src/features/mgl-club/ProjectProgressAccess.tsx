"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { API, authFetch } from "@/lib/api";
import styles from "./project-progress.module.css";
export function ProjectProgressAccess() {
  const { user } = useAuth();
  const [owner, setOwner] = useState<string | null>(null);
  const id = user?.id;
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    void authFetch(`${API}/building/reference-projects/mine`, {
      signal: abort.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) return;
        const data: unknown = await response.json();
        if (
          data &&
          typeof data === "object" &&
          "projects" in data &&
          Array.isArray(data.projects) &&
          data.projects.some(
            (row: unknown) =>
              row &&
              typeof row === "object" &&
              "slug" in row &&
              row.slug === "euro-plaza",
          )
        )
          setOwner(id);
      })
      .catch(() => {});
    return () => abort.abort();
  }, [id]);
  return id && owner === id ? (
    <section className={styles.card}>
      <p className={styles.eyebrow}>МИНИЙ ТӨСӨЛ · ЭЗЭМШИГЧ</p>
      <h2>MGL Plaza</h2>
      <Link href="/mgl-club/projects/euro-plaza">
        Сайтын хэсгүүдийг засах →
      </Link>
      <p>
        <Link href="/mgl-club/projects/euro-plaza?panel=photos">
          Бодит зураг нэмэх →
        </Link>
      </p>
    </section>
  ) : null;
}
