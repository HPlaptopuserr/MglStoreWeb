"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  isMglClubPosMembership,
  MGL_CLUB_POS_TIERS,
  type MglClubPosMembership,
  type MglClubPosTier,
} from "@mgl/types";
import { API, adminFetch, getApiErrorMessage } from "@/lib/api";
import { ClubDiscountHistory } from "@/components/organisms/ClubDiscountHistory";

interface Store {
  id: string;
  name: string;
  phone: string | null;
  enabled: boolean;
}
function isStore(value: unknown): value is Store {
  if (!value || typeof value !== "object") return false;
  const store = value as Record<string, unknown>;
  return (
    typeof store.id === "string" &&
    typeof store.name === "string" &&
    typeof store.enabled === "boolean" &&
    (store.phone === null || typeof store.phone === "string")
  );
}
const endpoint = `${API}/admin/mgl-club/pos`;

export default function ClubMembershipsPage() {
  const [memberships, setMemberships] = useState<MglClubPosMembership[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [tier, setTier] = useState<MglClubPosTier>("TIER_2");
  const [expiresAt, setExpiresAt] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await adminFetch(endpoint);
      if (!response.ok)
        throw new Error(
          await getApiErrorMessage(response, "Гишүүнчлэл ачаалж чадсангүй."),
        );
      const data: unknown = await response.json();
      if (
        !data ||
        typeof data !== "object" ||
        !("memberships" in data) ||
        !Array.isArray(data.memberships) ||
        !("stores" in data) ||
        !Array.isArray(data.stores)
      )
        throw new Error("Серверийн мэдээллийн бүтэц буруу байна.");
      setMemberships(data.memberships.filter(isMglClubPosMembership));
      setStores(data.stores.filter(isStore));
    } catch (cause: unknown) {
      setError(
        cause instanceof Error ? cause.message : "Мэдээлэл ачаалж чадсангүй.",
      );
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function mutate(path: string, body: object) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await adminFetch(`${endpoint}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok)
        throw new Error(
          await getApiErrorMessage(response, "Хадгалж чадсангүй."),
        );
      setMessage("Өөрчлөлтийг хадгаллаа.");
      await load();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Хадгалж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The selected calendar day ends at midnight in Mongolia, independent of browser timezone.
    const expiry = new Date(`${expiresAt}T23:59:59.999+08:00`);
    if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setError("Ирээдүйн дуусах огноо сонгоно уу.");
      return;
    }
    void mutate("memberships", {
      phone,
      name,
      tier,
      expiresAt: expiry.toISOString(),
    });
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-950">
          MGL Club кассын гишүүнчлэл
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Алтан 25% · 2-р түвшин 15% · 3-р түвшин 10%. Хөнгөлөлтүүд
          давхардахгүй.
        </p>
      </div>
      <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
        Алтан гишүүнчлэлийн 1,200,000₮ төлбөр баталгаажсаны дараа одоогийн 6
        сарын эрхээр 25% автоматаар тооцно. Админ кассын Алтан, 2, 3-р түвшний
        эрхийг төлбөрөөс тусдаа олгож болно. Доор админы олгосон сүүлийн 100 эрх
        харагдана.
      </p>
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">
          {error}{" "}
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy || loading}
            className="underline"
          >
            Дахин ачаалах
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="text-emerald-700">
          {message}
        </p>
      )}
      <section className="rounded-xl border bg-white p-4">
        <h2 className="font-bold">Хөнгөлөлт ашиглах дэлгүүрүүд</h2>
        {loading ? (
          <p role="status" className="mt-3">
            Ачаалж байна…
          </p>
        ) : stores.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            99051206 болон HyperMarket-ийн баталгаажсан бүртгэл энэ өгөгдлийн
            санд олдсонгүй.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {stores.map((store) => (
              <li
                key={store.id}
                className="flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <p>
                    {store.name} {store.phone}
                  </p>
                  <p className="text-xs text-slate-500">{store.id}</p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void mutate("stores", {
                      organizationId: store.id,
                      enabled: !store.enabled,
                    })
                  }
                  className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
                >
                  {store.enabled ? "Идэвхгүй болгох" : "Идэвхжүүлэх"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form onSubmit={submit} className="rounded-xl border bg-white p-4">
        <h2 className="font-bold">Кассын гишүүнчлэлийн эрх олгох / шинэчлэх</h2>
        <fieldset
          disabled={busy || loading}
          className="mt-4 grid gap-4 sm:grid-cols-2"
        >
          <label className="text-sm">
            Гишүүний нэр
            <input
              required
              maxLength={160}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="mt-1 w-full rounded-lg border p-2"
            />
          </label>
          <label className="text-sm">
            Утас
            <input
              required
              inputMode="numeric"
              pattern="[0-9]{8}"
              maxLength={8}
              value={phone}
              onChange={(event) =>
                setPhone(event.target.value.replace(/\D/g, "").slice(0, 8))
              }
              className="mt-1 w-full rounded-lg border p-2"
            />
          </label>
          <label className="text-sm">
            Гишүүнчлэл
            <select
              value={tier}
              onChange={(event) =>
                setTier(
                  event.target.value === "GOLD"
                    ? "GOLD"
                    : event.target.value === "TIER_3"
                      ? "TIER_3"
                      : "TIER_2",
                )
              }
              className="mt-1 w-full rounded-lg border p-2"
            >
              <option value="GOLD">Алтан — 25%</option>
              <option value="TIER_2">2-р түвшин — 15%</option>
              <option value="TIER_3">3-р түвшин — 10%</option>
            </select>
          </label>
          <label className="text-sm">
            Дуусах өдөр (Улаанбаатар)
            <input
              required
              type="date"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
              className="mt-1 w-full rounded-lg border p-2"
            />
          </label>
          <button
            type="submit"
            className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Хадгалж байна…" : "Эрх хадгалах"}
          </button>
        </fieldset>
      </form>
      <section className="overflow-x-auto rounded-xl border bg-white p-4">
        <h2 className="font-bold">Админы олгосон эрхүүд</h2>
        {!loading && memberships.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            Кассын гишүүнчлэлийн эрх бүртгэгдээгүй байна.
          </p>
        ) : (
          <table className="mt-3 w-full text-left text-sm">
            <thead>
              <tr>
                <th className="p-2">Гишүүн</th>
                <th className="p-2">Хөнгөлөлт</th>
                <th className="p-2">Дуусах өдөр</th>
                <th className="p-2">Үйлдэл</th>
              </tr>
            </thead>
            <tbody>
              {memberships.map((member) => (
                <tr key={member.phone} className="border-t">
                  <td className="p-2">
                    {member.name}
                    <br />
                    {member.phone}
                  </td>
                  <td className="p-2">
                    {MGL_CLUB_POS_TIERS[member.tier].percent}%
                  </td>
                  <td className="p-2">
                    {new Date(member.expiresAt).toLocaleDateString("mn-MN", {
                      timeZone: "Asia/Ulaanbaatar",
                    })}
                    {Date.parse(member.expiresAt) <= Date.now() && " · Дууссан"}
                  </td>
                  <td className="p-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setPhone(member.phone);
                        setName(member.name);
                        setTier(member.tier);
                        setExpiresAt(
                          new Intl.DateTimeFormat("en-CA", {
                            timeZone: "Asia/Ulaanbaatar",
                            year: "numeric",
                            month: "2-digit",
                            day: "2-digit",
                          }).format(new Date(member.expiresAt)),
                        );
                      }}
                      className="p-2 text-blue-700"
                    >
                      Засах
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void mutate("memberships", {
                          phone: member.phone,
                          revoke: true,
                        })
                      }
                      className="p-2 text-red-700"
                    >
                      Эрх цуцлах
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <ClubDiscountHistory stores={stores} />
    </main>
  );
}
