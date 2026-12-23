"use client";
import { useState, type FormEvent } from "react";
import {
  financeAmountKeys,
  financeAmountLabels,
  type FinanceAmounts,
} from "@mgl/types";
import { OfficeDialog } from "./OfficeDialog";
import { useOfficeSignal } from "./useOfficeSignal";
import {
  OfficeError,
  errorText,
  jsonBody,
  money,
  officePath,
  officeRequest,
} from "./api";
import {
  validMoney,
  payrollSourceNote,
  type OfficeFinance as FinanceReport,
} from "./finance-model";
export function FinanceEditor({
  report,
  kind,
  organizationId,
  path,
  onClose,
  onSaved,
}: {
  report: FinanceReport;
  kind: "year" | "day" | "month";
  organizationId: string;
  path: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [conflict, setConflict] = useState(false);
  const getSignal = useOfficeSignal();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || conflict) return;
    const signal = getSignal();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      if (kind === "month") {
        const amounts = Object.fromEntries(
          financeAmountKeys.map((key) => [
            key,
            String(form.get(key) ?? "").trim(),
          ]),
        ) as FinanceAmounts;
        if (Object.values(amounts).some((value) => !validMoney(value)))
          throw new Error(
            "Эерэг дүн эсвэл 0 оруулна уу. Хоёр хүртэл аравтын орон зөвшөөрнө.",
          );
        await officeRequest(
          officePath(
            `finance/${report.year}/months/${report.selectedMonth.month}`,
            organizationId,
          ),
          {
            ...jsonBody("PUT", {
              version: report.selectedMonth.version,
              amounts,
            }),
            signal,
          },
        );
      } else {
        const amount = String(form.get("amount") ?? "").trim();
        if (!validMoney(amount, true))
          throw new Error("Төлөвлөсөн дүнгээ шалгана уу.");
        await officeRequest(path, {
          ...jsonBody("PATCH", {
            version: report.version,
            ...(kind === "year"
              ? { annualTarget: amount || null }
              : { dailyTarget: { date: report.date, amount: amount || null } }),
          }),
          signal,
        });
      }
      if (!signal?.aborted) onSaved();
    } catch (e) {
      if (!signal?.aborted) {
        setConflict(e instanceof OfficeError && e.status === 409);
        setError(errorText(e));
      }
    } finally {
      if (!signal?.aborted) setPending(false);
    }
  }
  const target =
    kind === "year"
      ? report.annual.comparison.target
      : report.day.comparison.target;
  return (
    <OfficeDialog
      title={
        kind === "month"
          ? `${report.selectedMonth.month} сарын орлого, зардал`
          : `${kind === "year" ? report.year : report.date} орлогын төлөвлөгөө`
      }
      onClose={onClose}
    >
      <form onSubmit={save}>
        <fieldset disabled={pending || conflict}>
          {kind === "month" ? (
            <>
              <p className="office-muted">
                Сарын нийт баталгаатай дүн. POS, онлайн орлого болон барааны
                өртгийг давхар оруулахгүй. Ажилчдын бүртгэсэн цалинг хадгална.
              </p>
              <p className="office-muted">{payrollSourceNote}</p>
              {/^0+(\.0+)?$/.test(report.selectedMonth.payroll) && (
                <p className="office-muted">
                  Цалингийн зардал 0 бүртгэлтэй байна; цалинг бүртгэсэн эсэхийг
                  шалгана уу.
                </p>
              )}
              <p>
                Ажилчдын бүртгэсэн цалин:{" "}
                <strong>{money(report.selectedMonth.payroll)}</strong>
              </p>
              {financeAmountKeys.map((key) => (
                <label key={key}>
                  {financeAmountLabels[key]}
                  <input
                    name={key}
                    inputMode="decimal"
                    required
                    defaultValue={report.selectedMonth.amounts[key] ?? "0"}
                    maxLength={18}
                  />
                </label>
              ))}
            </>
          ) : (
            <>
              <label>
                Төлөвлөсөн орлого · ₮
                <input
                  name="amount"
                  inputMode="decimal"
                  defaultValue={target ?? ""}
                  maxLength={18}
                />
              </label>
              <p className="office-muted">
                Хоосон хадгалбал төлөвлөгөөг арилгана. Жилийн төлөвлөгөөг
                өдрүүдэд автоматаар хуваахгүй.
              </p>
            </>
          )}
          <button className="office-primary">
            {pending ? "Хадгалж байна…" : "Хадгалах"}
          </button>
        </fieldset>
        {error && (
          <p className="office-error" role="alert">
            {error}
          </p>
        )}
        {conflict && (
          <>
            <p>
              Өөр хэрэглэгч мэдээлэл өөрчилсөн байна. Шинэ мэдээлэл аваад дахин
              засна уу.
            </p>
            <button type="button" onClick={onSaved}>
              Шинэ мэдээлэл авах
            </button>
          </>
        )}
      </form>
    </OfficeDialog>
  );
}
