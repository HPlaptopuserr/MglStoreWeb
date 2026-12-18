"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  FileText,
  Maximize2,
} from "lucide-react";
import styles from "./project-introduction.module.css";

const pdfTitles = [
  "MGL PLAZA доторх MGL MALL",
  "Эхний 30 хоногийн төсөөлөл",
  "Ойр орчмын зах зээл",
  "Зочлолын тооцоо",
  "2032 оны хувилбар",
];
const pages = [
  {
    title: "MGL MALL · Бүх давхар ажиллах үеийн төсөөлөл",
    image: "/mgl-mall/khoroolol/full-operation-forecast.jpg",
    source: "Шинэ танилцуулгын зураг",
    alt: "MGL MALL — Улаанбаатар, 3-р хороолол. B1, 1–4-р давхар, 5,000 м² худалдааны төвийн төлөвлөлт ба бүх давхар ажиллах үеийн тооцооллын төсөөлөл.",
  },
  ...pdfTitles.map((title, index) => ({
    title,
    image: `/mgl-mall/khoroolol/page-${index + 1}.png`,
    source: "Эх PDF танилцуулга",
    alt: `Эх PDF-ийн ${index + 1}-р хуудас: ${title}.`,
  })),
];
export function ProjectIntroduction() {
  const [page, setPage] = useState(0);
  const selected = pages[page];
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link
          className={styles.back}
          href="/building/projects/euro-plaza"
          aria-label="MGL Plaza төслийн хуудас руу буцах"
        >
          <ArrowLeft size={18} />
          <span>MGL Plaza</span>
        </Link>
        <div className={styles.heading}>
          <span>MGL MALL · ТАНИЛЦУУЛГА</span>
          <h1>{selected.title}</h1>
        </div>
        <a
          className={styles.source}
          href="/mgl-mall/MGL-MALL-Khoroolol.pdf"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Эх PDF танилцуулгын 5 хуудсыг шинэ табд нээх"
        >
          <FileText size={17} />
          <span>Эх PDF (5)</span>
          <ArrowUpRight size={14} />
        </a>
      </header>
      <div className={styles.toolbar}>
        <label>
          <span>Хуудас</span>
          <select
            value={page}
            onChange={(event) => setPage(Number(event.target.value))}
          >
            {pages.map((item, index) => (
              <option key={item.image} value={index}>
                {index + 1}. {item.title}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.actions}>
          <a
            href={selected.image}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Сонгосон зургийг бүтнээр шинэ табд нээх"
          >
            <Maximize2 size={16} />
            <span>Зургийг нээх</span>
          </a>
          <Link href="/building/projects/euro-plaza?view=details#progress">
            Бодит үйл явц
            <ArrowUpRight size={15} />
          </Link>
        </div>
      </div>
      <div className={styles.viewer} aria-label="Танилцуулгын хуудас">
        <Image
          key={selected.image}
          src={selected.image}
          alt={selected.alt}
          fill
          sizes="100vw"
          priority={page === 0}
        />
      </div>
      <footer className={styles.footer}>
        <p>
          {selected.source}
          <span> · Тооцооллын төсөөлөл</span>
        </p>
        <nav className={styles.navigation} aria-label="Танилцуулгын хуудас">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((value) => value - 1)}
          >
            <ArrowLeft size={16} />
            <span>Өмнөх</span>
          </button>
          <span className={styles.count} aria-live="polite">
            {page + 1} / {pages.length}
          </span>
          {page < pages.length - 1 ? (
            <button type="button" onClick={() => setPage((value) => value + 1)}>
              <span>Дараах</span>
              <ArrowRight size={16} />
            </button>
          ) : (
            <Link href="/building/projects/euro-plaza?view=details#progress">
              Бодит үйл явц
              <ArrowRight size={16} />
            </Link>
          )}
        </nav>
      </footer>
    </main>
  );
}
