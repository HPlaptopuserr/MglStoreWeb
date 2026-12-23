"use client";

import { useId, useState, type FormEvent } from "react";
import { reportPeriodRange } from "./report-period";
import { workforceRangeError } from "../model/date-range";
import type { WorkforceRange } from "../hooks/useWorkforce";
interface ReportRangeControlProps {
  range: WorkforceRange;
  today: string;
  onChange: (range: WorkforceRange) => void;
  showPresets?: boolean;
}
export function ReportRangeControl({
  range,
  today,
  onChange,
  showPresets = true,
}: ReportRangeControlProps) {
  const [draft, setDraft] = useState(range);
  const [error, setError] = useState("");
  const errorId = useId();
  function edit(field: keyof WorkforceRange, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setError("");
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = workforceRangeError(draft);
    setError(message);
    if (!message) onChange(draft);
  }
  function preset(value: string) {
    if (value === "month" || value === "week" || value === "today") {
      const next = reportPeriodRange(value, today);
      setDraft(next);
      setError("");
      onChange(next);
    }
  }
  return (
    <form
      className="wf-report-range"
      onSubmit={submit}
      noValidate
      aria-label="Тайлангийн хугацаа"
    >
      {showPresets && (
        <label>
          Хугацаа
          <select
            aria-label="Хугацааны сонголт"
            value="custom"
            onChange={(event) => preset(event.target.value)}
          >
            <option value="custom">Хугацаа сонгох</option>
            <option value="month">Энэ сар</option>
            <option value="week">Сүүлийн 7 хоног</option>
            <option value="today">Өнөөдөр</option>
          </select>
        </label>
      )}
      <label>
        Эхлэх
        <input
          aria-label="Тайлан эхлэх огноо"
          type="date"
          value={draft.from}
          required
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => edit("from", event.target.value)}
        />
      </label>
      <span aria-hidden="true">—</span>
      <label>
        Дуусах
        <input
          aria-label="Тайлан дуусах огноо"
          type="date"
          value={draft.to}
          required
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => edit("to", event.target.value)}
        />
      </label>
      <button type="submit" className="wf-primary">
        Харах
      </button>
      {error && (
        <p id={errorId} className="wf-range-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
