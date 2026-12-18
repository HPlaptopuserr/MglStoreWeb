"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import styles from "./project-introduction.module.css";
const titles = [
  "MGL PLAZA доторх MGL MALL",
  "Эхний 30 хоногийн төсөөлөл",
  "Ойр орчмын зах зээл",
  "Зочлолын тооцоо",
  "2032 оны хувилбар",
];
export function ProjectIntroduction() {
  const [page, setPage] = useState(1),
    [zoom, setZoom] = useState(false);
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/building/projects/euro-plaza">← MGL Plaza</Link>
        <strong>MGL MALL · Танилцуулга</strong>
        <a
          href="/mgl-mall/MGL-MALL-Khoroolol.pdf"
          target="_blank"
          rel="noopener noreferrer"
        >
          PDF файл нээх ↗
        </a>
      </header>
      <div className={styles.heading}>
        <p>3-Р ХОРООЛОЛ · MGL PLAZA ДОТОРХ MGL MALL</p>
        <h1>{titles[page - 1]}</h1>
        <span>
          Эх PDF танилцуулга · {page} / {titles.length}
        </span>
      </div>
      <div className={styles.toolbar}>
        <label>
          Хуудас
          <select
            value={page}
            onChange={(event) => setPage(Number(event.target.value))}
          >
            {titles.map((title, index) => (
              <option key={title} value={index + 1}>
                {index + 1}. {title}
              </option>
            ))}
          </select>
        </label>
        <button aria-pressed={zoom} onClick={() => setZoom((value) => !value)}>
          {zoom ? "Дэлгэцэд багтаах" : "Томруулж унших"}
        </button>
      </div>
      <div
        className={`${styles.viewer} ${zoom ? styles.zoom : ""}`}
        tabIndex={0}
        aria-label="PDF танилцуулгын хуудас"
      >
        <Image
          key={page}
          src={`/mgl-mall/khoroolol/page-${page}.png`}
          width={1600}
          height={900}
          alt={`${page}-р хуудас: ${titles[page - 1]}. Дэлгэрэнгүйг эх PDF файлаас уншина уу.`}
          sizes="100vw"
          priority={page === 1}
        />
      </div>
      <nav className={styles.navigation} aria-label="Танилцуулгын хуудас">
        <button
          disabled={page === 1}
          onClick={() => setPage((value) => value - 1)}
        >
          ← Өмнөх
        </button>
        <span aria-live="polite">
          {page} / {titles.length}
        </span>
        {page < titles.length ? (
          <button onClick={() => setPage((value) => value + 1)}>
            Дараах →
          </button>
        ) : (
          <Link href="/building/projects/euro-plaza?view=details#progress">
            Бодит үйл явц →
          </Link>
        )}
      </nav>
      <p className={styles.note}>
        Танилцуулгад төлөвлөлт, тооцооллын төсөөлөл орсон. Бодит явцын зураг,
        шинэчилсэн мэдээллийг доорх хэсгээс үзээрэй.
      </p>
      <Link
        className={styles.cta}
        href="/building/projects/euro-plaza?view=details#progress"
      >
        Бодит үйл явц ↗
      </Link>
    </main>
  );
}
