"use client";
import { useState } from "react";
import { workforceRequestLabels, type TimeRequestKind } from "@mgl/types";
import type { WorkforceController } from "../hooks/useWorkforce";
import { Field, FormDialog, stamp } from "./shared";
export function RequestCreateDialog({
  controller,
  onClose,
  initialRecordId = "",
  initialOvertime,
}: {
  controller: WorkforceController;
  onClose: () => void;
  initialRecordId?: string;
  initialOvertime?: { userId: string; from: string; to: string };
}) {
  const { data, run, setToast } = controller;
  const [kind, setKind] = useState<TimeRequestKind>(
    initialOvertime
      ? "OVERTIME"
      : initialRecordId
        ? "CORRECTION"
        : (data?.policy.requestKinds[0] ?? "LEAVE"),
  );
  const [direction, setDirection] = useState(initialRecordId ? "OUT" : "IN");
  const [employeeId, setEmployeeId] = useState(
    () =>
      initialOvertime?.userId ??
      data?.records.find((r) => r.id === initialRecordId)?.userId ??
      "",
  );
  const [recordId, setRecordId] = useState(initialRecordId);
  if (!data) return null;
  const missedDeparture = kind === "CORRECTION" && direction === "OUT";
  const records = data.records.filter(
    (r) => r.userId === employeeId && (!missedDeparture || !r.clockOut),
  );
  const selectedRecord = records.find((r) => r.id === recordId);
  return (
    <FormDialog
      title="Цагийн хүсэлт бүртгэх"
      submitLabel="Хүсэлт илгээх"
      onClose={onClose}
      onSubmit={async (f) => {
        await run("requests", "POST", {
          userId: f.get("userId"),
          kind: f.get("kind"),
          from: f.get("from"),
          to: f.get("to"),
          note: missedDeparture
            ? `[${String(f.get("reason") ?? "")}] ${String(f.get("note") ?? "")}`.trim()
            : f.get("note"),
          direction: f.get("direction"),
          zoneId: f.get("zoneId"),
          recordId: f.get("recordId"),
        });
        setToast("Хүсэлт бүртгэгдлээ");
      }}
    >
      <Field label="Ажилтан">
        <select
          name="userId"
          required
          value={employeeId}
          onChange={(event) => {
            setEmployeeId(event.target.value);
            setRecordId("");
          }}
        >
          <option value="">Ажилтан сонгох</option>
          {data.employees
            .filter((e) => e.active)
            .map((employee) => (
              <option key={employee.userId} value={employee.userId}>
                {employee.name}
              </option>
            ))}
        </select>
      </Field>
      <Field label="Хүсэлтийн төрөл">
        <select
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as TimeRequestKind)}
        >
          {data.policy.requestKinds.map((k) => (
            <option key={k} value={k}>
              {workforceRequestLabels[k]}
            </option>
          ))}
        </select>
      </Field>
      {missedDeparture ? (
        <>
          <input
            type="hidden"
            name="from"
            value={selectedRecord?.clockIn ?? ""}
          />
          <Field
            label="Явсан огноо, цаг"
            hint="Бодитоор явсан цагаа сонгоно. Зөвшөөрсний дараа бүртгэл засагдана."
          >
            <input key={recordId} type="datetime-local" name="to" required />
          </Field>
        </>
      ) : (
        <div className="wf-form-grid">
          <Field label="Эхлэх цаг">
            <input
              type="datetime-local"
              name="from"
              required
              defaultValue={
                initialOvertime
                  ? stamp(initialOvertime.from, data.policy.timeZone).replace(
                      " ",
                      "T",
                    )
                  : `${data.today}T09:00`
              }
            />
          </Field>
          <Field label="Дуусах цаг">
            <input
              type="datetime-local"
              name="to"
              required
              defaultValue={
                initialOvertime
                  ? stamp(initialOvertime.to, data.policy.timeZone).replace(
                      " ",
                      "T",
                    )
                  : `${data.today}T18:00`
              }
            />
          </Field>
        </div>
      )}
      {["REMOTE", "CORRECTION"].includes(kind) && (
        <>
          <Field label="Бүртгэх чиглэл">
            <select
              name="direction"
              value={direction}
              onChange={(event) => {
                setDirection(event.target.value);
                setRecordId("");
              }}
            >
              <option value="IN">Ирэх</option>
              <option value="OUT">
                {kind === "CORRECTION"
                  ? "Явснаа бүртгээгүй / явсан цаг нөхөх"
                  : "Явах"}
              </option>
            </select>
          </Field>
          {!missedDeparture && (
            <Field label="Бүртгэлийн бүс">
              <select name="zoneId">
                <option value="">Бүс сонгох</option>
                {data.zones
                  .filter((z) => z.isActive)
                  .map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          <Field
            label="Засах бүртгэл"
            hint="Бүртгэл засах үед ажилтан болон огноотой нь тохируулж сонгоно."
          >
            <select
              name="recordId"
              required={missedDeparture}
              value={recordId}
              onChange={(event) => setRecordId(event.target.value)}
            >
              <option value="">
                {missedDeparture
                  ? "Явсан цаггүй бүртгэлээ сонгох"
                  : "Шинэ эсвэл нээлттэй бүртгэл"}
              </option>
              {records.map((r) => (
                <option key={r.id} value={r.id}>
                  {data.employees.find((e) => e.userId === r.userId)?.name} ·{" "}
                  {stamp(r.clockIn, data.policy.timeZone)}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
      {missedDeparture && (
        <Field label="Бүртгэл дутуу болсон шалтгаан">
          <select name="reason" required defaultValue="">
            <option value="" disabled>
              Шалтгаан сонгох
            </option>
            <option>Явснаа бүртгэхээ мартсан</option>
            <option>Техникийн алдаа гарсан</option>
            <option>Бусад</option>
          </select>
        </Field>
      )}
      {kind === "OVERTIME" && (
        <p className="wf-muted">
          Үндсэн ирцийн явсан цагаа бүртгэнэ. Удирдлагын зөвшөөрөл болон
          бодитоор ажиллаж дууссан бүртгэл давхцсан хугацааг илүү цагт тооцно.
          Явснаа бүртгэхээ мартсан бол эхлээд цаг засварын хүсэлт илгээнэ үү.
        </p>
      )}
      {kind === "CORRECTION" && !missedDeparture && (
        <p className="wf-muted">
          Тухайн өдрийн ирэх цаг бүртгэлтэй, явах цаг хоосон бол ирэх цагийг
          хэвээр үлдээж, хүсэлтэд оруулсан дуусах цагаар гүйцээнэ. Ижил
          хүсэлтийг давхар илгээхгүй.
        </p>
      )}
      <Field label={missedDeparture ? "Нэмэлт тайлбар" : "Шалтгаан"}>
        <textarea name="note" required={!missedDeparture} maxLength={1900} />
      </Field>
    </FormDialog>
  );
}
