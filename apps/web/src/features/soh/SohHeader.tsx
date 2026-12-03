"use client";
import Link from "next/link";
import { Building2, LogIn, UserRound } from "lucide-react";
import type { AuthUser } from "@/lib/auth-context";
import type { ResidentView } from "./ResidentWorkspace";
import { primary } from "./ui";
import type { SohNavItem } from "./SohDock";

/** Desktop/web header (app WebView дотор native toolbar тул харагдахгүй). */
export function SohHeader({
  mode,
  user,
  adminShell,
  residentHref,
  visibleNavItems,
  profileActive,
  setView,
  openProfile,
  onLogin,
}: {
  mode: "resident" | "admin";
  user: AuthUser | null;
  adminShell: boolean;
  residentHref: string;
  visibleNavItems: readonly SohNavItem[];
  profileActive: boolean;
  setView: (view: ResidentView) => void;
  openProfile: () => void;
  onLogin: () => void;
}) {
  return (
  <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
    <div className={`mx-auto flex h-14 items-center justify-between gap-3 px-4 sm:h-16 sm:px-5 ${adminShell ? "max-w-7xl" : "max-w-6xl"}`}>
      <Link
        href={residentHref}
        className="flex min-w-0 items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary-light"
      >
        <span className="shrink-0 rounded-xl bg-soh-primary-strong p-1.5 text-white sm:p-2">
          <Building2 size={20} />
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-base font-black tracking-tight">
            Манай СӨХ
          </span>
          <span className="hidden text-xs text-slate-500 sm:block">
            MGL Store · Айл бүртэй ойр
          </span>
        </span>
      </Link>
      {/* Утсан дээр: зөвхөн avatar; цэс, нэвтрэх нь доод tab bar-т */}
      {user && (
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-soh-primary text-sm font-bold text-white sm:hidden"
          title={user.fullName || "Миний бүртгэл"}
          aria-label={user.fullName || "Миний бүртгэл"}
        >
          {(user.fullName || "?").trim().charAt(0).toUpperCase()}
        </span>
      )}
      <div className="hidden items-center gap-3 sm:flex">
        {/* Common region: хоёр орчныг нэг хүрээнд, идэвхтэйг нь тодруулна */}
        <nav
          aria-label="СӨХ цэс"
          className="flex rounded-xl bg-slate-100 p-1 text-sm font-semibold"
        >
          {visibleNavItems.map((item) => {
            const active = item.mode === mode && !profileActive;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={() => setView("main")}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary-light ${
                  active
                    ? "bg-white text-soh-primary-strong shadow-sm"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        {user ? (
          mode === "resident" ? (
            <button
              type="button"
              onClick={openProfile}
              aria-pressed={profileActive}
              className={`inline-flex max-w-44 items-center gap-2 truncate rounded-full py-1.5 pl-1.5 pr-3 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-soh-primary-light ${
                profileActive
                  ? "bg-soh-primary text-white"
                  : "bg-soh-primary-soft text-soh-primary-strong hover:bg-soh-primary-100"
              }`}
              title="Профайл"
            >
              <span className={`rounded-full p-1 ${profileActive ? "bg-white text-soh-primary" : "bg-soh-primary text-white"}`}>
                <UserRound size={12} />
              </span>
              <span className="truncate">{user.fullName || "Миний бүртгэл"}</span>
            </button>
          ) : (
            <Link
              href="/soh?view=profile"
              className="inline-flex max-w-44 items-center gap-2 truncate rounded-full bg-soh-primary-soft py-1.5 pl-1.5 pr-3 text-xs font-semibold text-soh-primary-strong hover:bg-soh-primary-100"
              title="Профайл"
            >
              <span className="rounded-full bg-soh-primary p-1 text-white">
                <UserRound size={12} />
              </span>
              <span className="truncate">{user.fullName || "Миний бүртгэл"}</span>
            </Link>
          )
        ) : (
          <button
            type="button"
            className={`${primary} min-h-10 px-4`}
            onClick={() => onLogin()}
          >
            <LogIn size={16} />
            Нэвтрэх
          </button>
        )}
      </div>
    </div>
  </header>
  );
}
