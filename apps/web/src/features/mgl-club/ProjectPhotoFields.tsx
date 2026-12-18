"use client";

import { isProjectProgressImage, type ProjectProgressPhoto } from "@mgl/types";
import {
  ArrowDown,
  ArrowUp,
  Camera,
  ImagePlus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { authFetch, resolveApiAssetUrl } from "@/lib/api";
import { companySiteOrigin } from "@/lib/company-site-url";
import type { ProjectEditorFieldsProps } from "./project-editor-types";
import styles from "./project-editor-photos.module.css";

const MAX_PHOTOS = 30;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export interface ProjectPhotoFieldsProps extends ProjectEditorFieldsProps {
  selectedPhotoId: string | null;
  onSelectPhoto: (id: string | null) => void;
  uploadsBusy?: boolean;
}

interface UploadJob {
  id: string;
  controller: AbortController;
  reportBusy: ProjectEditorFieldsProps["onBusy"];
}

function imageSource(url: string): string {
  if (url.startsWith("/api/")) return resolveApiAssetUrl(url);
  if (url.startsWith("/building/")) return `${companySiteOrigin}${url}`;
  return url;
}

export function ProjectPhotoFields({
  content,
  disabled,
  uploadUrl,
  onChange,
  onUpdate,
  onBusy,
  selectedPhotoId,
  onSelectPhoto,
  uploadsBusy = false,
}: ProjectPhotoFieldsProps) {
  const id = useId();
  const addInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const activeJob = useRef<UploadJob | null>(null);
  const mounted = useRef(true);
  const [progress, setProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [error, setError] = useState("");
  const selectedIndex = content.photos.findIndex(
    (photo) => photo.id === selectedPhotoId,
  );
  const selectedPhoto = content.photos[selectedIndex];
  const busy = progress !== null;
  const mutationDisabled = disabled || uploadsBusy || busy;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const job = activeJob.current;
      if (job) {
        activeJob.current = null;
        job.controller.abort();
        job.reportBusy(job.id, false);
      }
    };
  }, []);

  function updatePhoto(
    photoId: string,
    patch: Partial<Pick<ProjectProgressPhoto, "caption" | "takenOn">>,
  ) {
    onUpdate((current) => ({
      ...current,
      photos: current.photos.map((photo) =>
        photo.id === photoId ? { ...photo, ...patch } : photo,
      ),
    }));
  }

  async function upload(
    event: ChangeEvent<HTMLInputElement>,
    replaceId?: string,
  ) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length || mutationDisabled || activeJob.current) return;
    setError("");
    const remaining = MAX_PHOTOS - content.photos.length;
    if (!replaceId && files.length > remaining) {
      setError(
        `Нийт 30 хүртэл зураг оруулна. Одоо ${remaining} зураг нэмж болно.`,
      );
      return;
    }
    if (
      files.some(
        (file) => !IMAGE_TYPES.includes(file.type) || file.size > MAX_FILE_SIZE,
      )
    ) {
      setError(
        "JPG, PNG эсвэл WebP · файл бүр 10 MB хүртэл байх шаардлагатай.",
      );
      return;
    }

    const job: UploadJob = {
      id: `project-photo-upload-${crypto.randomUUID()}`,
      controller: new AbortController(),
      reportBusy: onBusy,
    };
    activeJob.current = job;
    setProgress({ completed: 0, total: files.length });
    job.reportBusy(job.id, true);
    try {
      for (const [index, file] of files.entries()) {
        const body = new FormData();
        body.append("image", file);
        const timeout = setTimeout(() => job.controller.abort(), 60000);
        let imageUrl: string;
        try {
          const response = await authFetch(uploadUrl, {
            method: "POST",
            body,
            signal: job.controller.signal,
          });
          const data: unknown = await response.json();
          if (
            !response.ok ||
            !data ||
            typeof data !== "object" ||
            !("url" in data) ||
            typeof data.url !== "string" ||
            !isProjectProgressImage(data.url)
          ) {
            throw new Error("upload-failed");
          }
          imageUrl = data.url;
        } finally {
          clearTimeout(timeout);
        }
        if (job.controller.signal.aborted || !mounted.current) return;
        const photoId = replaceId ?? crypto.randomUUID();
        onUpdate((current) => ({
          ...current,
          photos: replaceId
            ? current.photos.map((photo) =>
                photo.id === replaceId ? { ...photo, imageUrl } : photo,
              )
            : current.photos.length < MAX_PHOTOS
              ? [
                  ...current.photos,
                  { id: photoId, imageUrl, caption: "", takenOn: "" },
                ]
              : current.photos,
        }));
        onSelectPhoto(photoId);
        setProgress({ completed: index + 1, total: files.length });
      }
    } catch {
      if (mounted.current) {
        setError(
          job.controller.signal.aborted
            ? "Зураг оруулахыг зогсоолоо. Дууссан зургууд хэвээр үлдэнэ. Дахин файл сонгож болно."
            : "Зураг оруулж чадсангүй. Файлаа дахин сонгоод оролдоно уу.",
        );
      }
    } finally {
      if (activeJob.current === job) {
        activeJob.current = null;
        job.reportBusy(job.id, false);
        if (mounted.current) setProgress(null);
      }
    }
  }

  function movePhoto(direction: -1 | 1) {
    if (!selectedPhoto || mutationDisabled) return;
    const photoId = selectedPhoto.id;
    onUpdate((current) => {
      const index = current.photos.findIndex((photo) => photo.id === photoId);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= current.photos.length)
        return current;
      const photos = [...current.photos];
      const photo = photos[index];
      photos.splice(index, 1);
      photos.splice(nextIndex, 0, photo);
      return { ...current, photos };
    });
  }

  function removePhoto() {
    if (!selectedPhoto || mutationDisabled) return;
    const nextPhoto =
      content.photos[selectedIndex + 1] ?? content.photos[selectedIndex - 1];
    onUpdate((current) => ({
      ...current,
      photos: current.photos.filter((photo) => photo.id !== selectedPhoto.id),
    }));
    onSelectPhoto(nextPhoto?.id ?? null);
  }

  return (
    <div className={styles.panel}>
      <div className={styles.intro}>
        <span className={styles.eyebrow}>БОДИТ ҮЙЛ ЯВЦ</span>
        <h2>Бодит зураг</h2>
        <p>Төслийн явцыг бодит зураг, огноо, товч тайлбараар харуулаарай.</p>
      </div>

      <div className={styles.statusFields}>
        <label className={styles.field}>
          Одоогийн явц
          <input
            value={content.statusLabel}
            maxLength={160}
            disabled={disabled}
            placeholder="Жишээ: Барилга угсралтын ажил үргэлжилж байна"
            onChange={(event) => onChange({ statusLabel: event.target.value })}
          />
        </label>
        <label className={styles.field}>
          Гүйцэтгэл / хугацааны мэдээлэл
          <input
            value={content.completionLabel}
            maxLength={160}
            disabled={disabled}
            placeholder="Жишээ: 2027 оны II улирал"
            onChange={(event) =>
              onChange({ completionLabel: event.target.value })
            }
          />
        </label>
      </div>

      <section className={styles.library} aria-labelledby={`${id}-photos`}>
        <header className={styles.libraryHeader}>
          <div>
            <h3 id={`${id}-photos`}>Зургийн цомог</h3>
            <span className={styles.count}>
              {content.photos.length} / 30 зураг
            </span>
          </div>
          {content.photos.length > 0 && (
            <button
              type="button"
              className={styles.addButton}
              disabled={mutationDisabled || content.photos.length >= MAX_PHOTOS}
              onClick={() => addInput.current?.click()}
            >
              <ImagePlus size={16} aria-hidden="true" />+ Бодит зураг нэмэх
            </button>
          )}
        </header>
        <p className={styles.hint} id={`${id}-formats`}>
          JPG, PNG, WebP · зураг бүр 10 MB хүртэл. Олон зураг сонгож болно.
        </p>
        <input
          ref={addInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          hidden
          aria-label="Нэмэх бодит зургуудыг сонгох"
          aria-describedby={`${id}-formats`}
          disabled={mutationDisabled || content.photos.length >= MAX_PHOTOS}
          onChange={(event) => void upload(event)}
        />
        <input
          ref={replaceInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          aria-label="Сонгосон зургийг солих файл"
          disabled={mutationDisabled || !selectedPhoto}
          onChange={(event) => {
            if (selectedPhoto) void upload(event, selectedPhoto.id);
          }}
        />

        {content.photos.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyIcon}>
              <Camera size={26} aria-hidden="true" />
            </span>
            <h4>Төслийн бодит зургаа нэмээрэй</h4>
            <p>
              Оруулсан зураг баруун талын урьдчилсан харагдацад шууд харагдана.
            </p>
            <button
              type="button"
              className={styles.addButton}
              disabled={mutationDisabled}
              onClick={() => addInput.current?.click()}
            >
              <ImagePlus size={17} aria-hidden="true" />+ Бодит зураг нэмэх
            </button>
          </div>
        ) : (
          <div
            className={styles.thumbnails}
            aria-label="Оруулсан бодит зургууд"
          >
            {content.photos.map((photo, index) => (
              <button
                key={photo.id}
                type="button"
                className={`${styles.thumbnail} ${photo.id === selectedPhotoId ? styles.selected : ""}`}
                aria-pressed={photo.id === selectedPhotoId}
                aria-label={`${index + 1}-р зураг: ${photo.caption || "Тайлбаргүй зураг"}`}
                disabled={disabled}
                onClick={() => onSelectPhoto(photo.id)}
              >
                <Image
                  src={imageSource(photo.imageUrl)}
                  alt=""
                  width={160}
                  height={120}
                  unoptimized
                />
                <span className={styles.photoNumber}>{index + 1}</span>
              </button>
            ))}
          </div>
        )}

        {progress && (
          <div className={styles.uploadStatus}>
            <p role="status" aria-live="polite">
              Зураг оруулж байна… {progress.completed} / {progress.total}
            </p>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => activeJob.current?.controller.abort()}
            >
              <X size={15} aria-hidden="true" /> Зогсоох
            </button>
          </div>
        )}
        {error && (
          <div className={styles.error}>
            <p role="alert">{error}</p>
            <button
              type="button"
              className={styles.textButton}
              disabled={mutationDisabled}
              onClick={() => {
                setError("");
                if (selectedPhoto && content.photos.length >= MAX_PHOTOS)
                  replaceInput.current?.click();
                else addInput.current?.click();
              }}
            >
              <RefreshCw size={14} aria-hidden="true" /> Файл дахин сонгох
            </button>
          </div>
        )}
      </section>

      {selectedPhoto ? (
        <section className={styles.details} aria-labelledby={`${id}-selected`}>
          <div className={styles.detailHeader}>
            <h3 id={`${id}-selected`}>Зураг {selectedIndex + 1}</h3>
            <button
              type="button"
              className={styles.textButton}
              disabled={mutationDisabled}
              onClick={() => replaceInput.current?.click()}
            >
              <RefreshCw size={14} aria-hidden="true" /> Зураг солих
            </button>
          </div>
          <label className={styles.field}>
            Зургийн тайлбар
            <textarea
              rows={3}
              maxLength={200}
              value={selectedPhoto.caption}
              placeholder="Энэ зурагт юу харагдаж байна вэ?"
              disabled={disabled}
              onChange={(event) =>
                updatePhoto(selectedPhoto.id, { caption: event.target.value })
              }
            />
            <span className={styles.characterCount}>
              {selectedPhoto.caption.length} / 200
            </span>
          </label>
          <label className={styles.field}>
            Зураг авсан огноо{" "}
            <span className={styles.optional}>Заавал биш</span>
            <input
              type="date"
              value={selectedPhoto.takenOn}
              disabled={disabled}
              onChange={(event) =>
                updatePhoto(selectedPhoto.id, { takenOn: event.target.value })
              }
            />
          </label>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={mutationDisabled || selectedIndex === 0}
              onClick={() => movePhoto(-1)}
            >
              <ArrowUp size={15} aria-hidden="true" /> Дээш
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={
                mutationDisabled || selectedIndex === content.photos.length - 1
              }
              onClick={() => movePhoto(1)}
            >
              <ArrowDown size={15} aria-hidden="true" /> Доош
            </button>
            <button
              type="button"
              className={styles.removeButton}
              disabled={mutationDisabled}
              onClick={removePhoto}
            >
              <Trash2 size={15} aria-hidden="true" /> Зураг хасах
            </button>
          </div>
        </section>
      ) : content.photos.length > 0 ? (
        <p className={styles.selectionHint}>
          Тайлбар, огноог нь засахын тулд дээрх зургаас сонгоно уу.
        </p>
      ) : null}
    </div>
  );
}
