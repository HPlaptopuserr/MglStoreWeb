import { ArrowUpRight, MapPin, Phone } from "lucide-react";
import type { ProjectPresentationContactProps } from "./types";
import styles from "./project-presentation.module.css";

export function ProjectPresentationContact({
  content,
  introductionHref,
  id,
  interactive = true,
}: ProjectPresentationContactProps) {
  const phone = content.contactPhone.replace(/[^+\d]/g, "");
  return (
    <div className={`${styles.frame} ${styles.contactFrame}`}>
      <section id={id} className={styles.contact}>
        <div>
          <p className={styles.eyebrow}>ХОЛБОО БАРИХ</p>
          <h2>{content.title}</h2>
          {content.address && (
            <p className={styles.contactLocation}>
              <MapPin size={17} aria-hidden="true" /> {content.address}
            </p>
          )}
        </div>
        {(phone || introductionHref) && (
          <div className={styles.contactActions}>
            {phone && interactive && (
              <a className={styles.button} href={`tel:${phone}`}>
                <Phone size={18} aria-hidden="true" /> {content.contactPhone}
              </a>
            )}
            {phone && !interactive && (
              <span className={styles.button}>
                <Phone size={18} aria-hidden="true" /> {content.contactPhone}
              </span>
            )}
            {introductionHref && (
              <a className={styles.heroLink} href={introductionHref}>
                MGL MALL танилцуулга{" "}
                <ArrowUpRight size={17} aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
