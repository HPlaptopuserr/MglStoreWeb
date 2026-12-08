"use client";
import { useRef, useState, type FormEvent } from "react";
import { Search, UserPlus } from "lucide-react";
import { request } from "./api";
interface StoreUser {
  id: string;
  name: string;
  phone: string;
}
export function DirectorySearch({ onAdded }: { onAdded: () => Promise<void> }) {
  const [phone, setPhone] = useState("");
  const [candidate, setCandidate] = useState<StoreUser | null>(null);
  const [localPart, setLocalPart] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  async function search(event: FormEvent) {
    event.preventDefault();
    const version = ++generation.current;
    setBusy(true);
    setError("");
    setCandidate(null);
    try {
      const result = await request<{ user: StoreUser }>(
        `/api/admin/users/lookup?phone=${encodeURIComponent(phone)}`,
      );
      if (version === generation.current) {
        setCandidate(result.user);
        setLocalPart("");
      }
    } catch (error) {
      if (version === generation.current)
        setError(error instanceof Error ? error.message : "Хайж чадсангүй.");
    } finally {
      if (version === generation.current) setBusy(false);
    }
  }
  async function add(event: FormEvent) {
    event.preventDefault();
    if (!candidate || busy) return;
    setBusy(true);
    setError("");
    try {
      await request("/api/admin/users/import", {
        method: "POST",
        body: JSON.stringify({
          phone: candidate.phone,
          localPart,
          domain: "mglbusiness.mn",
        }),
      });
      setCandidate(null);
      setPhone("");
      await onAdded();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Нэмж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="office-card" aria-label="MGL Store-оос хэрэглэгч нэмэх">
      <h2>MGL Store-оос хэрэглэгч нэмэх</h2>
      <p>
        Утасны дугаараар хайж, хэрэглэгчид имэйл хаяг онооно. 5,000₮ / сар,
        хэрэглэгч өөрөө төлнө.
      </p>
      <form className="office-inline-form" onSubmit={search}>
        <label>
          Утасны дугаар
          <input
            type="tel"
            inputMode="numeric"
            autoComplete="off"
            required
            maxLength={32}
            value={phone}
            disabled={busy}
            placeholder="8 оронтой дугаар"
            onChange={(event) => {
              setPhone(event.target.value);
              setCandidate(null);
              generation.current++;
            }}
          />
        </label>
        <button className="secondary" disabled={busy}>
          <Search size={17} />
          {busy ? "Түр хүлээнэ үү…" : "Хайх"}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {candidate && (
        <form className="office-candidate" onSubmit={add}>
          <div>
            <b>{candidate.name}</b>
            <p>{candidate.phone}</p>
          </div>
          <label>
            Оноох имэйл хаяг
            <span className="office-address">
              <input
                aria-label="Имэйл нэр"
                required
                pattern="[a-z0-9]+([._-][a-z0-9]+)*"
                maxLength={64}
                value={localPart}
                onChange={(event) =>
                  setLocalPart(event.target.value.toLowerCase())
                }
                disabled={busy}
                placeholder="firstname"
              />
              <span>@mglbusiness.mn</span>
            </span>
          </label>
          <button className="primary" disabled={busy}>
            <UserPlus size={17} />
            {busy ? "Үүсгэж байна…" : "Имэйл оноож нэмэх"}
          </button>
        </form>
      )}
    </section>
  );
}
