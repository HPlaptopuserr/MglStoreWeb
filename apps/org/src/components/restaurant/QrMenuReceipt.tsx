import { QrGenerator } from "@mgl/ui";
import type { RestaurantPublicQPayStatus } from "@/lib/restaurant-pos-api";
import { formatRestaurantOrderNumber } from "@/lib/restaurant-order-number";
import { QrMenuDialog } from "./QrMenuDialog";
import { QrReceiptEmailForm } from "./QrReceiptEmailForm";
import styles from "./QrMenu.module.css";

export function QrMenuReceipt({
  receipt,
  token,
  restaurantName,
  onClose,
}: {
  receipt: RestaurantPublicQPayStatus;
  token: string;
  restaurantName: string;
  onClose: () => void;
}) {
  return (
    <QrMenuDialog
      title="Төлбөр амжилттай"
      subtitle={
        receipt.receiptNo ? `Баримт № ${receipt.receiptNo}` : restaurantName
      }
      onClose={onClose}
      footer={
        <button
          type="button"
          onClick={onClose}
          className={`${styles.primary} min-h-12 w-full rounded-xl px-4 text-sm font-bold`}
        >
          Хаах
        </button>
      }
    >
      {receipt.ticket && (
        <p className="text-sm font-bold">
          Захиалга №{" "}
          {formatRestaurantOrderNumber(
            receipt.ticket.ticketNo,
            receipt.ticket.id,
          )}{" "}
          · {receipt.ticket.orderMode === "DELIVERY" ? "Хүргэлт" : "Ширээнд"}
        </p>
      )}
      {receipt.ebarimt?.qrData ? (
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <p className="text-sm font-semibold">
            eBarimt апп-аараа QR кодыг уншуулна уу
          </p>
          <div
            className="rounded-xl bg-white p-3"
            aria-label="eBarimt баримтын QR код"
          >
            <QrGenerator value={receipt.ebarimt.qrData} size={200} level="M" />
          </div>
          {receipt.ebarimt.lottery && (
            <p className="text-xs text-stone-600">
              Сугалааны дугаар {receipt.ebarimt.lottery}
            </p>
          )}
        </div>
      ) : (
        <p role="status" className="py-5 text-center text-sm text-stone-600">
          {receipt.ebarimtPending
            ? "eBarimt бэлтгэж байна…"
            : "eBarimt-ын QR код одоогоор бэлэн биш байна."}
        </p>
      )}
      <QrReceiptEmailForm
        key={receipt.invoiceId}
        token={token}
        invoiceId={receipt.invoiceId}
        restaurantName={restaurantName}
        receiptReady={Boolean(receipt.ebarimt?.qrData)}
      />
    </QrMenuDialog>
  );
}
