"use client";
import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import type { WorkforceController } from "../hooks/useWorkforce";
import { FormDialog, Field, EmployeeSelect } from "../components/shared";
import { WorkforceDialog } from "../components/WorkforceDialog";
import {
  manualAttendancePayload,
  manualAttendanceReportRange,
  type ManualAttendanceMode,
} from "./manual-attendance";
import "./manual-attendance.css";
export interface ManualAttendanceSelection {
  userId?: string;
  day?: string;
  mode?: ManualAttendanceMode;
}
export function ManualAttendanceDialog({
  controller,
  selection,
  onClose,
  onViewRecord,
}: {
  controller: WorkforceController;
  selection: ManualAttendanceSelection;
  onClose: () => void;
  onViewRecord: (userId: string, range: { from: string; to: string }) => void;
}) {
  const [day, setDay] = useState(selection.day ?? controller.data?.today ?? "");
  const [mode, setMode] = useState<ManualAttendanceMode>(
    selection.mode ?? (day < (controller.data?.today ?? "") ? "both" : "in"),
  );
  const [saved, setSaved] = useState<{
    id: string;
    employeeName: string;
    payload: ReturnType<typeof manualAttendancePayload>;
  } | null>(null);
  const data = controller.data;
  if (!data) return null;
  const zones = data.zones.filter((zone) => zone.isActive);
  if (saved) {
    const { payload } = saved;
    return (
      <WorkforceDialog
        title="Цаг амжилттай бүртгэгдлээ"
        onClose={onClose}
        footer={
          <>
            <button type="button" onClick={onClose}>
              Хаах
            </button>
            <button
              type="button"
              className="wf-primary"
              onClick={() =>
                onViewRecord(
                  payload.userId,
                  manualAttendanceReportRange(payload),
                )
              }
            >
              Тайлангаас харах
            </button>
          </>
        }
      >
        <div className="wf-manual-success" role="status">
          <CheckCircle2 size={28} aria-hidden="true" />
          <div>
            <strong>{saved.employeeName}</strong>
            <p>
              {payload.clockOut
                ? "Явсан цаг хадгалагдаж, бүртгэл хаагдлаа."
                : "Ирсэн цаг хадгалагдлаа. Явсан цагийг дараа нь бүртгэнэ."}
            </p>
          </div>
        </div>
        <dl className="wf-manual-receipt">
          {payload.clockIn && (
            <div>
              <dt>Ирсэн</dt>
              <dd>
                {payload.clockIn.slice(0, 10)} · {payload.clockIn.slice(11, 16)}
              </dd>
            </div>
          )}
          {payload.clockOut && (
            <div>
              <dt>Явсан</dt>
              <dd>
                {payload.clockOut.slice(0, 10)} ·{" "}
                {payload.clockOut.slice(11, 16)}
              </dd>
            </div>
          )}
          <div>
            <dt>Цагийн бүс</dt>
            <dd>{data.policy.timeZone}</dd>
          </div>
          <div>
            <dt>Шалтгаан</dt>
            <dd>{payload.reason}</dd>
          </div>
          <div>
            <dt>Бүртгэлийн дугаар</dt>
            <dd>{saved.id}</dd>
          </div>
        </dl>
        <p className="wf-muted">
          Бүртгэл хадгалагдсан. Дахин оруулах шаардлагагүй. «Тайлангаас харах»
          товчоор тухайн ажилтны бүртгэлийн тайланг нээнэ.
        </p>
      </WorkforceDialog>
    );
  }
  return (
    <FormDialog
      title="Цаг нөхөж бүртгэх"
      onClose={onClose}
      closeOnSuccess={false}
      submitLabel="Цаг бүртгэх"
      onSubmit={async (form) => {
        const payload = manualAttendancePayload(form, mode);
        const result = await controller.run<{ id: string }>(
          "manual-attendance",
          "POST",
          payload,
        );
        setSaved({
          id: result.id,
          employeeName:
            data.employees.find(
              (employee) => employee.userId === payload.userId,
            )?.name ?? "Ажилтан",
          payload,
        });
      }}
    >
      <p>
        Байгууллагын цагийн бүс: <strong>{data.policy.timeZone}</strong>. Гараар
        нэмсэн бүртгэл өөрчлөлтийн түүхэд хадгалагдана.
      </p>
      <Field
        label="Бүртгэлийн төрөл"
        hint="Өмнөх өдөр бол ирсэн, явсан цагийг хамт; өнөөдөр бол зөвхөн ирсэн цагийг анхдагчаар сонгоно. Шаардлагатай бол төрлийг өөрчилж болно."
      >
        <select
          value={mode}
          onChange={(event) =>
            setMode(event.target.value as ManualAttendanceMode)
          }
        >
          <option value="both">Ирсэн ба явсан — бүтэн өдрийн нөхөлт</option>
          <option value="in">Зөвхөн ирсэн — одоо ажиллаж байгаа</option>
          <option value="out">Зөвхөн явсан — нээлттэй бүртгэл хаах</option>
        </select>
      </Field>
      {mode === "in" && (
        <p className="wf-muted">
          Зөвхөн ирсэн цаг хадгалагдана. Өмнөх өдрийн ирсэн, явсан цагийг хамт
          нөхөх бол «Ирсэн ба явсан» төрлийг сонгоно уу.
        </p>
      )}
      {mode === "out" && (
        <p className="wf-muted">
          Сонгосон ажилтны хаагдаагүй ирсэн бүртгэлд явсан цагийг нэмнэ. Өдрийг
          явсан өдрөөр сонгоно уу.
        </p>
      )}
      <Field label="Ажилтан">
        <EmployeeSelect
          employees={data.employees}
          defaultValue={selection.userId}
        />
      </Field>
      <div className="wf-form-grid">
        <Field label="Өдөр">
          <input
            name="day"
            type="date"
            required
            value={day}
            onChange={(event) => {
              const nextDay = event.target.value;
              setDay(nextDay);
              if (nextDay) setMode(nextDay < data.today ? "both" : "in");
            }}
            max={data.today}
          />
        </Field>
        <Field label="Байршлын бүс (заавал биш)">
          <select name="zoneId" defaultValue="">
            <option value="">Байршилгүй</option>
            {zones.map((zone) => (
              <option key={zone.id} value={zone.id}>
                {zone.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="wf-form-grid">
        {mode !== "out" && (
          <Field label="Ирсэн цаг">
            <input name="clockIn" type="time" required />
          </Field>
        )}
        {mode !== "in" && (
          <Field label="Явсан цаг">
            <input name="clockOut" type="time" required />
          </Field>
        )}
      </div>
      {mode === "both" && (
        <label className="wf-checkbox">
          <input name="overnight" type="checkbox" />
          Явсан цаг дараагийн өдөрт хамаарна
        </label>
      )}
      <Field label="Гараар бүртгэх шалтгаан">
        <textarea
          name="reason"
          required
          maxLength={1000}
          placeholder="Яагаад гараар оруулж байгааг тайлбарлана уу"
        />
      </Field>
      <p className="wf-muted">
        GPS байршил баримтжуулагдаагүй гэж хадгална. Одоо байгаа бүртгэлтэй
        давхардвал хадгалахгүй.
      </p>
    </FormDialog>
  );
}
