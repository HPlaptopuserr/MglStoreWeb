"use client";

import { companySiteOrigin } from "@/lib/company-site-url";
import { WebsiteImageField } from "./WebsiteImageField";
import styles from "./project-editor-fields.module.css";

interface ProjectEditorImageFieldProps {
  id: string;
  url: string;
  caption: string;
  uploadUrl: string;
  disabled: boolean;
  onBusy: (id: string, busy: boolean) => void;
  onChange: (patch: { imageUrl?: string; imageAlt?: string }) => void;
  captionEditable?: boolean;
}

export function ProjectEditorImageField({
  id,
  url,
  caption,
  uploadUrl,
  disabled,
  onBusy,
  onChange,
  captionEditable = true,
}: ProjectEditorImageFieldProps) {
  return (
    <div className={styles.imageField}>
      <WebsiteImageField
        key={id}
        companyId="euro-plaza"
        url={url}
        alt={caption}
        uploadUrl={uploadUrl}
        previewUrl={
          url.startsWith("/building/")
            ? `${companySiteOrigin}${url}`
            : undefined
        }
        demo={false}
        disabled={disabled}
        showCaption={captionEditable}
        onBusy={(busy) => onBusy(id, busy)}
        onChange={onChange}
      />
    </div>
  );
}
