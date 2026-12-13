import type { CheckoutPaymentEntry } from "../components/PosCheckoutView";
import { checkoutRecoveryStorageKey, parseQPayCheckoutSnapshot } from "./qpay-checkout-recovery";

export function canArchivePaidCardCheckout(entries: CheckoutPaymentEntry[]): boolean {
  return entries.length > 0 && entries.every(entry => entry.method === "CARD" &&
    entry.status === "confirmed" && Boolean(entry.attemptId) && Number.isFinite(entry.amount) && entry.amount > 0);
}

export function canArchivePendingCardCheckout(entries: CheckoutPaymentEntry[]): boolean {
  return entries.length === 1 && entries[0]?.method === "CARD" && entries[0].status === "pending" &&
    Boolean(entries[0].attemptId) && Number.isFinite(entries[0].amount) && entries[0].amount > 0;
}

/** Keep the exact basket on the server and in local storage before releasing its active slot. */
export async function archivePaidCardCheckout(input: {
  organizationId: string;
  registerId: string;
  clientSaleId: string;
  archive: (snapshot: string) => Promise<{ archiveId: string }>;
  storage?: Storage;
  pending?: boolean;
}): Promise<string> {
  const storage = input.storage ?? window.localStorage;
  const key = checkoutRecoveryStorageKey(input.organizationId, input.registerId);
  const operation = async () => {
    const snapshot = storage.getItem(key);
    const saved = snapshot ? parseQPayCheckoutSnapshot(snapshot, input.registerId) : null;
    if (!snapshot || !saved || saved.clientSaleId !== input.clientSaleId || saved.registerId !== input.registerId ||
        !saved.cart?.length || saved.creditRepayment || saved.qpayModal || !(input.pending ? canArchivePendingCardCheckout(saved.paymentEntries) : canArchivePaidCardCheckout(saved.paymentEntries)))
      throw new Error("Сагсны мэдээлэл өөрчлөгдсөн байна. Дахин шалгана уу.");
    const { archiveId } = await input.archive(snapshot);
    if (!archiveId?.trim()) throw new Error("Сагс серверт хадгалагдсан нь батлагдаагүй.");
    if (storage.getItem(key) !== snapshot) throw new Error("Сагс өөр цонхонд өөрчлөгдсөн байна. Дахин шалгана уу.");
    const backupKey = `${key}:archived:${archiveId}`;
    const existing = storage.getItem(backupKey);
    if (existing !== null && existing !== snapshot) throw new Error("Сагсны нөөц хуулбар зөрүүтэй байна.");
    storage.setItem(backupKey, snapshot);
    if (storage.getItem(backupKey) !== snapshot) throw new Error("Сагсны нөөц хуулбар хадгалагдсангүй.");
    storage.setItem(`${key}:deferred:${saved.clientSaleId}`, "1");
    storage.removeItem(key);
    return archiveId;
  };
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(key, operation) : operation();
}
