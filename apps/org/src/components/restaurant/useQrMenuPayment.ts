"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelPublicRestaurantQPayInvoice,
  getPublicRestaurantQPayStatus,
  type RestaurantPublicQPayInvoice,
  type RestaurantPublicQPayStatus,
  type RestaurantTicket,
} from "@/lib/restaurant-pos-api";

function savedInvoiceId(token: string) {
  if (typeof window === "undefined") return "";
  try {
    return (
      window.sessionStorage.getItem(`restaurant-qr-invoice:${token}`) ||
      window.sessionStorage.getItem(`restaurant-qr-receipt:${token}`) ||
      ""
    );
  } catch {
    return "";
  }
}

function rememberInvoice(token: string, invoiceId: string) {
  try {
    const key = `restaurant-qr-invoice:${token}`;
    if (invoiceId) window.sessionStorage.setItem(key, invoiceId);
    else window.sessionStorage.removeItem(key);
  } catch {
    // Private browsing may block storage. The current checkout still works.
  }
}

/** Restore invoice references only for the QR token being viewed. */
export function useQrMenuPayment(token: string, onPaid: () => void) {
  const [invoiceId, setInvoiceId] = useState(() => savedInvoiceId(token));
  const [invoice, setInvoice] = useState<RestaurantPublicQPayInvoice | null>(
    null,
  );
  const [ticket, setTicket] = useState<RestaurantTicket | null>(null);
  const [receipt, setReceipt] = useState<RestaurantPublicQPayStatus | null>(
    null,
  );
  const [cancelling, setCancelling] = useState(false);
  const cancelInFlight = useRef(false);
  const currentInvoice = useRef(invoiceId);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const checkNow = useRef<
    () => Promise<RestaurantPublicQPayStatus | undefined>
  >(async () => undefined);

  const clear = useCallback(() => {
    currentInvoice.current = "";
    rememberInvoice(token, "");
    setInvoiceId("");
    setInvoice(null);
    setTicket(null);
    setChecking(false);
    setError("");
  }, [token]);

  const track = (created: RestaurantPublicQPayInvoice) => {
    currentInvoice.current = created.invoiceId;
    rememberInvoice(token, created.invoiceId);
    setInvoiceId(created.invoiceId);
    setInvoice(created);
    setTicket(null);
    setError("");
  };

  useEffect(() => {
    if (!invoiceId) return;
    let active = true;
    let finished = false;
    let running = false;
    let timer: number | undefined;

    async function check() {
      if (
        !active ||
        running ||
        cancelInFlight.current ||
        finished ||
        document.visibilityState === "hidden"
      )
        return;
      running = true;
      window.clearTimeout(timer);
      setChecking(true);
      let delay = 3000;
      let poll = true;
      try {
        const result = await getPublicRestaurantQPayStatus(token, invoiceId);
        if (!active || currentInvoice.current !== invoiceId) return;
        setInvoice(result);
        setError("");
        if (result.status === "PAID" && result.ticket) {
          finished = true;
          currentInvoice.current = "";
          rememberInvoice(token, "");
          try {
            window.sessionStorage.setItem(
              `restaurant-qr-receipt:${token}`,
              invoiceId,
            );
          } catch {
            /* Receipt stays on this page. */
          }
          setReceipt(result);
          setTicket(result.ticket);
          onPaid();
        } else if (result.status === "EXPIRED") {
          // A delayed bank confirmation can settle this invoice after expiry.
          // Check again on return or before the customer starts a fresh order.
          poll = false;
        }
        return result;
      } catch (cause) {
        if (!active || currentInvoice.current !== invoiceId) return;
        if (
          cause instanceof Error &&
          "status" in cause &&
          cause.status === 404
        ) {
          finished = true;
          try {
            const key = `restaurant-qr-receipt:${token}`;
            if (window.sessionStorage.getItem(key) === invoiceId)
              window.sessionStorage.removeItem(key);
          } catch {
            /* Private browsing can block storage. */
          }
          clear();
          setError("Өмнөх төлбөрийн нэхэмжлэл олдсонгүй.");
        } else {
          delay = 8000;
          setError(
            "Төлбөрийн төлөв авч чадсангүй. Холболтоо шалгаад дахин оролдоорой.",
          );
        }
      } finally {
        running = false;
        if (active) {
          setChecking(false);
          if (!finished && poll) timer = window.setTimeout(check, delay);
        }
      }
    }

    checkNow.current = check;
    void check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
      checkNow.current = async () => undefined;
    };
  }, [clear, invoiceId, onPaid, token]);

  useEffect(() => {
    let previous: string | null = null;
    try {
      previous = window.sessionStorage.getItem(
        `restaurant-qr-receipt:${token}`,
      );
    } catch {
      return;
    }
    if (!previous || previous === currentInvoice.current) return;
    let active = true;
    void getPublicRestaurantQPayStatus(token, previous)
      .then((result) => {
        if (active && result.status === "PAID" && result.ticket)
          setReceipt((existing) => existing ?? result);
      })
      .catch(() => {
        /* A previous receipt must not interrupt the current invoice. */
      });
    return () => {
      active = false;
    };
  }, [token]);

  const pendingReceiptId = receipt?.ebarimtPending ? receipt.invoiceId : null;
  useEffect(() => {
    if (!pendingReceiptId) return;
    const id = pendingReceiptId;
    let active = true;
    let timer: number;
    async function refreshReceipt() {
      try {
        const latest = await getPublicRestaurantQPayStatus(token, id);
        if (active && latest.ticket) setReceipt(latest);
      } catch {
        // The paid order stays available while its fiscal receipt is prepared.
      } finally {
        if (active) timer = window.setTimeout(refreshReceipt, 3000);
      }
    }
    timer = window.setTimeout(refreshReceipt, 3000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [token, pendingReceiptId]);

  async function cancel() {
    if (!invoiceId || invoice?.status !== "PENDING" || cancelInFlight.current)
      return false;
    if (!window.confirm("Одоогийн QR төлбөрийг цуцлаад сагсаа засах уу?"))
      return false;
    cancelInFlight.current = true;
    setCancelling(true);
    let refresh = false;
    try {
      const result = await cancelPublicRestaurantQPayInvoice(token, invoiceId);
      if (!result.cancelled || currentInvoice.current !== invoiceId)
        return false;
      clear();
      return true;
    } catch (cause) {
      if (currentInvoice.current === invoiceId) {
        setError(
          cause instanceof Error ? cause.message : "Төлбөр цуцалж чадсангүй.",
        );
        refresh = true;
      }
      return false;
    } finally {
      cancelInFlight.current = false;
      setCancelling(false);
      if (refresh) void checkNow.current();
    }
  }

  return {
    invoiceId,
    invoice,
    ticket,
    receipt,
    cancel,
    cancelling,
    error,
    checking,
    track,
    clear,
    refresh: () => checkNow.current(),
  };
}
