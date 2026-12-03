"use client";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useStoreWebView } from "@/lib/use-store-webview";
import CommunityAuthDialog from "@/features/auth/CommunityAuthDialog";
import { ResidentWorkspace, type ResidentView } from "./ResidentWorkspace";
import { AdminWorkspace } from "./AdminWorkspace";
import { SohHeader } from "./SohHeader";
import { SohDock, type SohNavItem } from "./SohDock";
import {
  AppSignedOutCard,
  AppSigningIn,
  WebAdminSignedOut,
  WebResidentSignedOut,
} from "./SohSignedOut";
import { Status } from "./ui";

const navItems: readonly SohNavItem[] = [
  { href: "/soh", mode: "resident", label: "Оршин суугч" },
  { href: "/soh/manage", mode: "admin", label: "Удирдлага" },
];

/** `/soh?view=profile` (удирдлагаас ирэх үед) профайлыг нээнэ. */
function ProfileQuery({ onProfile }: { onProfile: () => void }) {
  const wantsProfile = useSearchParams().get("view") === "profile";
  useEffect(() => {
    if (wantsProfile) onProfile();
  }, [wantsProfile, onProfile]);
  return null;
}

export function SohPortal({
  mode,
  embedded = false,
}: {
  mode: "resident" | "admin";
  embedded?: boolean;
}) {
  const residentHref = embedded ? "/soh?view=app" : "/soh";
  const visibleNavItems = embedded
    ? [{ ...navItems[0], href: residentHref }]
    : navItems;
  const { user, loading } = useAuth();
  // MGL Store app доторх WebView: `?view=app` эсвэл UA `MGLStoreApp/`.
  const storeWebView = useStoreWebView();
  const inApp = embedded || storeWebView;
  // Нэвтэрсэн admin: AdminShell өөрийн гарчиг, навигацитай тул intro-гүй, өргөн layout.
  const adminShell = mode === "admin" && Boolean(user);
  const [loginOpen, setLoginOpen] = useState(false);
  const [view, setView] = useState<ResidentView>("main");
  const showProfileFromQuery = useCallback(() => setView("profile"), []);
  const profileActive = mode === "resident" && view === "profile";
  const openProfile = () => {
    setView("profile");
    window.scrollTo({ top: 0 });
  };
  return (
    <div className="flex min-h-screen w-full min-w-0 flex-col bg-soh-canvas pb-[calc(6rem+env(safe-area-inset-bottom))] text-slate-900 sm:pb-0">
      {mode === "resident" && (
        <Suspense fallback={null}>
          <ProfileQuery onProfile={showProfileFromQuery} />
        </Suspense>
      )}
      {/* App дотор native toolbar гарчиг, буцах, хаахыг хариуцна. */}
      {!inApp && (
        <SohHeader
          mode={mode}
          user={user}
          adminShell={adminShell}
          residentHref={residentHref}
          visibleNavItems={visibleNavItems}
          profileActive={profileActive}
          setView={setView}
          openProfile={openProfile}
          onLogin={() => setLoginOpen(true)}
        />
      )}
      <div
        className={`mx-auto w-full min-w-0 flex-1 px-4 sm:px-5 ${
          adminShell ? "max-w-7xl" : "max-w-6xl"
        } ${inApp ? "py-4" : adminShell ? "py-6" : "py-6 sm:py-10"}`}
      >
        {!inApp && mode === "resident" && (
          <div className="mb-7 max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-soh-primary">
              Оршин суугчийн mini app
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-4xl">
              Гэрийнхээ төлбөрийг хялбар хяная.
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              Сарын нэхэмжлэлээ харах, Minu Dynamic QR-аар төлөх, хугацааны сануулга авах.
            </p>
          </div>
        )}
        {loading && inApp ? (
          <AppSigningIn />
        ) : loading ? (
          <Status loading />
        ) : user ? (
          <div key={user.id}>
            {mode === "admin" ? (
              <AdminWorkspace />
            ) : (
              <ResidentWorkspace
                view={view}
                onViewChange={setView}
                embedded={inApp}
              />
            )}
          </div>
        ) : mode === "admin" ? (
          <WebAdminSignedOut onLogin={() => setLoginOpen(true)} />
        ) : inApp ? (
          <AppSignedOutCard onLogin={() => setLoginOpen(true)} />
        ) : (
          <WebResidentSignedOut onLogin={() => setLoginOpen(true)} />
        )}
      </div>
      {!inApp && (
      <footer className="mx-auto w-full max-w-6xl border-t border-slate-200 px-4 py-6 text-xs text-slate-400 sm:px-5">
        MGL Store · СӨХ-ийн бүртгэл, оршин суугчийн үйлчилгээ
      </footer>
      )}
      <SohDock
        mode={mode}
        inApp={inApp}
        user={user}
        view={view}
        setView={setView}
        visibleNavItems={visibleNavItems}
        profileActive={profileActive}
        openProfile={openProfile}
        onLogin={() => setLoginOpen(true)}
      />
      {loginOpen && !user && (
        <CommunityAuthDialog
          onClose={() => setLoginOpen(false)}
          brandName={mode === "admin" ? "СӨХ-ийн удирдлага" : "Манай СӨХ"}
          appearance="store"
          marketingBanner={
            mode === "admin"
              ? {
                  eyebrow: "МАНАЙ СӨХ",
                  title: "СӨХ-ийн удирдлага",
                  quote: "Байр, тоот, нэхэмжлэлийн бүртгэлээ хөтлөөрэй.",
                  author: "MGL Store",
                  role: "Байгууллагын удирдлага",
                  href: "/",
                  cta: "MGL Store-ийн нүүр хуудас",
                }
              : {
                  eyebrow: "МАНАЙ СӨХ",
                  title: "СӨХ, оршин суугчийг холбоно",
                  quote: "Төлбөр, бүртгэл, сануулгаа нэг дороос.",
                  author: "MGL Store",
                  role: "СӨХ mini app",
                  href: residentHref,
                  cta: "Үйлчилгээтэй танилцах",
                }
          }
        />
      )}
    </div>
  );
}
