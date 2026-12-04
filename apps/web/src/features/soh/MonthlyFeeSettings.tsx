"use client";

import { useRef, useState, type FormEvent } from "react";
import { ReceiptText } from "lucide-react";
import { money } from "./format";
import { useSohRequest } from "./hooks";
import { Field, Notice, SectionHeader, Status, panel, primary } from "./ui";

export function MonthlyFeeSettings({
  associationId,
  defaultMonthlyFee,
  onSaved,
}: {
  associationId: string;
  defaultMonthlyFee: string | null;
  onSaved: (fee: string) => void;
}) {
  const request = useSohRequest();
  const busy = useRef(false);
  const [monthlyFee, setMonthlyFee] = useState(defaultMonthlyFee ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const saved = await request<{ defaultMonthlyFee: string }>(`/associations/${associationId}/monthly-fee`, {
        method: "PUT",
        body: JSON.stringify({ monthlyFee }),
      });
      setMonthlyFee(saved.defaultMonthlyFee);
      setMessage(`СӨХ-ийн сарын тариф ${money(saved.defaultMonthlyFee)} боллоо.`);
      onSaved(saved.defaultMonthlyFee);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Сарын тариф хадгалахад алдаа гарлаа.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)} className={`${panel} lg:col-span-2`}>
      <SectionHeader
        icon={ReceiptText}
        title="СӨХ-ийн сарын тариф"
        description="Энэ дүнгээр бүх идэвхтэй айлын сарын нэхэмжлэлийг үүсгэнэ."
      />
      <fieldset disabled={saving} className="mt-5 space-y-4" onChange={() => {
        setMessage("");
        setError("");
      }}>
        <div className="max-w-xs">
          <Field
            label="Сарын нэгдсэн дүн (₮)"
            type="number"
            inputMode="decimal"
            min="0.01"
            max="999999999.99"
            step="0.01"
            required
            value={monthlyFee}
            onChange={(event) => setMonthlyFee(event.target.value)}
          />
        </div>
        <p className="text-xs leading-5 text-slate-500">
          Шинэ тариф дараа үүсэх сарын нэхэмжлэлд үйлчилнэ. Өмнөх өрийг анхны дүнгээр нь төлнө.
        </p>
        {message && <Notice tone="success">{message}</Notice>}
        <Status error={error} />
        <div className="flex justify-end">
          <button className={primary}>
            {saving ? "Хадгалж байна..." : "Тариф хадгалах"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
