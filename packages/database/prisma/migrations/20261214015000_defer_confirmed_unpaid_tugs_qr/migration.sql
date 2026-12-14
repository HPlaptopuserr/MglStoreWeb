-- Support request: the cashier confirmed this exact 12,100 MNT invoice was not paid.
-- Preserve the original checkout/payment; only detach its expired browser order.
DO $$
DECLARE invoice_row RECORD; archive_id TEXT; checkout_id TEXT;
BEGIN
  SELECT * INTO invoice_row FROM "QPayInvoice"
  WHERE id = '3859bd79-9b88-4f10-a6f4-d16a6965785e'
    AND "organizationId" = '6aa49646-85ee-4e36-be79-a63ebb2567ce'
    AND "registerId" = '66f83cbe-8490-4507-bc38-7b38e2e62a3b'
    AND amount = 12100 AND status = 'EXPIRED'
    AND "paidAt" IS NULL AND "consumedAt" IS NULL AND "saleReference" IS NULL
  FOR UPDATE;
  IF NOT FOUND OR invoice_row."webhookPayload"->>'reviewArchiveId' IS NOT NULL THEN RETURN; END IF;
  checkout_id := invoice_row."webhookPayload" #>> '{checkout,clientSaleId}';
  IF checkout_id IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM "CardPaymentAttempt" WHERE "organizationId" = invoice_row."organizationId"
    AND "providerPayload" #>> '{checkout,clientSaleId}' = checkout_id AND status <> 'DECLINED')
    OR EXISTS (SELECT 1 FROM "QPayInvoice" WHERE "organizationId" = invoice_row."organizationId"
      AND id <> invoice_row.id AND "webhookPayload" #>> '{checkout,clientSaleId}' = checkout_id)
    OR EXISTS (SELECT 1 FROM "PosSaleIdempotency" WHERE "organizationId" = invoice_row."organizationId" AND "clientSaleId" = checkout_id)
  THEN RETURN; END IF;
  archive_id := gen_random_uuid()::text;
  INSERT INTO "AuditLog" (id, action, meta, "createdAt") VALUES (archive_id, 'POS_REGISTER_UPDATED',
    jsonb_build_object('event', 'POS_QR_CHECKOUT_SUPPORT_DEFERRED', 'organizationId', invoice_row."organizationId",
      'registerId', invoice_row."registerId", 'invoiceId', invoice_row.id, 'clientSaleId', checkout_id,
      'serverCheckout', invoice_row."webhookPayload"->'checkout', 'originalPaymentPayload', invoice_row."webhookPayload",
      'reason', 'CASHIER_CONFIRMED_UNPAID_ORDER_ABANDONMENT', 'reviewRequired', true, 'financialStateUnchanged', true), now());
  UPDATE "QPayInvoice" SET "webhookPayload" = "webhookPayload" || jsonb_build_object(
    'reviewArchiveId', archive_id, 'checkoutDeferredAt', now()::text, 'reviewRequestedAt', now()::text,
    'requiresPaymentReconciliation', true), "updatedAt" = now()
  WHERE id = invoice_row.id;
END $$;
