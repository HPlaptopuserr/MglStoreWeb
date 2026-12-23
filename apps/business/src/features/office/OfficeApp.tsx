"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { OfficeOrganization, OfficeSession } from "./contracts";
import { OfficeError, errorText, jsonBody, officeRequest } from "./api";
import { officeTabs } from "./task-model";
import { OfficeFinance } from "./OfficeFinance";
import { OfficeTasks } from "./OfficeTasks";
import "./office.css";
export function OfficeApp() {
  const router = useRouter();
  const [session, setSession] = useState<OfficeSession | null>(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [switching, setSwitching] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void officeRequest<OfficeSession>("/api/office-session", {
      signal: abort.signal,
    })
      .then((value) => {
        if (!abort.signal.aborted) setSession(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) {
          if (e instanceof OfficeError && e.status === 401)
            router.replace("/office/login");
          else setError(errorText(e));
        }
      });
    return () => abort.abort();
  }, [revision, router]);
  async function switchOrganization(organizationId: string) {
    if (switching) return;
    setSwitching(true);
    setError("");
    try {
      setSession(
        await officeRequest<OfficeSession>(
          "/api/office-session",
          jsonBody("PATCH", { organizationId }),
        ),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSwitching(false);
    }
  }
  async function logout() {
    if (switching) return;
    setSwitching(true);
    setError("");
    try {
      await officeRequest("/api/office-session", { method: "DELETE" });
      router.replace("/office/login");
      router.refresh();
    } catch (e) {
      setError(errorText(e));
      setSwitching(false);
    }
  }
  const organization = session?.organizations.find(
    (item) => item.id === session.organizationId,
  );
  return (
    <div className="office office-app">
      <a className="office-skip" href="#office-main">
        Үндсэн хэсэг рүү
      </a>
      <header className="office-header">
        <Link className="office-brand" href="/office">
          MGL <span>Business</span>
        </Link>
        <p>Ажлын орчин</p>
        <div className="office-actions">
          {session && (
            <>
              <span>{session.user.name}</span>
              <label className="office-company">
                Байгууллага
                <select
                  disabled={switching}
                  value={session.organizationId ?? ""}
                  onChange={(e) => void switchOrganization(e.target.value)}
                >
                  <option value="" disabled>
                    Байгууллага сонгох
                  </option>
                  {session.organizations.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={switching} onClick={() => void logout()}>
                Гарах
              </button>
            </>
          )}
        </div>
      </header>
      <main id="office-main" className="office-main">
        {error && (
          <section className="office-error" role="alert">
            {error}
            {!session && (
              <button
                onClick={() => {
                  setError("");
                  setRevision((v) => v + 1);
                }}
              >
                Дахин оролдох
              </button>
            )}
          </section>
        )}
        {switching ? (
          <p role="status">Байгууллагын мэдээллийг шинэчилж байна…</p>
        ) : !session ? (
          !error && <p role="status">Эрх шалгаж байна…</p>
        ) : organization ? (
          <OfficeWorkspace
            key={`${session.user.id}:${organization.id}:${organization.role}`}
            organization={organization}
            userId={session.user.id}
          />
        ) : session.organizations.length > 0 ? (
          <section className="office-panel">
            <h1>Ажлын байгууллагаа сонгоно уу</h1>
            <p>Дээрх жагсаалтаас байгууллага сонгоод үргэлжлүүлнэ үү.</p>
            <button
              className="office-primary"
              onClick={() =>
                void switchOrganization(session.organizations[0].id)
              }
            >
              {session.organizations[0].name} руу орох
            </button>
          </section>
        ) : (
          <section className="office-panel">
            <h1>Холбоотой байгууллага алга</h1>
            <p>
              Энэ ажлын орчинд OWNER, ADMIN эсвэл STAFF эрхтэй идэвхтэй
              байгууллага шаардлагатай. Байгууллагын удирдлагаасаа эрхээ
              шалгуулна уу.
            </p>
            <Link href="/">MGL Business танилцуулга ↗</Link>
          </section>
        )}
      </main>
    </div>
  );
}
function OfficeWorkspace({
  organization,
  userId,
}: {
  organization: OfficeOrganization;
  userId: string;
}) {
  const tabs = officeTabs(organization),
    [selected, setSelected] = useState<"tasks" | "finance">(() => tabs[0]);
  const active = tabs.includes(selected) ? selected : tabs[0];
  if (tabs.length === 0)
    return (
      <section className="office-panel">
        <h1>Ажлын даалгаврын үйлчилгээ идэвхгүй</h1>
        <p>Байгууллагын эзэмшигчээс үйлчилгээний тохиргоог шалгуулна уу.</p>
      </section>
    );
  return (
    <>
      <div className="office-workspace-title">
        <div>
          <p className="office-kicker">
            {organization.role === "OWNER"
              ? "ЭЗЭМШИГЧИЙН САМБАР"
              : organization.canManageTasks
                ? "БАГИЙН УДИРДЛАГА"
                : "МИНИЙ АЖЛЫН ОРЧИН"}
          </p>
          <h1>{organization.name}</h1>
        </div>
        {organization.canOpenAttendance && (
          <Link
            className="office-button"
            href={`/attendance?organizationId=${encodeURIComponent(organization.id)}`}
          >
            Цаг удирдлага ↗
          </Link>
        )}
      </div>
      <nav className="office-nav" aria-label="Ажлын орчны цэс">
        {tabs.map((tab) => (
          <button
            key={tab}
            aria-current={active === tab ? "page" : undefined}
            onClick={() => setSelected(tab)}
          >
            {tab === "finance"
              ? "Бизнесийн үр дүн"
              : organization.canManageTasks
                ? "Миний ажил · Багийн ажил"
                : "Миний ажил"}
          </button>
        ))}
      </nav>
      {active === "finance" &&
      organization.role === "OWNER" &&
      organization.canViewFinance ? (
        <OfficeFinance organizationId={organization.id} />
      ) : (
        <OfficeTasks organization={organization} userId={userId} />
      )}
    </>
  );
}
