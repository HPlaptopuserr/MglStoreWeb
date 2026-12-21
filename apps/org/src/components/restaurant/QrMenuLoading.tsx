import { Loader2 } from "lucide-react";
import styles from "./QrMenu.module.css";

export function QrMenuLoading() {
  return (
    <p
      role="status"
      className={`${styles.menu} grid min-h-[70vh] place-content-center justify-items-center gap-3 text-sm`}
    >
      <Loader2
        className="text-[var(--red)] motion-safe:animate-spin"
        aria-hidden="true"
      />
      Цэс ачаалж байна…
    </p>
  );
}
