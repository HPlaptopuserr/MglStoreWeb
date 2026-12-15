"use client";

import { useId } from "react";
import { MapPin } from "lucide-react";
import { MONGOLIA_PATH } from "./mongolia-map";
import {
  groupStoreLocations,
  type RegisteredStoreBranch,
  type StoreLocationGroup,
} from "./registered-stores";

type Props = {
  branches: RegisteredStoreBranch[];
  activeBranch: RegisteredStoreBranch | undefined;
  onSelectGroup: (group: StoreLocationGroup) => void;
};

export function StoreNetworkMap({
  branches,
  activeBranch,
  onSelectGroup,
}: Props) {
  const gradientId = useId();
  const patternId = useId();
  const groups = groupStoreLocations(branches);

  return (
    <div
      role="region"
      aria-label="Монголын газрын зураг дээрх бүртгэлтэй дэлгүүрүүд"
      className="relative overflow-hidden rounded-2xl border border-blue-100/80 bg-[#f3f7ff]"
    >
      <div className="absolute inset-x-4 top-4 z-10 flex items-center justify-between gap-3 sm:inset-x-6 sm:top-5">
        <p className="text-[10px] font-black tracking-[0.22em] text-blue-950/60">
          МОНГОЛ УЛС
        </p>
        <span className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
          <span className="h-1.5 w-1.5 rounded-full bg-blue-700" />
          Дэлгүүрийн байршил
        </span>
      </div>
      <div className="relative aspect-[800/440] w-full">
        <svg
          viewBox="0 0 800 440"
          className="absolute inset-0 h-full w-full"
          role="img"
          aria-label="Монгол Улсын газрын зургийн хүрээ"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#e0ebff" />
              <stop offset="100%" stopColor="#b5cdfb" />
            </linearGradient>
            <pattern
              id={patternId}
              width="18"
              height="18"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="1" cy="1" r="0.8" fill="#c8d7ef" />
            </pattern>
          </defs>
          <rect
            width="800"
            height="440"
            fill={`url(#${patternId})`}
            opacity="0.55"
          />
          <path
            d={MONGOLIA_PATH}
            fill="#c7d7f1"
            opacity="0.35"
            transform="translate(0 8)"
          />
          <path
            d={MONGOLIA_PATH}
            fill={`url(#${gradientId})`}
            stroke="#8eafe8"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        {groups.map((group) => {
          const selected = group.branches.some(
            (branch) => branch.id === activeBranch?.id,
          );
          const firstBranch = group.branches[0];
          const label =
            group.branches.length > 1
              ? `${group.branches.length} дэлгүүрийн байршил харах`
              : `${firstBranch.name} — байршил харах`;
          return (
            <button
              key={group.id}
              type="button"
              aria-label={label}
              aria-pressed={selected}
              onClick={() => onSelectGroup(group)}
              style={{
                left: `${(group.x / 800) * 100}%`,
                top: `${(group.y / 440) * 100}%`,
              }}
              className={`absolute z-10 flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[3px] border-white px-2 text-sm font-black shadow-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700 ${selected ? "bg-amber-300 text-blue-950 ring-[6px] ring-amber-300/20" : "bg-blue-700 text-white ring-[6px] ring-blue-700/10 hover:bg-blue-800"}`}
              title={group.branches.map((branch) => branch.name).join(" · ")}
            >
              {group.branches.length > 1 ? (
                group.branches.length
              ) : (
                <MapPin aria-hidden className="h-4 w-4" />
              )}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-blue-100/80 px-4 py-3 text-[10px] text-slate-500 sm:px-6 sm:text-xs">
        <span>
          {groups.length
            ? "Тэмдэглэгээг сонгож дэлгүүрүүдийг хараарай"
            : "Байршлууд энд харагдана"}
        </span>
        <span className="shrink-0 text-slate-400">Natural Earth</span>
      </div>
    </div>
  );
}
