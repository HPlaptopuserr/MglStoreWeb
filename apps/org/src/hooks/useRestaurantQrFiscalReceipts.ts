"use client";

import { useEffect, useState } from "react";
import type { PosReceipt } from "@mgl/types";
import { API, authFetch } from "@/lib/api";
import {
  attachEbarimtReceipt, issueLocalEbarimtReceipt, sendLocalEbarimtData,
  type AttachEbarimtPayload,
} from "@/lib/ebarimt";
import type { RestaurantPosRegister } from "@/lib/restaurant-pos-api";

const endpoint = "/pos/payments/qpay/pending-receipts";
type FiscalReceipt = { invoiceId: string; receipt: PosReceipt };

async function issuePendingReceipt(item: FiscalReceipt, register: RestaurantPosRegister, signal: AbortSignal) {
  const key = `mglstore.org.qr-fiscal-result:${register.organizationId}:${item.receipt.id}`;
  return navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock || signal.aborted) return false;
    const saved = localStorage.getItem(key);
    if (saved) {
      await attachEbarimtReceipt(item.receipt.id, JSON.parse(saved) as AttachEbarimtPayload);
      localStorage.removeItem(key);
      return true;
    }
    const payload = await issueLocalEbarimtReceipt(item.receipt,
      [{ method: "QR", amount: item.receipt.grandTotal }], register, { type: "B2C" }, async () => {
        if (signal.aborted) throw new Error("Кассын сонголт өөрчлөгдлөө.");
        const response = await authFetch(
          `${API}${endpoint}/${encodeURIComponent(item.invoiceId)}/claim`, {
            method: "POST", body: JSON.stringify({
              saleId: item.receipt.id, requestId: crypto.randomUUID(),
            }),
          },
        );
        const claim: { claimed?: boolean; resumed?: boolean } = await response.json();
        if (!response.ok || !claim.claimed || claim.resumed) {
          throw new Error("eBarimt хүсэлтийг дахин илгээхээс сэргийлж түр зогсоолоо.");
        }
      },
    );
    localStorage.setItem(key, JSON.stringify(payload));
    await attachEbarimtReceipt(item.receipt.id, payload);
    localStorage.removeItem(key);
    return true;
  });
}

export function useRestaurantQrFiscalReceipts(register: RestaurantPosRegister | null) {
  const [state, setState] = useState({ pending: 0, issue: "" });
  useEffect(() => {
    setState({ pending: 0, issue: "" });
    if (!register?.ebarimtEnabled) return;
    const controller = new AbortController();
    let running = false;
    const load = async () => {
      if (running || controller.signal.aborted) return;
      running = true;
      try {
        const query = new URLSearchParams({ registerId: register.id, source: "RESTAURANT_QR_MENU" });
        const response = await authFetch(`${API}${endpoint}?${query}`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) return;
        const { receipts } = await response.json() as { receipts: FiscalReceipt[] };
        if (controller.signal.aborted) return;
        if (!navigator.locks) {
          setState({
            pending: receipts.length,
            issue: receipts.length ? "Баримт боловсруулахын тулд кассаа шинэчилсэн Chrome эсвэл Edge дээр нээнэ үү." : "",
          });
          return;
        }

        let issued = 0;
        let issue = "";
        for (const item of receipts) {
          if (controller.signal.aborted) break;
          try {
            if (await issuePendingReceipt(item, register, controller.signal)) issued += 1;
          } catch {
            issue = "eBarimt баримтыг баталгаажуулж чадсангүй. Кассын PosAPI холболт эсвэл өмнөх хүсэлтээ шалгана уу.";
          }
        }
        if (!controller.signal.aborted) setState({ pending: receipts.length - issued, issue });
        if (issued > 0) void sendLocalEbarimtData(register).catch(() => null);
      } finally {
        running = false;
      }
    };
    const poll = () => { void load().catch(() => null); };
    poll();
    const timer = window.setInterval(poll, 5_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [register]);
  return state;
}
