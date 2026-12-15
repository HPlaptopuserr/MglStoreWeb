"use client";

import Link from "next/link";
import { ChevronDown, Store, Warehouse } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

export function StoresMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        ref.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  return (
    <div
      ref={ref}
      className="relative flex h-full shrink-0 items-center"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls="stores-navigation"
        onClick={() => setOpen(!open)}
        className={`inline-flex items-center gap-1.5 text-sm font-semibold ${open || pathname.startsWith("/stores") ? "text-orange-600" : "text-gray-600 hover:text-gray-900"}`}
      >
        <Store size={15} />
        Дэлгүүрүүд
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          id="stores-navigation"
          className="absolute left-0 top-full z-50 mt-1 w-64 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl"
        >
          {[
            { href: "/stores/warehouse", name: "Төв агуулах", icon: Warehouse },
            { href: "/organizations", name: "Бусад дэлгүүрүүд", icon: Store },
          ].map(({ href, name, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-bold text-slate-700 hover:bg-orange-50 focus-visible:outline-orange-600"
            >
              <Icon size={18} className="text-orange-600" />
              {name}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
