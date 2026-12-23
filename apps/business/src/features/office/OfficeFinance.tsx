"use client";
import { FinanceEditor } from "./OfficeFinanceEditor";
import { useEffect, useState } from "react";

import { errorText, money, officeDay, officePath, officeRequest } from "./api";
import {
  expenseGroups,
  payrollSourceNote,
  expenseGroupLines,
  sumAmounts,
  type OfficeFinance as FinanceReport,
} from "./finance-model";
export function OfficeFinance({ organizationId }: { organizationId: string }) {
  const [date, setDate] = useState(officeDay),
    [period, setPeriod] = useState<"year" | "day">("year");
  const year = Number(date.slice(0, 4));
  return (
    <>
      <div className="office-period">
        <div className="office-segment" aria-label="Тайлангийн хугацаа">
          <button
            aria-pressed={period === "year"}
            onClick={() => setPeriod("year")}
          >
            Жилээр ({year})
          </button>
          <button
            aria-pressed={period === "day"}
            onClick={() => setPeriod("day")}
          >
            Өдрөөр
          </button>
        </div>
        <label>
          Тайлангийн өдөр
          <input
            type="date"
            min="2000-01-01"
            max="2099-12-31"
            value={date}
            onChange={(e) => {
              if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value))
                setDate(e.target.value);
            }}
          />
        </label>
      </div>
      <FinanceContent
        key={`${organizationId}:${date}`}
        organizationId={organizationId}
        date={date}
        year={year}
        period={period}
      />
    </>
  );
}
function FinanceContent({
  organizationId,
  date,
  year,
  period,
}: {
  organizationId: string;
  date: string;
  year: number;
  period: "year" | "day";
}) {
  const [report, setReport] = useState<FinanceReport | null>(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [editor, setEditor] = useState<"year" | "day" | "month" | null>(null);
  const path = officePath(`finance/${year}`, organizationId, { date });
  const refresh = () => {
    setReport(null);
    setError("");
    setRevision((v) => v + 1);
  };
  useEffect(() => {
    const abort = new AbortController();
    void officeRequest<FinanceReport>(path, { signal: abort.signal })
      .then((result) => {
        if (
          result.organizationId !== organizationId ||
          result.year !== year ||
          result.date !== date
        )
          throw new Error("Тайлангийн байгууллага эсвэл огноо зөрсөн байна.");
        if (!abort.signal.aborted) setReport(result);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [path, organizationId, year, date, revision]);
  if (error)
    return (
      <section className="office-panel">
        <p className="office-error" role="alert">
          {error}
        </p>
        <button onClick={refresh}>Дахин оролдох</button>
      </section>
    );
  if (!report) return <p role="status">Бизнесийн тайлан ачаалж байна…</p>;
  const annual = report.annual,
    comparison = period === "year" ? annual.comparison : report.day.comparison;
  const status = {
    PROFIT: "Ашигтай",
    LOSS: "Алдагдалтай",
    BREAK_EVEN: "Тэнцсэн",
    INCOMPLETE: "Мэдээлэл дутуу",
    NO_DATA: "Бүртгэл алга",
  }[annual.status];
  return (
    <>
      <section className="office-finance-hero">
        <div className="office-row">
          <p>
            {period === "year" ? `${year} оны үр дүн` : `${date} өдрийн орлого`}
          </p>
          <button onClick={refresh} aria-label="Санхүүгийн мэдээлэл шинэчлэх">
            ↻ Шинэчлэх
          </button>
        </div>
        <h2>{money(period === "year" ? annual.result : report.day.income)}</h2>
        <p>
          {period === "year" ? status : `${report.day.salesCount} борлуулалт`}
        </p>
        {period === "year" && (
          <div className="office-row">
            <span>Орлого: {money(annual.income)}</span>
            <span>Зардал: {money(annual.expenses)}</span>
          </div>
        )}
        {period === "day" && (
          <p>
            Өдрийн ашиг, зардлын тооцоо байхгүй. Сарын зардлыг өдрүүдэд
            хуваарилаагүй.
          </p>
        )}
      </section>
      <section className="office-panel">
        <div className="office-row">
          <h2>Төлөвлөгөө ба биелэлт</h2>
          <button onClick={() => setEditor(period)}>Төлөвлөгөө засах</button>
        </div>
        <div className="office-stats">
          <div>
            <p>{period === "year" ? "Жилийн" : "Өдрийн"} бодит орлого</p>
            <strong>{money(comparison.actual)}</strong>
          </div>
          <div>
            <p>Орлогын төлөвлөгөө</p>
            <strong>{money(comparison.target)}</strong>
          </div>
        </div>
        <progress
          aria-label="Орлогын төлөвлөгөөний биелэлт"
          max={100}
          value={Math.max(0, Math.min(100, Number(comparison.percent ?? 0)))}
        />
        <p>
          {comparison.percent === null
            ? "Төлөвлөгөө оруулаагүй эсвэл тэг дүнтэй."
            : `Биелэлт ${comparison.percent}% · Зөрүү ${money(comparison.difference)}`}
        </p>
        <p className="office-muted">
          {period === "day"
            ? report.day.note
            : "Дууссан POS борлуулалт, төлөгдсөн онлайн захиалга болон бүртгэсэн бусад орлого. Улаанбаатарын цагаар."}
        </p>
      </section>
      <section className="office-panel">
        <div className="office-row">
          <h2>{year} оны үйл ажиллагааны зардал</h2>
          <button onClick={() => setEditor("month")}>
            {report.selectedMonth.month} сарын бүртгэл
          </button>
        </div>
        {expenseGroups.map((group) => {
          const lines = expenseGroupLines(report, group);
          return (
            <details className="office-expense" key={group.title}>
              <summary>
                <span>{group.title}</span>
                <strong>
                  {money(sumAmounts(lines.map((line) => line.amount)))}
                </strong>
              </summary>
              <dl>
                {lines.map((line) => (
                  <div className="office-row" key={line.label}>
                    <dt>{line.label}</dt>
                    <dd>{money(line.amount)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          );
        })}
        <details className="office-expense">
          <summary>Борлуулалтын өртөг · тусдаа</summary>
          <dl>
            {annual.expenseCategories
              .filter((line) => line.label === "Борлуулалтын өртөг")
              .map((line) => (
                <div className="office-row" key={line.label}>
                  <dt>{line.label}</dt>
                  <dd>{money(line.amount)}</dd>
                </div>
              ))}
          </dl>
          <p className="office-muted">
            Барааны өртөг болон нэмэлт борлуулалтын өртөг.
          </p>
        </details>
        <p className="office-muted">
          {payrollSourceNote} НДШ, урамшуулал, бусад зардлыг баталгаатай дүнгээр
          оруулна.
        </p>
        {/^0+(\.0+)?$/.test(report.selectedMonth.payroll) && (
          <p className="office-muted">
            {report.selectedMonth.month} сарын цалингийн зардал 0 бүртгэлтэй
            байна; цалинг бүртгэсэн эсэхийг шалгана уу.
          </p>
        )}
      </section>
      <section
        className={`office-panel office-result ${annual.status === "PROFIT" ? "is-profit" : ""}`}
      >
        <h2>
          {year} оны үр дүн: {status}
        </h2>
        <strong>{money(annual.result)}</strong>
        {annual.missingExpenseMonths.length > 0 && (
          <p>Зардал нягтлах сар: {annual.missingExpenseMonths.join(", ")}</p>
        )}
        {annual.uncostedPosLines > 0 && (
          <p>
            Өртөг бүртгээгүй {annual.uncostedPosLines} POS борлуулалтын мөр
            байна.
          </p>
        )}
        {(annual.uncostedOnlineOrders ?? 0) > 0 && (
          <p>
            Өртөг бүртгээгүй {annual.uncostedOnlineOrders} онлайн захиалга
            байна.
          </p>
        )}
        {annual.result === null && (
          <p>
            Орлого, зардал болон барааны өртөг бүрэн болоогүй тул ашиг/алдагдлыг
            баталгаажуулахгүй.
          </p>
        )}
      </section>
      <details className="office-panel">
        <summary>Сар бүрийн орлого, зардал</summary>
        <div className="office-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Сар</th>
                <th>Орлого</th>
                <th>Зардал</th>
                <th>Үр дүн</th>
              </tr>
            </thead>
            <tbody>
              {report.months.map((month) => (
                <tr key={month.month}>
                  <th>{month.month}</th>
                  <td>{money(month.income)}</td>
                  <td>{money(month.expenses)}</td>
                  <td>{money(month.result)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {editor && (
        <FinanceEditor
          key={editor}
          report={report}
          kind={editor}
          organizationId={organizationId}
          path={path}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
