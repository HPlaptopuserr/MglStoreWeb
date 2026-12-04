"use client";

import { useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { useSohRequest } from "./hooks";
import { Field, Status, ghost, input, placeLabel, primary, secondary } from "./ui";

type AssociationMatch = { id: string; name: string };
type HomeMatch = { id: string; building: string; entrance: string; unitNumber: string };
type PhoneChallenge = { proof: string; smsUri: string; shortcode: string; text: string };
type VerifiedHomes = { homes: HomeMatch[]; claim: string };

export function ResidentHomeSearch({ onLinked }: { onLinked: () => void }) {
  const request = useSohRequest();
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<AssociationMatch[] | null>(null);
  const [association, setAssociation] = useState<AssociationMatch | null>(null);
  const [challenge, setChallenge] = useState<PhoneChallenge | null>(null);
  const [verified, setVerified] = useState<VerifiedHomes | null>(null);
  const [householdId, setHouseholdId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function run(operation: () => Promise<void>) {
    setError("");
    setPending(true);
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Мэдээлэл авч чадсангүй.");
    } finally {
      setPending(false);
    }
  }

  function post<T>(step: string, body: Record<string, string>) {
    return request<T>(`/resident/homes/${step}`, { method: "POST", body: JSON.stringify(body) });
  }

  function search(event: FormEvent) {
    event.preventDefault();
    setMatches(null);
    void run(async () => {
      const result = await request<{ associations: AssociationMatch[] }>(
        `/resident/homes/search?q=${encodeURIComponent(query.trim())}`,
      );
      setMatches(result.associations);
    });
  }

  function start() {
    if (!association) return;
    setVerified(null);
    setHouseholdId("");
    void run(async () => {
      setChallenge(await post<PhoneChallenge>("start", { associationId: association.id }));
    });
  }

  function verify() {
    if (!challenge) return;
    void run(async () => {
      const result = await post<VerifiedHomes>("verify", { proof: challenge.proof });
      setVerified(result);
      setHouseholdId(result.homes.length === 1 ? result.homes[0].id : "");
      setChallenge(null);
    });
  }

  function openPayment(event: FormEvent) {
    event.preventDefault();
    if (!verified || !householdId) return;
    void run(async () => {
      await post("link", { claim: verified.claim, householdId });
      onLinked();
    });
  }

  function changeAssociation() {
    setAssociation(null);
    setChallenge(null);
    setVerified(null);
    setHouseholdId("");
    setError("");
  }

  return (
    <div className="space-y-3 text-left">
      {!association && (
        <>
          <form onSubmit={search} className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <Field label="СӨХ-ийн нэр" value={query} type="search" autoComplete="off" maxLength={100}
                placeholder="СӨХ-ийн нэрээр хайх" disabled={pending}
                onChange={(event) => { setQuery(event.target.value); setMatches(null); setError(""); }} />
            </div>
            <button className={primary} disabled={pending || query.trim().length < 2}>
              <Search size={16} aria-hidden="true" /> Хайх
            </button>
          </form>
          {matches && (
            matches.length ? (
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {matches.map((match) => (
                  <li key={match.id}>
                    <button type="button" className={`${ghost} w-full justify-start px-3 text-left`}
                      onClick={() => { setAssociation(match); setError(""); }}>
                      {match.name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p role="status" className="text-sm text-slate-600">Тохирох СӨХ олдсонгүй.</p>
          )}
        </>
      )}

      {association && (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="font-bold text-soh-ink">{association.name}</p>
            <button type="button" className={ghost} disabled={pending} onClick={changeAssociation}>Солих</button>
          </div>
          {!challenge && !verified && (
            <>
              <p className="text-sm text-slate-600">СӨХ-д бүртгэлтэй тоотоо харахын тулд MGL Store-ийн утасны дугаараа нэг удаа баталгаажуулна уу.</p>
              <button type="button" className={secondary} disabled={pending} onClick={start}>Утас баталгаажуулах</button>
            </>
          )}
          {challenge && (
            <>
              <p className="text-sm text-slate-600">
                <strong>{challenge.text}</strong> кодыг <strong>{challenge.shortcode}</strong> дугаарт өөрийн утаснаас илгээнэ үү.
              </p>
              <div className="flex flex-wrap gap-2">
                <a href={challenge.smsUri} className={secondary}>SMS илгээх</a>
                <button type="button" className={primary} disabled={pending} onClick={verify}>Илгээснээ шалгах</button>
                <button type="button" className={ghost} disabled={pending} onClick={start}>Шинэ код</button>
              </div>
            </>
          )}
          {verified && (verified.homes.length ? (
            <form onSubmit={openPayment} className="space-y-3">
              <label className="block text-sm font-semibold text-slate-700">
                Байр, тоот
                <select className={input} value={householdId} required disabled={pending}
                  onChange={(event) => setHouseholdId(event.target.value)}>
                  <option value="">Тоотоо сонгоно уу</option>
                  {verified.homes.map((home) => <option key={home.id} value={home.id}>{placeLabel(home)}</option>)}
                </select>
              </label>
              <button className={primary} disabled={pending || !householdId}>Төлбөр харах</button>
            </form>
          ) : (
            <p role="status" className="text-sm text-slate-600">
              Энэ СӨХ-д таны дугаартай холбох тоот олдсонгүй. СӨХ-өөс бүртгэсэн дугаараа шалгуулна уу.
            </p>
          ))}
        </>
      )}
      <Status error={error} loading={pending} />
    </div>
  );
}
