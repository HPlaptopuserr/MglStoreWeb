"use client";

import { useEffect, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import type { PosCreditVoucherBalance } from "@mgl/types";
import { API } from "@/lib/api";
import { GiftScene } from "./GiftScene";
import styles from "./gift.module.css";

export function GiftVoucher({ code }: { code: string | null }) {
  const [balance, setBalance] = useState<PosCreditVoucherBalance | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!code) return;
    let request: AbortController | undefined;
    const refresh = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setError("");
      try {
        const response = await fetch(`${API}/pos/credit-vouchers/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
          cache: "no-store",
          credentials: "omit",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(12_000),
          ]),
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setBalance(null);
          setError(
            response.status === 404
              ? "Эрхийн бичиг олдсонгүй."
              : "Үлдэгдлийг шалгаж чадсангүй.",
          );
          return;
        }
        const data: PosCreditVoucherBalance = await response.json();
        if (!controller.signal.aborted) setBalance(data);
      } catch {
        if (!controller.signal.aborted) {
          setBalance(null);
          setError("Холболтоо шалгаад дахин оролдоно уу.");
        }
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      request?.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [code, retry]);

  return (
    <div className={styles.page} lang="mn">
      <article className={styles.gift}>
        <GiftScene />
        <section className={styles.ticket} aria-live="polite">
          {!code || error ? (
            <div className={styles.message} role="alert">
              <p>{error || "Эрхийн бичиг олдсонгүй."}</p>
              {code && (
                <button type="button" onClick={() => setRetry(retry + 1)}>
                  Дахин шалгах
                </button>
              )}
            </div>
          ) : !balance ? (
            <p role="status" className={styles.message}>
              Эрхийн бичгийг шалгаж байна…
            </p>
          ) : (
            <>
              <h2>{balance.store} дээр ашиглах эрхийн бичиг</h2>
              <p className={styles.amount}>
                {balance.amount.toLocaleString("mn-MN")} <span>₮</span>
              </p>
              {balance.remaining > 0 ? (
                <>
                  {balance.remaining < balance.amount && (
                    <p className={styles.balance}>
                      Үлдэгдэл {balance.remaining.toLocaleString("mn-MN")} ₮
                    </p>
                  )}
                  <QRCodeCanvas
                    value={code}
                    size={196}
                    marginSize={4}
                    level="Q"
                    fgColor="#001b4d"
                    title="Кассанд уншуулах QR код"
                  />
                  <p className={styles.hint}>
                    Кассанд энэ QR кодыг уншуулаарай
                  </p>
                </>
              ) : (
                <p className={styles.finished}>Дууссан байна</p>
              )}
            </>
          )}
        </section>
      </article>
    </div>
  );
}
