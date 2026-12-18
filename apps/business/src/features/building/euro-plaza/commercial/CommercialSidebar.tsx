"use client";

import { Download, MousePointer2, X, Phone, Clock3 } from "lucide-react";
import { firstFloorAvailability, salesPhones } from "../content";
import { commercialPricePerM2, money, type MallFloor } from "./model";

interface Props {
  floor: MallFloor | null;
  selected: readonly string[];
  onToggle: (id: string) => void;
  validation: { ok: boolean; message: string };
}
const floorOneLegend = [
  { label: "Худалдаа, үйлчилгээ", color: "#e4edcf" },
  { label: "Нийтийн талбай", color: "#fce7d3" },
  { label: "Шат", color: "#d5dcdf" },
  { label: "Лифт", color: "#ddd3f1" },
  { label: "Ариун цэврийн өрөө", color: "#d1e9f1" },
] as const;

export function CommercialSidebar({
  floor,
  selected,
  onToggle,
  validation,
}: Props) {
  return (
    <aside className="mall-sidebar" aria-label="Талбай ба үнийн мэдээлэл">
      <div className="mall-sidebar-heading">
        <span>ТАНЫ БИЗНЕСИЙН ШИНЭ ХАЯГ</span>
        <h3>{floor?.name ?? "1-р давхар"}</h3>
        <p>{floor ? floor.subtitle : "Худалдаа, үйлчилгээний төлөвлөлт"}</p>
        {floor ? (
          <div className="mall-unit-price">
            <span>1 м²-ийн үнэ</span>
            <strong>{money(commercialPricePerM2)}</strong>
          </div>
        ) : (
          <p className="mall-unavailable" role="status">
            {firstFloorAvailability}
          </p>
        )}
      </div>
      <div className="mall-panel">
        {!floor ? (
          <section className="mall-card">
            <h3>1-р давхрын өнгөт план</h3>
            <p>
              Худалдааны талбай, шат, лифт болон нийтийн хэсгүүдийг өнгөөр
              ялгалаа. Томруулж дэлгэрэнгүй үзээрэй.
            </p>
            <ul
              className="mall-floor-one-legend"
              aria-label="Планын өнгөний тайлбар"
            >
              {floorOneLegend.map((item) => (
                <li key={item.label}>
                  <i style={{ background: item.color }} />
                  {item.label}
                </li>
              ))}
            </ul>
            <p className="mall-note">
              Талбайн дэлгэрэнгүй хуваарилалт удахгүй нэмэгдэнэ.
            </p>
            <a
              className="mall-action"
              href="/building/mgl-mall/floor-1.pdf"
              target="_blank"
              rel="noreferrer"
            >
              <Download size={16} /> Эх PDF нээх
            </a>
          </section>
        ) : selected.length === 0 ? (
          <section className="mall-empty-selection">
            <div className="mall-empty-icon">
              <MousePointer2 size={30} strokeWidth={1.5} />
            </div>
            <h3>Өөрийн талбайг сонгоорой</h3>
            <p>
              План дээрх 1 м² талбайнуудыг дарж сонгоод нийт үнийг хараарай.
            </p>
            <ol>
              <li>
                <b>1</b> Ангиллаар шүүж талбайгаа олох
              </li>
              <li>
                <b>2</b> Зэргэлдээ талбайнуудаа сонгох
              </li>
              <li>
                <b>3</b> Нийт талбай, үнээ харах
              </li>
            </ol>
          </section>
        ) : (
          <>
            <section className="mall-card mall-selection-card">
              <div className="mall-card-title">
                <h3>Таны сонгосон талбай</h3>
                <span className="mall-selection-total">
                  {selected.length}
                  <small>м²</small>
                </span>
              </div>
              <div className="mall-selected-list">
                {selected.map((id) => (
                  <button
                    type="button"
                    key={id}
                    onClick={() => onToggle(id)}
                    aria-label={`${id} сонголтыг хасах`}
                  >
                    {id}
                    <X size={12} />
                  </button>
                ))}
              </div>
              <p
                className={`mall-validation${validation.ok ? " is-valid" : ""}`}
                role="status"
              >
                {validation.message}
              </p>
            </section>
            <section
              className="mall-card mall-price-card"
              aria-live="polite"
              aria-atomic="true"
            >
              <h3>Нийт үнэ</h3>
              <output
                className="mall-customer-total"
                aria-label="Сонгосон талбайн нийт үнэ"
              >
                {money(selected.length * commercialPricePerM2)}
              </output>
              <p>
                {selected.length} м² × {money(commercialPricePerM2)}
              </p>
              {!validation.ok && (
                <p className="mall-note">
                  Дээрх тайлбарын дагуу сонголтоо тохируулаарай.
                </p>
              )}
            </section>
          </>
        )}
        <div className="mall-order-next">
          <Clock3 size={18} aria-hidden="true" />
          <div>
            <strong>Онлайн захиалга удахгүй</strong>
            <p>Дэлгэрэнгүй мэдээллийг борлуулалтын албанаас аваарай.</p>
          </div>
        </div>
        <a
          className="mall-action mall-action-primary"
          href={`tel:${salesPhones[0]}`}
        >
          <Phone size={16} /> {salesPhones[0].slice(0, 4)}{" "}
          {salesPhones[0].slice(4)} · Холбогдох
        </a>
      </div>
    </aside>
  );
}
