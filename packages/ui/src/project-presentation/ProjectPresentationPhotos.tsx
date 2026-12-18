import { ArrowUpRight, Camera } from "lucide-react";
import { resolveProjectImageUrl } from "./assets";
import { ProjectPhotoGallery } from "./ProjectPhotoGallery";
import type { ProjectPresentationPhotosProps } from "./types";
import styles from "./project-presentation.module.css";

function updatedDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("mn-MN", {
        timeZone: "Asia/Ulaanbaatar",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date)
    : value;
}

export function ProjectPresentationPhotos({
  content,
  assets,
  updatedAt,
  unavailable = false,
  uploadHref,
  id,
  interactive = true,
}: ProjectPresentationPhotosProps) {
  return (
    <div className={styles.frame}>
      <section id={id} className={`${styles.section} ${styles.progress}`}>
        <div className={styles.progressHeading}>
          <div>
            <p className={styles.eyebrow}>ТӨСЛИЙН МЭДЭЭЛЭЛ</p>
            <h2>Бодит үйл явц</h2>
          </div>
        </div>
        {(content.statusLabel || content.completionLabel) && (
          <div className={styles.status}>
            {content.statusLabel && <p>{content.statusLabel}</p>}
            {content.completionLabel && <p>{content.completionLabel}</p>}
          </div>
        )}
        {unavailable ? (
          <p role="alert" className={styles.empty}>
            Шинэчилсэн мэдээллийг ачаалж чадсангүй. Түр хүлээгээд хуудсаа дахин
            ачаална уу.
          </p>
        ) : content.photos.length ? (
          <ProjectPhotoGallery
            photos={content.photos.map((photo) => ({
              ...photo,
              imageUrl: resolveProjectImageUrl(photo.imageUrl, assets),
            }))}
            interactive={interactive}
          />
        ) : (
          <div className={styles.empty}>
            <Camera size={28} strokeWidth={1.4} aria-hidden="true" />
            <p>Төслийн бодит явцын зураг хараахан нэмэгдээгүй байна.</p>
            {uploadHref && (
              <a className={styles.textLink} href={uploadHref}>
                Бодит зураг нэмэх <ArrowUpRight size={17} aria-hidden="true" />
              </a>
            )}
          </div>
        )}
        {!unavailable && updatedAt && (
          <p className={styles.updated}>
            Шинэчилсэн:{" "}
            <time dateTime={updatedAt}>{updatedDate(updatedAt)}</time>
          </p>
        )}
      </section>
    </div>
  );
}
