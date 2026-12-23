import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { IntroBrand } from "./IntroBrand";

export function IntroHeader() {
  return (
    <header className="intro-header">
      <IntroBrand />
      <nav aria-label="Үндсэн цэс">
        <Link href="/office">Ажлын орчин</Link>
        <a href="#services">Үйлчилгээнүүд</a>
        <a href="#teams">Хэнд зориулсан бэ?</a>
        <Link href="/building">Барилгын төслүүд</Link>
        <a href="#contact">Холбогдох</a>
      </nav>
      <div className="intro-header-actions">
        <Link href="/attendance" className="intro-button intro-button-small">
          Цаг бүртгэл <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
        <a
          href="https://mglbusiness.mn/officemail"
          className="intro-button intro-button-small intro-button-secondary"
        >
          Office Mail <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </div>
    </header>
  );
}
