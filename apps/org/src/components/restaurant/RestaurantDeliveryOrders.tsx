"use client";

import { useEffect, useState } from "react";
import { MapPin, Phone, Truck } from "lucide-react";
import { formatRestaurantOrderNumber } from "@/lib/restaurant-order-number";
import {
  getRestaurantDeliveryOrders,
  type RestaurantDeliveryOrder,
} from "@/lib/restaurant-pos-api";
import { RestaurantKitchenProgress } from "./RestaurantKitchenProgress";

const money = new Intl.NumberFormat("mn-MN");

export function RestaurantDeliveryOrders({ branchId }: { branchId: string }) {
  const [orders, setOrders] = useState<RestaurantDeliveryOrder[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const nextOrders = await getRestaurantDeliveryOrders(
          branchId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setOrders(nextOrders);
        setError("");
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (
          cause instanceof Error &&
          "status" in cause &&
          (cause.status === 401 || cause.status === 403)
        ) {
          setOrders(null);
        }
        setError(
          cause instanceof Error
            ? cause.message
            : "Хүргэлтийн захиалгыг ачаалж чадсангүй.",
        );
      } finally {
        if (!controller.signal.aborted)
          timer = window.setTimeout(refresh, 5_000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [branchId]);

  return (
    <section
      aria-label="Хүргэлтийн захиалга"
      className="mt-2 shrink-0 rounded-lg border border-[#273647] bg-[#122131] px-3 py-2"
    >
      <h2 className="flex items-center gap-2 text-sm font-bold text-slate-100">
        <Truck aria-hidden="true" className="h-4 w-4 text-sky-300" />
        Хүргэлтийн захиалга
        {orders && orders.length > 0 && (
          <span className="text-sky-300">{orders.length}</span>
        )}
      </h2>
      {error && (
        <p role="alert" className="mt-1 text-xs text-amber-200">
          {error}
        </p>
      )}
      {!error && !orders?.length && (
        <p className="mt-1 text-xs text-slate-400">
          {orders
            ? "Хүргэлтийн захиалга алга."
            : "Хүргэлтийн захиалга ачаалж байна…"}
        </p>
      )}
      {orders && orders.length > 0 && (
        <ul
          tabIndex={0}
          aria-label="Салбарын хүргэлтүүд"
          className="mt-2 max-h-36 space-y-2 overflow-y-auto rounded focus-visible:outline-sky-300"
        >
          {orders.map((order) => (
            <li
              key={order.id}
              className="rounded-md bg-[#0d1c2d] px-3 py-2 text-sm text-slate-100"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <strong title={order.ticketNo}>
                  № {formatRestaurantOrderNumber(order.ticketNo, order.id)}
                </strong>
                {order.deliveryPhone && (
                  <a
                    href={`tel:${order.deliveryPhone}`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded font-semibold tabular-nums text-sky-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-sky-300"
                  >
                    <Phone aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span className="sr-only">Залгах </span>
                    {order.deliveryPhone}
                  </a>
                )}
                <span className="ml-auto text-xs font-semibold text-emerald-300">
                  Төлсөн · {money.format(order.total)} ₮
                </span>
              </div>
              <p className="mt-1 flex items-start gap-1.5">
                <MapPin
                  aria-hidden="true"
                  className="mt-0.5 h-4 w-4 shrink-0 text-sky-300"
                />
                <span className="whitespace-pre-line break-words [overflow-wrap:anywhere]">
                  <span className="sr-only">Хүргэлтийн хаяг </span>
                  {order.deliveryAddress}
                </span>
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {order.items
                  .map((item) => `${item.name} × ${item.qty}`)
                  .join(" · ")}
              </p>
              <RestaurantKitchenProgress tickets={order.kitchenTickets} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
