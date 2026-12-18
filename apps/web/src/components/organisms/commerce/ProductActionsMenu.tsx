"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";

export function ProductActionsMenu({
  name,
  onEdit,
  onDelete,
  placement = "overlay",
}: {
  name: string;
  onEdit?: () => void;
  onDelete: () => void;
  placement?: "overlay" | "inline";
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  const positionMenu = () => {
    const bounds = trigger.current?.getBoundingClientRect();
    if (!bounds) return;
    const height = 108;
    setPosition({
      left: Math.max(8, Math.min(bounds.right - 184, window.innerWidth - 192)),
      top:
        bounds.bottom + height + 8 < window.innerHeight
          ? bounds.bottom + 6
          : Math.max(8, bounds.top - height - 6),
    });
  };

  useEffect(() => {
    if (!open) return;
    const close = () => menu.current?.hidePopover();
    window.addEventListener("resize", close);
    window.addEventListener("wheel", close, { passive: true });
    window.addEventListener("touchmove", close, { passive: true });
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("wheel", close);
      window.removeEventListener("touchmove", close);
    };
  }, [open]);

  const navigateMenu = useCallback((event: KeyboardEvent) => {
    const items = [edit.current, remove.current].filter(
      (item): item is HTMLButtonElement => item !== null,
    );
    const index = items.findIndex((item) => item === event.target);
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
              items.length;
      items[next]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      menu.current?.hidePopover();
      trigger.current?.focus();
    } else if (event.key === "Tab") {
      menu.current?.hidePopover();
    }
  }, []);

  useEffect(() => {
    const element = menu.current;
    // Handle menu keys before document-level navigation shortcuts.
    element?.addEventListener("keydown", navigateMenu);
    return () => element?.removeEventListener("keydown", navigateMenu);
  }, [navigateMenu]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        popoverTarget={id}
        aria-label={`${name} — барааны үйлдэл`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={positionMenu}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            event.stopPropagation();
            positionMenu();
            menu.current?.showPopover();
          }
        }}
        className={`grid h-11 w-11 shrink-0 place-items-center text-slate-600 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${placement === "overlay" ? "absolute right-2 top-2 z-10 rounded-full bg-white/95 shadow-sm" : "rounded-xl border border-slate-200 bg-white"}`}
      >
        <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={`${name} — барааны үйлдэл`}
        onToggle={(event) => {
          const isOpen = event.newState === "open";
          setOpen(isOpen);
          if (isOpen) (edit.current ?? remove.current)?.focus();
        }}
        style={position}
        className="fixed m-0 w-[184px] overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 text-sm shadow-xl shadow-slate-950/15"
      >
        {onEdit && (
          <>
            <button
              ref={edit}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                menu.current?.hidePopover();
                trigger.current?.focus();
                onEdit();
              }}
              className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 font-semibold text-slate-700 hover:bg-slate-50 focus:bg-slate-100 focus:outline-none"
            >
              <Pencil className="h-4 w-4" aria-hidden="true" /> Засах
            </button>
            <div role="separator" className="my-1 border-t border-slate-100" />
          </>
        )}
        <button
          ref={remove}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            menu.current?.hidePopover();
            trigger.current?.focus();
            onDelete();
          }}
          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 font-semibold text-rose-600 hover:bg-rose-50 focus:bg-rose-50 focus:outline-none"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" /> Устгах
        </button>
      </div>
    </>
  );
}
