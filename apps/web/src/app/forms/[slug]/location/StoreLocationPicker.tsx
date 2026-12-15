"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker } from "leaflet";
import "leaflet/dist/leaflet.css";

type Point = { lat: number; lng: number };
export function StoreLocationPicker({
  value,
  onChange,
}: {
  value: Point | null;
  onChange: (point: Point) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const onChangeRef = useRef(onChange);
  const valueRef = useRef(value);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    onChangeRef.current = onChange;
    valueRef.current = value;
  }, [onChange, value]);

  useEffect(() => {
    let cancelled = false;
    let map: LeafletMap | undefined;
    let observer: ResizeObserver | undefined;
    async function setup() {
      const leafletModule = await import("leaflet");
      const L = leafletModule.default ?? leafletModule;
      if (cancelled || !container.current) return;
      map = L.map(container.current, { scrollWheelZoom: false }).setView(
        valueRef.current
          ? [valueRef.current.lat, valueRef.current.lng]
          : [47.918, 106.917],
        valueRef.current ? 16 : 12,
      );
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      })
        .on("tileerror", () => {
          if (!cancelled)
            setError(
              "Зургийн дэвсгэр ачаалагдсангүй. Доорх координатаар байршлаа оруулж болно.",
            );
        })
        .addTo(map);
      map.on("click", (event: { latlng: Point }) =>
        onChangeRef.current({ lat: event.latlng.lat, lng: event.latlng.lng }),
      );
      observer = new ResizeObserver(() => map?.invalidateSize());
      observer.observe(container.current);
      mapRef.current = map;
      setReady(true);
    }
    void setup().catch(() => {
      if (!cancelled)
        setError("Газрын зургийг ачаалж чадсангүй. Координатаар оруулна уу.");
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      map?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !value) return;
    let cancelled = false;
    async function sync() {
      const leafletModule = await import("leaflet");
      const L = leafletModule.default ?? leafletModule;
      if (cancelled || !mapRef.current || !value) return;
      if (!markerRef.current) {
        markerRef.current = L.marker([value.lat, value.lng], {
          draggable: true,
          title: "Дэлгүүрийн байршил",
          icon: L.divIcon({
            className: "",
            html: '<span style="display:block;width:24px;height:24px;border:4px solid white;border-radius:50%;background:#1d4ed8;box-shadow:0 0 0 6px #1d4ed833"></span>',
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          }),
        })
          .on("dragend", () => {
            const point = markerRef.current?.getLatLng();
            if (point) onChangeRef.current({ lat: point.lat, lng: point.lng });
          })
          .addTo(mapRef.current);
      } else markerRef.current.setLatLng([value.lat, value.lng]);
      if (!mapRef.current.getBounds().contains([value.lat, value.lng])) {
        mapRef.current.setView([value.lat, value.lng], 16, { animate: false });
      }
    }
    void sync().catch(() => {
      if (!cancelled) setError("Байршлын тэмдэглэгээг шинэчилж чадсангүй.");
    });
    return () => {
      cancelled = true;
    };
  }, [value, ready]);

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200">
      <div
        ref={container}
        role="region"
        aria-label="Дэлгүүрийн байршил сонгох газрын зураг"
        className="relative z-0 h-[300px] bg-blue-50 sm:h-[360px]"
      />
      {(!ready || error) && (
        <p role="status" className="bg-slate-50 p-3 text-sm text-slate-600">
          {error || "Газрын зураг ачаалж байна…"}
        </p>
      )}
    </div>
  );
}
