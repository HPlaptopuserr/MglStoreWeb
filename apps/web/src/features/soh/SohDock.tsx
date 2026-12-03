"use client";
import Link from "next/link";
import { History, House, LayoutDashboard, LogIn, ReceiptText, UserRound } from "lucide-react";
import type { AuthUser } from "@/lib/auth-context";
import type { ResidentView } from "./ResidentWorkspace";

export type SohNavItem = { href: string; mode: "resident" | "admin"; label: string };

/** Утасны доод dock — MGL Store app-ийн StoreNavigationDock-тэй ижил. */
export function SohDock({
  mode,
  inApp,
  user,
  view,
  setView,
  visibleNavItems,
  profileActive,
  openProfile,
  onLogin,
}: {
  mode: "resident" | "admin";
  inApp: boolean;
  user: AuthUser | null;
  view: ResidentView;
  setView: (view: ResidentView) => void;
  visibleNavItems: readonly SohNavItem[];
  profileActive: boolean;
  openProfile: () => void;
  onLogin: () => void;
}) {
  return (
    <>
      {/*
        Утасны доод navbar — MGL Store app-ийн home болон mini app-уудын
        StoreNavigationDock-тэй ижил: хөвөгч бараан glass капсул + дугуй action.
      */}
      <nav
        aria-label="СӨХ цэс"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 pb-[env(safe-area-inset-bottom)] sm:hidden"
      >
        <div className="pointer-events-auto mx-auto flex h-[84px] max-w-[420px] items-center gap-2 px-6 pb-2 pt-1">
          <ul className="flex h-[60px] flex-1 items-stretch gap-0 rounded-[36px] border border-white/20 bg-gradient-to-br from-soh-dock/[0.86] to-soh-dock/[0.68] p-1 shadow-[0_8px_24px_rgba(0,27,77,0.14)] backdrop-blur-[18px]">
            {inApp && mode === "resident"
              ? // Native mini app-тай ижил: Төлбөр · Түүх · Айл өрх (+ Профайл action)
                (
                  [
                    { view: "main", label: "Төлбөр", icon: ReceiptText },
                    { view: "history", label: "Түүх", icon: History },
                    { view: "homes", label: "Айл өрх", icon: House },
                  ] as const
                ).map((tab) => {
                  const active = view === tab.view;
                  return (
                    <li key={tab.view} className="flex-1">
                      <button
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => {
                          setView(tab.view);
                          window.scrollTo({ top: 0 });
                        }}
                        className={`flex h-full w-full flex-col items-center justify-center gap-1 rounded-[30px] px-1 py-1.5 transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                          active ? "bg-soh-primary/[0.28] text-white" : "text-soh-dock-muted"
                        }`}
                      >
                        <tab.icon size={23} strokeWidth={active ? 2.4 : 1.9} />
                        <span
                          className={`truncate text-[10px] leading-none ${
                            active ? "font-bold" : "font-medium"
                          }`}
                        >
                          {tab.label}
                        </span>
                      </button>
                    </li>
                  );
                })
              : visibleNavItems.map((item) => {
              const active = item.mode === mode && !profileActive;
              const Icon = item.mode === "admin" ? LayoutDashboard : House;
              return (
                <li key={item.href} className="flex-1">
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setView("main")}
                    className={`flex h-full w-full flex-col items-center justify-center gap-1 rounded-[30px] px-1 py-1.5 transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                      active ? "bg-soh-primary/[0.28] text-white" : "text-soh-dock-muted"
                    }`}
                  >
                    <Icon size={23} strokeWidth={active ? 2.4 : 1.9} />
                    <span
                      className={`truncate text-[10px] leading-none ${
                        active ? "font-bold" : "font-medium"
                      }`}
                    >
                      {item.label}
                    </span>
                  </Link>
                </li>
              );
              })}
          </ul>
          {user ? (
            mode === "resident" ? (
              <button
                type="button"
                onClick={openProfile}
                aria-label="Профайл"
                aria-pressed={profileActive}
                title="Профайл"
                className={`flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full text-white transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary focus-visible:ring-offset-2 ${
                  profileActive
                    ? "scale-[1.04] bg-soh-primary-strong shadow-[0_2px_8px_rgba(11,92,255,0.35)]"
                    : "bg-soh-primary shadow-[0_5px_14px_rgba(11,92,255,0.45)]"
                }`}
              >
                <UserRound size={25} />
              </button>
            ) : (
              <Link
                href="/soh?view=profile"
                aria-label="Профайл"
                title="Профайл"
                className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-soh-primary text-white shadow-[0_5px_14px_rgba(11,92,255,0.45)] transition active:scale-95 active:bg-soh-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary focus-visible:ring-offset-2"
              >
                <UserRound size={25} />
              </Link>
            )
          ) : (
            <button
              type="button"
              aria-label="Нэвтрэх"
              title="Нэвтрэх"
              onClick={() => onLogin()}
              className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-soh-primary text-white shadow-[0_5px_14px_rgba(11,92,255,0.45)] transition active:scale-95 active:bg-soh-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary focus-visible:ring-offset-2"
            >
              <LogIn size={24} />
            </button>
          )}
        </div>
      </nav>
    </>
  );
}
