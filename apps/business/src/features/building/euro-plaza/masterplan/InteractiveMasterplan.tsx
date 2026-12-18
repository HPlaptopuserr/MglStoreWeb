"use client";

import { useEffect, useRef, useState } from "react";
import Image, { getImageProps } from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowDown,
  ArrowUpRight,
  Building2,
  MousePointer2,
} from "lucide-react";
import { asset } from "../content";
import { BlockHoverCard } from "./BlockHoverCard";
const BlockElevationView = dynamic(() => import("./BlockElevationView"), {
  ssr: false,
});
import {
  mapBlocks,
  type MapBlock,
  type MasterplanInventory,
} from "./inventory";
import "./masterplan.css";
import "./elevation-view.css";
import "./floor-plan-explorer.css";

const masterplanBackdrop = getImageProps({
  src: asset("vision-mgl-mall-surrounding-parking.png"),
  alt: "",
  width: 1672,
  height: 941,
}).props.src;

export function InteractiveMasterplan({
  inventory,
  fullPage = false,
}: {
  inventory: MasterplanInventory;
  fullPage?: boolean;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [previewDismissed, setPreviewDismissed] = useState(false);
  const [imageState, setImageState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const imageScroll = useRef<HTMLDivElement>(null);
  const active = mapBlocks.find((block) => block.key === activeKey);
  useEffect(() => {
    const viewport = imageScroll.current;
    if (fullPage && viewport) {
      viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
    }
  }, [fullPage]);
  function selectBlock(marker: MapBlock) {
    if (activeKey !== marker.key) {
      setActiveKey(marker.key);
    }
  }
  function closePanel() {
    const previous = activeKey;
    setActiveKey(null);
    setPreviewDismissed(true);
    if (previous) buttons.current.get(previous)?.focus({ preventScroll: true });
  }
  return (
    <section
      id="choose-block"
      className="masterplan-section"
      aria-labelledby="masterplan-heading"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closePanel();
        }
      }}
    >
      {!fullPage && (
        <div className="masterplan-heading">
          <div>
            <p className="euro-eyebrow">БЛОК → ДАВХАР → БАЙР</p>
            <h2 id="masterplan-heading">Орон сууцаа сонгох</h2>
            <p>
              Блок дээр хулганаа аваачиж товч мэдээлэл, товшиж дэлгэрэнгүйг
              хараарай.
            </p>
          </div>
          <a href="#layouts">
            Байрны төлөвлөлт <ArrowDown size={16} />
          </a>
        </div>
      )}
      <header className="masterplan-toolbar">
        {fullPage && (
          <div className="masterplan-page-brand">
            <Building2 size={28} strokeWidth={1.4} aria-hidden="true" />
            <div>
              <h1 id="masterplan-heading">Mgl Plaza</h1>
              <p>БЛОК → ДАВХАР → БАЙР</p>
            </div>
          </div>
        )}
        <span className="masterplan-instruction">
          <MousePointer2 size={15} />{" "}
          {active
            ? `${active.label} блок сонгосон`
            : "Зураг дээрээс блок сонгоорой"}
        </span>
        <span className="masterplan-data-label">
          {inventory.mode === "provisional"
            ? "Mgl Plaza · Танилцуулгын мэдээлэл"
            : inventory.mode === "error"
              ? "Мэдээлэл ачаалахад алдаа гарлаа"
              : "Нийтлэгдсэн байрны бүртгэл"}
        </span>
        {fullPage && (
          <Link
            href="/building/projects/euro-plaza?view=details"
            className="masterplan-page-details"
          >
            Төслийн тухай <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        )}
      </header>
      <div className={`masterplan-workspace${active ? " has-selection" : ""}`}>
        <div
          className="masterplan-image-scroll"
          style={
            fullPage
              ? { backgroundImage: `url("${masterplanBackdrop}")` }
              : undefined
          }
          ref={imageScroll}
          tabIndex={0}
          aria-label="Хотхоны интерактив зураг. Жижиг дэлгэц дээр хажуу тийш гүйлгэнэ."
        >
          <div
            className="masterplan-canvas"
            aria-busy={imageState === "loading"}
          >
            <Image
              src={asset("vision-mgl-mall-surrounding-parking.png")}
              alt="Хотхоны ерөнхий төлөвлөлт. Хамгийн урд барилга нь Mgl Plaza."
              width={1672}
              height={941}
              sizes={
                fullPage
                  ? "(max-width: 760px) 1500px, 100vw"
                  : "(max-width: 760px) 900px, 100vw"
              }
              preload={fullPage}
              onLoad={() => setImageState("ready")}
              onError={() => setImageState("error")}
            />
            {imageState === "loading" && (
              <span className="masterplan-image-status" role="status">
                Зураг ачаалж байна…
              </span>
            )}
            {imageState === "error" && (
              <p className="masterplan-image-status" role="alert">
                Зураг ачаалсангүй. Доорх жагсаалтаас блок сонгоно уу.
              </p>
            )}
            {imageState !== "error" &&
              mapBlocks.map((marker) => (
                <div
                  key={marker.key}
                  className={`masterplan-pin${marker.y > 50 ? " preview-above" : ""}${marker.x > 65 ? " preview-left" : ""}${previewDismissed || activeKey ? " preview-hidden" : ""}`}
                  style={{ left: `${marker.x}%`, top: `${marker.y}%` }}
                  onPointerEnter={() => setPreviewDismissed(false)}
                >
                  <button
                    ref={(element) => {
                      if (element) buttons.current.set(marker.key, element);
                      else buttons.current.delete(marker.key);
                    }}
                    type="button"
                    className={`masterplan-marker${inventory.blocks[marker.key] ? " has-data" : ""}`}
                    aria-describedby={
                      !previewDismissed && !activeKey
                        ? `block-preview-${marker.key}`
                        : undefined
                    }
                    aria-label={`${marker.label} блок${inventory.blocks[marker.key] ? ", мэдээлэлтэй" : ", бүртгэл хүлээгдэж байна"}`}
                    aria-expanded={activeKey === marker.key}
                    aria-controls={
                      activeKey === marker.key ? "elevation-title" : undefined
                    }
                    onClick={() => selectBlock(marker)}
                    onBlur={() => setPreviewDismissed(false)}
                  >
                    {marker.label}
                    <span className="masterplan-marker-stem" />
                  </button>
                  {marker.key === "B04" && (
                    <Link
                      href="/building/projects/euro-plaza/introduction"
                      className="masterplan-introduction"
                      aria-label="MGL Plaza доторх MGL MALL танилцуулга"
                    >
                      Танилцуулга ↗
                    </Link>
                  )}
                  <BlockHoverCard
                    marker={marker}
                    block={inventory.blocks[marker.key]}
                  />
                </div>
              ))}
            <span className="masterplan-image-credit">
              MGL RESIDENCES · ЕРӨНХИЙ ТӨЛӨВЛӨЛТ
            </span>
          </div>
        </div>
        {active && (
          <BlockElevationView
            marker={active}
            block={inventory.blocks[active.key]}
            onClose={closePanel}
          />
        )}
      </div>
      <div
        className="masterplan-block-list"
        role="group"
        aria-label="Блокийн жагсаалт"
      >
        {mapBlocks.map((marker) => (
          <button
            key={marker.key}
            type="button"
            aria-pressed={activeKey === marker.key}
            onClick={() => selectBlock(marker)}
          >
            {marker.label}
            {inventory.blocks[marker.key] &&
              (fullPage ? (
                <span className="masterplan-available-dot" aria-hidden="true" />
              ) : (
                <span> · Мэдээлэлтэй</span>
              ))}
          </button>
        ))}
      </div>
      <p className={fullPage ? "sr-only" : "masterplan-help"}>
        Mgl Plaza — хамгийн урд барилга. Бусад блокийн дугаар түр
        тэмдэглэгээтэй. Зураг дээрх товчийг дарж мэдээллийг нээлттэй байлгана.
        Хаах: Esc.
        {inventory.mode === "provisional" &&
          " Mgl Plaza-ийн илгээсэн мэдээллийг оруулсан."}
      </p>
    </section>
  );
}
