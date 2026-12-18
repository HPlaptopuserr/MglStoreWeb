import { ArrowDown, ArrowUpRight, MapPin } from "lucide-react";
import { resolveProjectImageUrl } from "./assets";
import type { ProjectPresentationHeroProps } from "./types";
import styles from "./project-presentation.module.css";

export function ProjectPresentationHero({
  content,
  assets,
  chooseHref,
  detailsHref,
  eyebrow = "MGL RESIDENCES & MALL",
}: ProjectPresentationHeroProps) {
  return (
    <div className={`${styles.frame} ${styles.heroFrame}`}>
      <section
        className={`${styles.hero} ${content.heroImageUrl ? styles.heroWithImage : ""}`}
      >
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>{eyebrow}</p>
          <h1>{content.title}</h1>
          {content.summary && (
            <p className={styles.heroSummary}>{content.summary}</p>
          )}
          {(chooseHref || detailsHref) && (
            <div className={styles.actions}>
              {chooseHref && (
                <a className={styles.button} href={chooseHref}>
                  Байр сонгох <ArrowUpRight size={18} aria-hidden="true" />
                </a>
              )}
              {detailsHref && (
                <a className={styles.heroLink} href={detailsHref}>
                  Төслийн тухай
                  {detailsHref.startsWith("#") ? (
                    <ArrowDown size={16} aria-hidden="true" />
                  ) : (
                    <ArrowUpRight size={16} aria-hidden="true" />
                  )}
                </a>
              )}
            </div>
          )}
          {content.address && (
            <p className={styles.heroLocation}>
              <MapPin size={16} aria-hidden="true" /> {content.address}
            </p>
          )}
        </div>
        {content.heroImageUrl && (
          <figure className={styles.heroVisual}>
            <img
              src={resolveProjectImageUrl(content.heroImageUrl, assets)}
              alt={`${content.title} — төслийн дүрслэл`}
              width={1671}
              height={941}
              fetchPriority="high"
            />
            <figcaption>Төслийн дүрслэл</figcaption>
          </figure>
        )}
      </section>
    </div>
  );
}
