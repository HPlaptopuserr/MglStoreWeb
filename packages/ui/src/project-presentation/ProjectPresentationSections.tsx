import { ArrowUpRight } from "lucide-react";
import { resolveProjectImageUrl } from "./assets";
import type {
  ProjectPresentationAboutProps,
  ProjectPresentationFactsProps,
  ProjectPresentationPlanHeaderProps,
  ProjectPresentationSectionProps,
} from "./types";
import styles from "./project-presentation.module.css";

export function ProjectPresentationFacts({
  facts,
}: ProjectPresentationFactsProps) {
  if (!facts.length) return null;
  return (
    <div className={styles.frame}>
      <section className={styles.facts} aria-label="Төслийн гол үзүүлэлтүүд">
        <dl className={styles.factsGrid}>
          {facts.map((fact) => (
            <div className={styles.fact} key={fact.id}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export function ProjectPresentationAbout({
  content,
  assets,
  introductionHref,
  id,
}: ProjectPresentationAboutProps) {
  if (!content.description && !content.aboutImageUrl) return null;
  return (
    <div className={styles.frame}>
      <section
        id={id}
        className={`${styles.section} ${content.aboutImageUrl ? styles.editorial : ""}`}
      >
        <div className={styles.sectionCopy}>
          <p className={styles.eyebrow}>ТӨСЛИЙН ТУХАЙ</p>
          <h2>{content.title}</h2>
          {content.description && (
            <p className={styles.body}>{content.description}</p>
          )}
          {introductionHref && (
            <a className={styles.textLink} href={introductionHref}>
              MGL MALL танилцуулга <ArrowUpRight size={17} aria-hidden="true" />
            </a>
          )}
        </div>
        {content.aboutImageUrl && (
          <figure className={styles.editorialFigure}>
            <img
              src={resolveProjectImageUrl(content.aboutImageUrl, assets)}
              alt={`${content.title} — төслийн танилцуулгын зураг`}
              width={1170}
              height={847}
              loading="lazy"
            />
            <figcaption>Төслийн танилцуулгын зураг</figcaption>
          </figure>
        )}
      </section>
    </div>
  );
}

export function ProjectPresentationSection({
  section,
  assets,
  index,
  id,
}: ProjectPresentationSectionProps) {
  return (
    <div className={styles.frame}>
      <section
        id={id}
        className={`${styles.section} ${styles.contentSection} ${section.imageUrl ? styles.editorial : ""}`}
      >
        <div className={styles.sectionCopy}>
          {index !== undefined && (
            <p className={styles.sectionNumber}>
              {String(index + 1).padStart(2, "0")}
            </p>
          )}
          <h2>{section.title}</h2>
          {section.body && <p className={styles.body}>{section.body}</p>}
        </div>
        {section.imageUrl && (
          <figure className={styles.editorialFigure}>
            <img
              src={resolveProjectImageUrl(section.imageUrl, assets)}
              alt={section.caption || section.title}
              width={1170}
              height={847}
              loading="lazy"
            />
            {section.caption && <figcaption>{section.caption}</figcaption>}
          </figure>
        )}
      </section>
    </div>
  );
}

export function ProjectPresentationPlanHeader({
  content,
}: ProjectPresentationPlanHeaderProps) {
  return (
    <div className={`${styles.frame} ${styles.planFrame}`}>
      <div className={styles.planHeader}>
        <div>
          <p className={styles.eyebrow}>ЕРӨНХИЙ ТӨЛӨВЛӨЛТ</p>
          <h2>{content.masterplanTitle}</h2>
        </div>
        {content.masterplanDescription && (
          <p className={styles.body}>{content.masterplanDescription}</p>
        )}
      </div>
    </div>
  );
}
