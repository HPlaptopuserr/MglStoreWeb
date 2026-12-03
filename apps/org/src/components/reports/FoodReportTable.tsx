import { money } from "@/lib/org-format";
import { reportUnit, type FoodReportRow } from "./food-report";

export function FoodReportTable({
  rows,
  daily,
}: {
  rows: FoodReportRow[];
  daily: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[800px] border-collapse text-left text-sm">
        <caption className="sr-only">
          {daily
            ? "Өдөр, хоол тус бүрийн борлуулалт"
            : "Хоол тус бүрийн борлуулалтын нэгтгэл"}
        </caption>
        <thead className="bg-slate-50 text-xs font-black text-slate-500">
          <tr>
            {daily && (
              <th scope="col" className="px-5 py-3">
                Огноо
              </th>
            )}
            <th scope="col" className="px-5 py-3">
              Хоол / бүтээгдэхүүн
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Борлуулсан тоо
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Баримт
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Дундаж нэгж үнэ
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Хөнгөлөлт
            </th>
            <th scope="col" className="px-5 py-3 text-right">
              Борлуулалт
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.key}>
              {daily && (
                <td className="whitespace-nowrap px-5 py-4 font-semibold text-slate-500">
                  {row.date}
                </td>
              )}
              <th scope="row" className="px-5 py-4 font-bold text-slate-900">
                {row.name}
                <span className="mt-1 block text-xs font-normal text-slate-400">
                  {row.sku || "Кодгүй"}
                </span>
              </th>
              <td className="px-4 py-4 text-right tabular-nums">
                {row.quantity.toLocaleString("mn-MN", {
                  maximumFractionDigits: 6,
                })}{" "}
                {reportUnit(row.unit)}
              </td>
              <td className="px-4 py-4 text-right tabular-nums">
                {row.orders}
              </td>
              <td className="px-4 py-4 text-right tabular-nums">
                {money(
                  row.quantity
                    ? Math.round((row.revenue / row.quantity) * 100) / 100
                    : 0,
                )}
              </td>
              <td className="px-4 py-4 text-right tabular-nums text-slate-500">
                {money(row.discount)}
              </td>
              <td className="px-5 py-4 text-right font-black tabular-nums text-slate-950">
                {money(row.revenue)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
