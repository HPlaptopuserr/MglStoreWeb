"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2, X } from "lucide-react";
import type { ProjectProgressPhoto } from "@mgl/types";
import styles from "./project-presentation.module.css";

interface ProjectPhotoGalleryProps {
  photos: readonly ProjectProgressPhoto[];
  interactive: boolean;
}

export function ProjectPhotoGallery({
  photos,
  interactive,
}: ProjectPhotoGalleryProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const activePhoto = activeIndex === null ? undefined : photos[activeIndex];
  const isOpen = Boolean(activePhoto);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    else if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = previousOverflow;
    };
  }, [isOpen]);

  function movePhoto(direction: -1 | 1) {
    setActiveIndex((index) =>
      index === null || photos.length === 0
        ? null
        : (index + direction + photos.length) % photos.length,
    );
  }

  return (
    <>
      <div className={styles.gallery}>
        {photos.map((photo, index) => {
          const image = (
            <img
              src={photo.imageUrl}
              alt={photo.caption || "Төслийн бодит үйл явцын зураг"}
              width={1200}
              height={900}
              loading="lazy"
            />
          );
          return (
            <figure className={styles.photo} key={photo.id}>
              {interactive ? (
                <button
                  type="button"
                  className={styles.photoMedia}
                  onClick={() => setActiveIndex(index)}
                  aria-label={`${photo.caption || `${index + 1}-р бодит зураг`} — бүтнээр харах`}
                  aria-haspopup="dialog"
                >
                  {image}
                  <span className={styles.photoExpand} aria-hidden="true">
                    <Maximize2 size={17} />
                  </span>
                </button>
              ) : (
                <div className={styles.photoMedia}>{image}</div>
              )}
              {(photo.caption || photo.takenOn) && (
                <figcaption>
                  {photo.caption && <span>{photo.caption}</span>}
                  {photo.takenOn && (
                    <time dateTime={photo.takenOn}>{photo.takenOn}</time>
                  )}
                </figcaption>
              )}
            </figure>
          );
        })}
      </div>
      {interactive && (
        <dialog
          ref={dialogRef}
          className={styles.lightbox}
          aria-labelledby={titleId}
          onClose={() => setActiveIndex(null)}
          onKeyDown={(event) => {
            if (photos.length < 2) return;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              movePhoto(event.key === "ArrowLeft" ? -1 : 1);
            }
          }}
        >
          <header className={styles.lightboxHeader}>
            <p id={titleId}>
              Бодит үйл явц
              <span aria-live="polite">
                {activeIndex === null ? 0 : activeIndex + 1} / {photos.length}
              </span>
            </p>
            <button
              className={styles.lightboxClose}
              type="button"
              onClick={() => dialogRef.current?.close()}
            >
              <X size={21} aria-hidden="true" /> Хаах
            </button>
          </header>
          <div className={styles.lightboxStage}>
            {activePhoto && (
              <img
                src={activePhoto.imageUrl}
                alt={activePhoto.caption || "Төслийн бодит үйл явцын зураг"}
                className={styles.lightboxImage}
              />
            )}
            {photos.length > 1 && (
              <>
                <button
                  className={`${styles.lightboxArrow} ${styles.lightboxPrevious}`}
                  type="button"
                  aria-label="Өмнөх зураг"
                  onClick={() => movePhoto(-1)}
                >
                  <ChevronLeft size={26} aria-hidden="true" />
                </button>
                <button
                  className={`${styles.lightboxArrow} ${styles.lightboxNext}`}
                  type="button"
                  aria-label="Дараах зураг"
                  onClick={() => movePhoto(1)}
                >
                  <ChevronRight size={26} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
          {activePhoto && (activePhoto.caption || activePhoto.takenOn) && (
            <div className={styles.lightboxCaption}>
              {activePhoto.caption && <p>{activePhoto.caption}</p>}
              {activePhoto.takenOn && (
                <time dateTime={activePhoto.takenOn}>
                  {activePhoto.takenOn}
                </time>
              )}
            </div>
          )}
        </dialog>
      )}
    </>
  );
}
