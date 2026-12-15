"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  isMglClubPosDiscountRecord,
  normalizeCafeRegularCustomerPhone,
  type MglClubPosDiscountRecord,
} from "@mgl/types";
import { API, adminFetch, getApiErrorMessage } from "@/lib/api";

const money = (value: number) =>
  `${value.toLocaleString("mn-MN", { maximumFractionDigits: 2 })}₮`;
const statuses = {
  COMPLETED: "Бүртгэгдсэн",
  VOIDED: "Цуцлагдсан",
  REFUNDED: "Буцаасан",
  UNKNOWN: "Шалгах шаардлагатай",
} as const;

export function ClubDiscountHistory({
  stores,
}: {
  stores: readonly { id: string; name: string }[];
}) {
  const [records, setRecords] = useState<MglClubPosDiscountRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [filter, setFilter] = useState({ phone: "", organizationId: "" });
  const [store, setStore] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const load = useCallback(
    async (cursor?: string) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setBusy(true);
      setError("");
      if (!cursor) {
        setRecords([]);
        setNextCursor(null);
      }
      try {
        const query = new URLSearchParams();
        if (filter.phone) query.set("phone", filter.phone);
        if (filter.organizationId)
          query.set("organizationId", filter.organizationId);
        if (cursor) query.set("cursor", cursor);
        const response = await adminFetch(
          `${API}/admin/mgl-club/pos/discounts?${query}`,
          { signal: controller.signal },
        );
        if (!response.ok)
          throw new Error(
            await getApiErrorMessage(
              response,
              "Хөнгөлөлтийн бүртгэл ачаалж чадсангүй.",
            ),
          );
        const data: unknown = await response.json();
        if (
          !data ||
          typeof data !== "object" ||
          !("records" in data) ||
          !Array.isArray(data.records) ||
          !("nextCursor" in data) ||
          (data.nextCursor !== null && typeof data.nextCursor !== "string")
        )
          throw new Error("Бүртгэлийн мэдээлэл буруу байна.");
        if (controller.signal.aborted) return;
        const rows = data.records.filter(isMglClubPosDiscountRecord);
        setRecords((previous) => (cursor ? [...previous, ...rows] : rows));
        setNextCursor(data.nextCursor);
      } catch (cause: unknown) {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : "Бүртгэл ачаалж чадсангүй.",
          );
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    },
    [filter],
  );
  useEffect(() => {
    void load();
    return () => controllerRef.current?.abort();
  }, [load]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = phone ? normalizeCafeRegularCustomerPhone(phone) : "";
    if (normalized === null) {
      setError("8 оронтой утас оруулна уу.");
      return;
    }
    setFilter({ phone: normalized, organizationId: store });
  }
  const applied = records.filter((row) => row.status === "COMPLETED");
  const totalDiscount = applied.reduce(
    (sum, row) => sum + row.discountTotal,
    0,
  );
  return (
    <section
      id="discount-history"
      aria-label="Хөнгөлөлтийн бүртгэл"
      className="rounded-xl border bg-white p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">Хийгдсэн хөнгөлөлтийн бүртгэл</h2>
          <p className="mt-1 text-xs text-slate-500">
            Борлуулалттай хамт хадгална. Цуцлалт, буцаалтын түүхийг үлдээнэ.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void load()}
          className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
        >
          Сэргээх
        </button>
      </div>
      <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Гишүүний утсаар хайх
          <input
            value={phone}
            onChange={(event) =>
              setPhone(event.target.value.replace(/\D/g, "").slice(0, 8))
            }
            inputMode="numeric"
            maxLength={8}
            placeholder="Бүх гишүүн"
            className="mt-1 block rounded-lg border px-3 py-2"
          />
        </label>
        <label className="min-w-0 text-sm">
          Дэлгүүр
          <select
            value={store}
            onChange={(event) => setStore(event.target.value)}
            className="mt-1 block max-w-full rounded-lg border px-3 py-2"
          >
            <option value="">Бүх дэлгүүр</option>
            {stores.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Шүүх
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <p className="mt-4 text-sm text-slate-600">
        Харагдаж буй {records.length} бүртгэл · Цуцлагдаагүй {applied.length}{" "}
        борлуулалтын хөнгөлөлт:{" "}
        <strong className="text-slate-950">{money(totalDiscount)}</strong>
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              {[
                "Огноо / баримт",
                "Дэлгүүр / кассчин",
                "Гишүүн",
                "Хувь",
                "Барааны дүн",
                "Хөнгөлсөн",
                "Эцсийн дүн",
                "Төлөв",
              ].map((title) => (
                <th key={title} scope="col" className="whitespace-nowrap p-2">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {records.map((row) => (
              <tr key={row.id} className="border-t">
                <td className="p-2">
                  <time dateTime={row.createdAt}>
                    {new Date(row.createdAt).toLocaleString("mn-MN", {
                      timeZone: "Asia/Ulaanbaatar",
                    })}
                  </time>
                  <p className="max-w-48 break-all text-[10px] text-slate-500">
                    {row.receiptNo}
                  </p>
                </td>
                <td className="p-2">
                  {row.organizationName}
                  <p className="text-slate-500">
                    {row.branchName} · {row.cashierName}
                  </p>
                </td>
                <td className="p-2">
                  {row.membership.name}
                  <p className="text-slate-500">{row.membership.phone}</p>
                </td>
                <td className="p-2 font-semibold">{row.percent}%</td>
                <td className="whitespace-nowrap p-2">{money(row.subTotal)}</td>
                <td className="whitespace-nowrap p-2 font-semibold text-emerald-700">
                  {money(row.discountTotal)}
                </td>
                <td className="whitespace-nowrap p-2">
                  {money(row.grandTotal)}
                </td>
                <td className="whitespace-nowrap p-2">
                  {statuses[row.status]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {busy && (
        <p role="status" className="mt-3 text-sm text-slate-500">
          Бүртгэл ачаалж байна…
        </p>
      )}
      {!busy && !error && records.length === 0 && (
        <p className="mt-3 text-sm text-slate-500">
          Хийгдсэн хөнгөлөлтийн бүртгэл алга.
        </p>
      )}
      {nextCursor && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void load(nextCursor)}
          className="mt-4 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
        >
          Дараагийн бүртгэлүүд
        </button>
      )}
    </section>
  );
}
