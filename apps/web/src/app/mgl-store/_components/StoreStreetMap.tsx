"use client";

import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  hasMongoliaCoordinates,
  type LocatedStoreBranch,
  type RegisteredStoreBranch,
} from "./registered-stores";

type Props = {
  branches: RegisteredStoreBranch[];
  activeBranch: LocatedStoreBranch;
  onSelect: (id: string) => void;
};

export function StoreStreetMap({ branches, activeBranch, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const initialBranch = useRef(activeBranch);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let map: LeafletMap | undefined;
    let observer: ResizeObserver | undefined;
    async function setup() {
      const leafletModule = await import("leaflet");
      const L = leafletModule.default ?? leafletModule;
      if (cancelled || !container.current) return;
      map = L.map(container.current, { scrollWheelZoom: false }).setView(
        [initialBranch.current.lat, initialBranch.current.lng],
        17,
      );
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      })
        .on("tileerror", () => {
          if (!cancelled)
            setError(
              "Газрын зургийн дэвсгэр ачаалагдсангүй. Чиглэл авах холбоосоор байршлыг нээж болно.",
            );
        })
        .addTo(map);
      observer = new ResizeObserver(() => map?.invalidateSize());
      observer.observe(container.current);
      mapRef.current = map;
      setReady(true);
    }
    void setup().catch(() => {
      if (!cancelled)
        setError(
          "Газрын зургийг ачаалж чадсангүй. Чиглэл авах холбоосыг ашиглана уу.",
        );
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let layer: LayerGroup | undefined;
    async function sync() {
      const leafletModule = await import("leaflet");
      const L = leafletModule.default ?? leafletModule;
      if (cancelled || !mapRef.current) return;
      layer = L.layerGroup().addTo(mapRef.current);
      for (const branch of branches.filter(hasMongoliaCoordinates)) {
        const selected = branch.id === activeBranch.id;
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("aria-label", `${branch.name} — яг байршил харах`);
        button.setAttribute("aria-pressed", String(selected));
        button.className =
          "grid h-11 w-11 cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-blue-700";
        const dot = document.createElement("span");
        dot.style.cssText = `display:block;width:${selected ? 26 : 18}px;height:${selected ? 26 : 18}px;border:4px solid white;border-radius:50%;background:${selected ? "#f59e0b" : "#1d4ed8"};box-shadow:0 2px 12px #0f172a55;pointer-events:none`;
        button.appendChild(dot);
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          onSelect(branch.id);
        });
        const label = document.createElement("span");
        label.textContent = branch.name;
        label.style.cssText =
          "display:block;width:max-content;max-width:200px;white-space:normal;font-weight:700;line-height:1.5";
        L.marker([branch.lat, branch.lng], {
          keyboard: false,
          zIndexOffset: selected ? 1000 : 0,
          icon: L.divIcon({
            className: "",
            html: button,
            iconSize: [44, 44],
            iconAnchor: [22, 22],
          }),
        })
          .bindTooltip(label, {
            permanent: selected,
            direction: "top",
            offset: [0, -17],
          })
          .addTo(layer);
      }
      mapRef.current.setView([activeBranch.lat, activeBranch.lng], 17, {
        animate: false,
      });
    }
    void sync().catch(() => {
      if (!cancelled) setError("Дэлгүүрийн тэмдэглэгээг ачаалж чадсангүй.");
    });
    return () => {
      cancelled = true;
      layer?.remove();
    };
  }, [branches, activeBranch, onSelect, ready]);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-blue-50">
      <div
        ref={container}
        role="region"
        aria-label={`${activeBranch.name} — гудамж, замтай газрын зураг`}
        className="relative z-0 h-[320px] w-full sm:h-[400px]"
      />
      {(!ready || error) && (
        <p
          role="status"
          className="absolute inset-x-3 bottom-7 z-10 rounded-xl bg-white/95 p-3 text-xs text-slate-600 shadow-sm"
        >
          {error || "Гудамж, замын зураг ачаалж байна…"}
        </p>
      )}
    </div>
  );
}
