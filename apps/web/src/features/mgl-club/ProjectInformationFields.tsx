"use client";

import { useState, type ChangeEvent } from "react";
import { ArrowDown, ArrowUp, FileText, Plus, Trash2 } from "lucide-react";
import type { ProjectInfoSection } from "@mgl/types";
import type {
  ProjectEditorFieldsProps,
  ProjectEditorPanel,
} from "./project-editor-types";
import { ProjectEditorImageField } from "./ProjectEditorImageField";
import styles from "./project-editor-fields.module.css";

interface ProjectInformationFieldsProps extends ProjectEditorFieldsProps {
  panel: Exclude<ProjectEditorPanel, "photos">;
  selectedSectionId: string | null;
  onSelectSection: (id: string | null) => void;
  uploadsBusy?: boolean;
}

type TextFieldKey =
  | "title"
  | "summary"
  | "description"
  | "address"
  | "contactPhone"
  | "masterplanTitle"
  | "masterplanDescription";

export function ProjectInformationFields({
  panel,
  content,
  disabled,
  uploadUrl,
  onChange,
  onUpdate,
  onBusy,
  selectedSectionId,
  onSelectSection,
  uploadsBusy = false,
}: ProjectInformationFieldsProps) {
  const [uploadIds, setUploadIds] = useState<Set<string>>(new Set());
  const structureDisabled = disabled || uploadsBusy || uploadIds.size > 0;
  const selectedSection =
    content.sections.find((section) => section.id === selectedSectionId) ??
    content.sections[0];
  const selectedIndex = selectedSection
    ? content.sections.findIndex((section) => section.id === selectedSection.id)
    : -1;

  function trackBusy(id: string, busy: boolean) {
    setUploadIds((previous) => {
      const next = new Set(previous);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
    onBusy(id, busy);
  }

  function textField(
    key: TextFieldKey,
    label: string,
    maxLength: number,
    options: { rows?: number; placeholder?: string; help?: string } = {},
  ) {
    const props = {
      value: content[key],
      maxLength,
      placeholder: options.placeholder,
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        onChange({ [key]: event.currentTarget.value }),
    };
    return (
      <label className={styles.field}>
        <span>{label}</span>
        {options.rows ? (
          <textarea {...props} rows={options.rows} />
        ) : (
          <input {...props} />
        )}
        {options.help && <small>{options.help}</small>}
      </label>
    );
  }

  function updateSection(id: string, patch: Partial<ProjectInfoSection>) {
    onUpdate((current) => ({
      ...current,
      sections: current.sections.map((section) =>
        section.id === id ? { ...section, ...patch } : section,
      ),
    }));
  }

  function addSection() {
    if (structureDisabled || content.sections.length >= 30) return;
    const id = crypto.randomUUID();
    onUpdate((current) => ({
      ...current,
      sections: [
        ...current.sections,
        { id, title: "", body: "", imageUrl: "", caption: "" },
      ],
    }));
    onSelectSection(id);
  }

  function removeSection(id: string) {
    if (structureDisabled) return;
    const remaining = content.sections.filter((section) => section.id !== id);
    const next = remaining[Math.min(selectedIndex, remaining.length - 1)];
    onUpdate((current) => ({
      ...current,
      sections: current.sections.filter((section) => section.id !== id),
    }));
    onSelectSection(next?.id ?? null);
  }

  function moveSection(direction: -1 | 1) {
    if (!selectedSection || structureDisabled) return;
    const id = selectedSection.id;
    onUpdate((current) => {
      const index = current.sections.findIndex((section) => section.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.sections.length)
        return current;
      const sections = [...current.sections];
      [sections[index], sections[target]] = [sections[target], sections[index]];
      return { ...current, sections };
    });
  }

  return (
    <fieldset className={styles.fields} disabled={disabled}>
      {panel === "overview" && (
        <div className={styles.stack}>
          <div className={styles.group} data-preview-target="hero">
            <div className={styles.groupHeading}>
              <h3>Нүүр хэсгийн мэдээлэл</h3>
              <p>Өөрчлөлтөө хажуугийн харагдацаас шууд харна.</p>
            </div>
            {textField("title", "Төслийн нэр", 120, {
              placeholder: "MGL Plaza",
            })}
            {textField("summary", "Нүүрний товч тайлбар", 300, {
              rows: 3,
              help: "Нэрийн доор харагдах товч мэдээлэл.",
            })}
            {textField("address", "Байршил", 300)}
            <div data-preview-target="contact">
              {textField("contactPhone", "Холбоо барих утас", 60)}
            </div>
          </div>
          <div className={styles.group} data-preview-target="hero">
            <div className={styles.groupHeading}>
              <h3>Нүүрний зураг</h3>
              <p>Төслийн танилцуулгын эхэнд харагдана.</p>
            </div>
            <ProjectEditorImageField
              id="hero"
              url={content.heroImageUrl}
              caption="Төслийн нүүрний зураг"
              uploadUrl={uploadUrl}
              disabled={disabled}
              onBusy={trackBusy}
              captionEditable={false}
              onChange={(patch) => {
                if (patch.imageUrl !== undefined)
                  onChange({ heroImageUrl: patch.imageUrl });
              }}
            />
          </div>
          <div className={styles.group} data-preview-target="about">
            <div className={styles.groupHeading}>
              <h3>Төслийн тухай</h3>
              <p>Төслийн дэлгэрэнгүй танилцуулга.</p>
            </div>
            {textField("description", "Төслийн тайлбар", 6000, { rows: 7 })}
            <ProjectEditorImageField
              id="about"
              url={content.aboutImageUrl}
              caption="Төслийн тухай зураг"
              uploadUrl={uploadUrl}
              disabled={disabled}
              onBusy={trackBusy}
              captionEditable={false}
              onChange={(patch) => {
                if (patch.imageUrl !== undefined)
                  onChange({ aboutImageUrl: patch.imageUrl });
              }}
            />
          </div>
        </div>
      )}

      {panel === "facts" && (
        <div className={styles.stack}>
          <div className={styles.groupHeading}>
            <h3>Гол үзүүлэлтүүд</h3>
            <p>
              Тоо болон тайлбарыг хосоор нь оруулна. {content.facts.length}/12
            </p>
          </div>
          {content.facts.length === 0 && (
            <div className={styles.empty}>
              <FileText size={24} aria-hidden="true" />
              <h4>Үзүүлэлт нэмээгүй байна</h4>
              <p>Давхар, талбай зэрэг төслийн гол тоон мэдээллээ нэмээрэй.</p>
            </div>
          )}
          {content.facts.map((fact, index) => (
            <div className={styles.factRow} key={fact.id}>
              <span className={styles.order}>{index + 1}</span>
              <div className={styles.factFields}>
                <label className={styles.field}>
                  <span>Үзүүлэлт {index + 1}</span>
                  <input
                    maxLength={100}
                    value={fact.value}
                    placeholder="Жишээ: 16"
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      onUpdate((current) => ({
                        ...current,
                        facts: current.facts.map((item) =>
                          item.id === fact.id ? { ...item, value } : item,
                        ),
                      }));
                    }}
                  />
                </label>
                <label className={styles.field}>
                  <span>Тайлбар {index + 1}</span>
                  <input
                    maxLength={150}
                    value={fact.label}
                    placeholder="Жишээ: Давхар"
                    onChange={(event) => {
                      const label = event.currentTarget.value;
                      onUpdate((current) => ({
                        ...current,
                        facts: current.facts.map((item) =>
                          item.id === fact.id ? { ...item, label } : item,
                        ),
                      }));
                    }}
                  />
                </label>
              </div>
              <button
                type="button"
                className={styles.iconDanger}
                aria-label={`${fact.label || `${index + 1}-р`} үзүүлэлтийг хасах`}
                onClick={() =>
                  onUpdate((current) => ({
                    ...current,
                    facts: current.facts.filter((item) => item.id !== fact.id),
                  }))
                }
              >
                <Trash2 size={17} aria-hidden="true" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className={styles.add}
            disabled={content.facts.length >= 12}
            onClick={() =>
              onUpdate((current) => ({
                ...current,
                facts: [
                  ...current.facts,
                  { id: crypto.randomUUID(), value: "", label: "" },
                ],
              }))
            }
          >
            <Plus size={17} aria-hidden="true" /> Үзүүлэлт нэмэх
          </button>
        </div>
      )}

      {panel === "masterplan" && (
        <div className={styles.stack}>
          <div className={styles.group}>
            <label className={styles.toggle}>
              <span>
                <strong>Ерөнхий төлөвлөлт</strong>
                <small>Блок, давхар сонгох хэсгийг хуудсанд харуулна.</small>
              </span>
              <input
                type="checkbox"
                checked={content.showMasterplan}
                onChange={(event) =>
                  onChange({ showMasterplan: event.currentTarget.checked })
                }
              />
            </label>
            {textField("masterplanTitle", "Хэсгийн гарчиг", 200)}
            {textField("masterplanDescription", "Хэсгийн тайлбар", 1000, {
              rows: 4,
            })}
          </div>
          <div className={styles.group}>
            <label className={styles.toggle}>
              <span>
                <strong>Орон сууцны төлөвлөлт</strong>
                <small>Байрны төлөвлөлт сонгох хэсгийг харуулна.</small>
              </span>
              <input
                type="checkbox"
                checked={content.showLayouts}
                onChange={(event) =>
                  onChange({ showLayouts: event.currentTarget.checked })
                }
              />
            </label>
          </div>
        </div>
      )}

      {panel === "sections" && (
        <div className={styles.stack}>
          <div className={styles.listHeading}>
            <div>
              <h3>Мэдээллийн хэсгүүд</h3>
              <p>
                {content.sections.length}/30 хэсэг · Засах хэсгээ сонгоорой.
              </p>
            </div>
            <button
              type="button"
              className={styles.add}
              disabled={structureDisabled || content.sections.length >= 30}
              onClick={addSection}
            >
              <Plus size={17} aria-hidden="true" /> Шинэ хэсэг нэмэх
            </button>
          </div>
          {content.sections.length > 0 ? (
            <div
              className={styles.sectionList}
              role="group"
              aria-label="Засах мэдээллийн хэсэг"
            >
              {content.sections.map((section, index) => (
                <button
                  key={section.id}
                  type="button"
                  aria-pressed={selectedSection?.id === section.id}
                  onClick={() => onSelectSection(section.id)}
                  className={styles.sectionItem}
                >
                  <span className={styles.order}>{index + 1}</span>
                  <span>{section.title.trim() || "Шинэ хэсэг"}</span>
                  <FileText size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : (
            <div className={styles.empty}>
              <FileText size={26} aria-hidden="true" />
              <h4>Танилцуулгын эхний хэсгээ нэмээрэй</h4>
              <p>Гарчиг, тайлбар, зураг оруулж хэсэг тус бүрээр нь бэлтгэнэ.</p>
              <button
                type="button"
                className={styles.add}
                onClick={addSection}
                disabled={structureDisabled}
              >
                <Plus size={17} aria-hidden="true" /> Шинэ хэсэг нэмэх
              </button>
            </div>
          )}
          {selectedSection && (
            <div className={styles.group} data-section-editor>
              <div className={styles.selectedHeading}>
                <span className={styles.badge}>ХЭСЭГ {selectedIndex + 1}</span>
                <div className={styles.reorder}>
                  <button
                    type="button"
                    aria-label="Сонгосон хэсгийг дээш зөөх"
                    disabled={structureDisabled || selectedIndex <= 0}
                    onClick={() => moveSection(-1)}
                  >
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Сонгосон хэсгийг доош зөөх"
                    disabled={
                      structureDisabled ||
                      selectedIndex >= content.sections.length - 1
                    }
                    onClick={() => moveSection(1)}
                  >
                    <ArrowDown size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <label className={styles.field}>
                <span>Хэсгийн гарчиг</span>
                <input
                  maxLength={200}
                  value={selectedSection.title}
                  placeholder="Жишээ: Төслийн байршил"
                  onChange={(event) =>
                    updateSection(selectedSection.id, {
                      title: event.currentTarget.value,
                    })
                  }
                />
              </label>
              <label className={styles.field}>
                <span>Хэсгийн мэдээлэл</span>
                <textarea
                  rows={7}
                  maxLength={6000}
                  value={selectedSection.body}
                  placeholder="Энэ хэсэгт харагдах мэдээллээ бичээрэй…"
                  onChange={(event) =>
                    updateSection(selectedSection.id, {
                      body: event.currentTarget.value,
                    })
                  }
                />
              </label>
              <div className={styles.imageHeading}>
                <h4>Хэсгийн зураг</h4>
                <span>Сонголттой</span>
              </div>
              <ProjectEditorImageField
                id={selectedSection.id}
                url={selectedSection.imageUrl}
                caption={selectedSection.caption}
                uploadUrl={uploadUrl}
                disabled={disabled}
                onBusy={trackBusy}
                onChange={(patch) => {
                  updateSection(selectedSection.id, {
                    ...(patch.imageUrl !== undefined
                      ? { imageUrl: patch.imageUrl }
                      : {}),
                    ...(patch.imageAlt !== undefined
                      ? { caption: patch.imageAlt }
                      : {}),
                  });
                }}
              />
              <div className={styles.sectionFooter}>
                <span>Хажуугийн харагдацад шууд шинэчлэгдэнэ.</span>
                <button
                  type="button"
                  className={styles.danger}
                  disabled={structureDisabled}
                  onClick={() => removeSection(selectedSection.id)}
                >
                  <Trash2 size={16} aria-hidden="true" /> Хэсгийг хасах
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}
