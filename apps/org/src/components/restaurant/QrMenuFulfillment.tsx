import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Truck, Utensils } from "lucide-react";
import {
  normalizeRestaurantDeliveryPhone,
  parseRestaurantQrFulfillment,
  RESTAURANT_DELIVERY_ADDRESS_MAX_LENGTH,
  type RestaurantQrFulfillment,
  type RestaurantQrOrderMode,
} from "@mgl/types";
import { QrMenuDialog } from "./QrMenuDialog";
import styles from "./QrMenu.module.css";

export type QrOrderDetails = {
  mode: RestaurantQrOrderMode;
  address: string;
  phone: string;
  note: string;
};

type FulfillmentFormProps = {
  id: string;
  details: QrOrderDetails;
  onDetails: (details: QrOrderDetails) => void;
  onSubmit: (fulfillment: RestaurantQrFulfillment) => void;
  busy?: boolean;
  hideLegend?: boolean;
  deliveryOnly?: boolean;
  children?: ReactNode;
};

export function QrMenuFulfillmentForm({
  id,
  details,
  onDetails,
  onSubmit,
  busy = false,
  hideLegend = false,
  deliveryOnly = false,
  children,
}: FulfillmentFormProps) {
  const addressRef = useRef<HTMLTextAreaElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const [attempted, setAttempted] = useState(false);
  const delivery = deliveryOnly || details.mode === "DELIVERY";
  const fulfillment = parseRestaurantQrFulfillment(
    deliveryOnly ? "DELIVERY" : details.mode,
    details.address,
  );
  const phone = deliveryOnly
    ? normalizeRestaurantDeliveryPhone(details.phone)
    : null;
  const addressInvalid = delivery && attempted && !fulfillment;
  const phoneInvalid = deliveryOnly && attempted && !phone;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!fulfillment || (deliveryOnly && !phone)) {
      setAttempted(true);
      if (!fulfillment) addressRef.current?.focus();
      else phoneRef.current?.focus();
      return;
    }
    onSubmit(fulfillment);
  }

  return (
    <form id={id} noValidate onSubmit={submit} className="space-y-6">
      <fieldset disabled={busy} className="min-w-0">
        <legend
          className={
            hideLegend || deliveryOnly ? "sr-only" : "text-base font-bold"
          }
        >
          {deliveryOnly ? "Хүргэлтийн мэдээлэл" : "Захиалгаа хэрхэн авах вэ?"}
        </legend>
        {!deliveryOnly && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["DINE_IN", "DELIVERY"] as const).map((mode) => {
              const active = details.mode === mode;
              const Icon = mode === "DELIVERY" ? Truck : Utensils;
              return (
                <label key={mode} className="relative min-w-0 cursor-pointer">
                  <input
                    type="radio"
                    name={`${id}-mode`}
                    value={mode}
                    checked={active}
                    onChange={() => {
                      setAttempted(false);
                      onDetails({ ...details, mode });
                    }}
                    className="sr-only"
                  />
                  <span
                    className={`${styles.option} flex min-h-12 items-center gap-1 rounded-xl px-2 text-sm font-bold min-[23rem]:gap-2 min-[23rem]:px-3`}
                  >
                    <Icon size={17} aria-hidden="true" className="shrink-0" />
                    {mode === "DELIVERY" ? "Хүргэлтээр" : "Ширээнд"}
                    {active && (
                      <Check
                        size={15}
                        aria-hidden="true"
                        className="ml-auto shrink-0"
                      />
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        )}
        {delivery && (
          <div className="mt-4">
            <label htmlFor={`${id}-address`} className="text-sm font-bold">
              Хүргэлтийн хаяг
            </label>
            <p
              id={`${id}-hint`}
              className="mt-1 text-sm leading-5 text-stone-600"
            >
              Дүүрэг, хороо, гудамж, байрны дугаараа бичээрэй. Орц, тоот байвал
              нэмээрэй.
            </p>
            <textarea
              id={`${id}-address`}
              ref={addressRef}
              name="deliveryAddress"
              autoComplete="street-address"
              required
              maxLength={RESTAURANT_DELIVERY_ADDRESS_MAX_LENGTH}
              rows={3}
              value={details.address}
              onChange={(event) =>
                onDetails({ ...details, address: event.target.value })
              }
              placeholder="СБД, 8-р хороо, Бага тойруу, 12-р байр, 2-р орц, 34 тоот"
              aria-invalid={addressInvalid}
              aria-describedby={
                addressInvalid ? `${id}-hint ${id}-error` : `${id}-hint`
              }
              className={`${styles.textField} mt-2 resize-y`}
            />
            {addressInvalid && (
              <p
                id={`${id}-error`}
                role="alert"
                className="mt-1.5 text-sm font-semibold text-rose-700"
              >
                Хоолоо хүргүүлэх хаягаа бичнэ үү.
              </p>
            )}
          </div>
        )}
        {deliveryOnly && (
          <div className="mt-4">
            <label htmlFor={`${id}-phone`} className="text-sm font-bold">
              Холбогдох утасны дугаар
            </label>
            <input
              id={`${id}-phone`}
              ref={phoneRef}
              name="deliveryPhone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              value={details.phone}
              onChange={(event) =>
                onDetails({ ...details, phone: event.target.value })
              }
              placeholder="9911 2233"
              aria-invalid={phoneInvalid}
              aria-describedby={phoneInvalid ? `${id}-phone-error` : undefined}
              className={`${styles.textField} mt-2`}
            />
            {phoneInvalid && (
              <p
                id={`${id}-phone-error`}
                role="alert"
                className="mt-1.5 text-sm font-semibold text-rose-700"
              >
                Утасны дугаараа 8 оронтой оруулна уу.
              </p>
            )}
          </div>
        )}
      </fieldset>
      {children}
    </form>
  );
}

type FulfillmentDialogProps = {
  details: QrOrderDetails;
  branchName: string;
  deliveryOnly: boolean;
  onSave: (details: QrOrderDetails) => void;
  onClose: () => void;
};

export function QrMenuFulfillmentDialog({
  details,
  branchName,
  deliveryOnly,
  onSave,
  onClose,
}: FulfillmentDialogProps) {
  const formId = useId();
  const [draft, setDraft] = useState(details);
  return (
    <QrMenuDialog
      title={deliveryOnly ? "Хүргэлтийн мэдээлэл" : "Захиалга авах хэлбэр"}
      subtitle={branchName}
      onClose={onClose}
      footer={
        <button
          type="submit"
          form={formId}
          className={`${styles.primary} flex min-h-12 w-full items-center justify-center rounded-xl px-4 text-sm font-bold`}
        >
          Хадгалах
        </button>
      }
    >
      <QrMenuFulfillmentForm
        id={formId}
        details={draft}
        onDetails={setDraft}
        hideLegend
        deliveryOnly={deliveryOnly}
        onSubmit={() =>
          onSave({
            ...draft,
            address: draft.address.trim(),
            phone: draft.phone.trim(),
          })
        }
      />
    </QrMenuDialog>
  );
}
