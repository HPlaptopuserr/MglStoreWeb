import clubMembershipRoutes from "./club-membership.routes";
import minuWebhookRoutes from "./minu-webhook.routes";
import posOperationsRoutes from "./pos-operations.routes";
import posDeviceRoutes from "./pos-device.routes";
import posSetupRoutes from "./pos-setup.routes";
import qrFiscalRecoveryRoutes from "./qr-fiscal-recovery.routes";
import bridgePairingRoutes from "./bridge-pairing.routes";
import checkoutRecoveryArchiveRoutes from "./checkout-recovery-archive.routes";
import ebarimtVatRecoveryRoutes from "./ebarimt-vat-recovery.routes";
import quickRestockRoutes from "./quick-restock.routes";
import { Router, type Router as ExpressRouter } from "express";
import cardPaymentsRoutes from "./card-payments.routes";
import cardRecoveryRoutes from "./card-recovery.routes";
import deferredCardRoutes from "./deferred-card.routes";
import qpayRoutes from "./qpay.routes";
import salesRoutes from "./sales.routes";
import shiftsRoutes from "./shifts.routes";
import catalogRoutes from "./catalog.routes";
import registersRoutes from "./registers.routes";
import restaurantRoutes from "./restaurant.routes";
import goodsReceiptsRoutes from "./goods-receipts.routes";
import cafeDailyStockRoutes from "./cafe-daily-stock.routes";
import cafeRegularCustomerRoutes from "./cafe-regular-customers.routes";
import contractMealsRoutes from "./contract-meals.routes";

import stocktakesRoutes from "./stocktakes.routes";

import creditCustomersRoutes from "./credit-customers.routes";
import creditVoucherRoutes from "./credit-vouchers.routes";

import incomingDispatchesRoutes from "./incoming-dispatches.routes";

const router: ExpressRouter = Router();
router.use(clubMembershipRoutes);
router.use(minuWebhookRoutes);
router.use(posOperationsRoutes);
router.use(posDeviceRoutes);
router.use(posSetupRoutes);
router.use(bridgePairingRoutes);
router.use(checkoutRecoveryArchiveRoutes);
router.use(ebarimtVatRecoveryRoutes);
router.use(incomingDispatchesRoutes);

router.use(stocktakesRoutes);
router.use(quickRestockRoutes);
router.use(creditCustomersRoutes);
router.use(creditVoucherRoutes);
router.use(cardRecoveryRoutes);
router.use(deferredCardRoutes);
router.use(cardPaymentsRoutes);
router.use(qpayRoutes);
router.use(qrFiscalRecoveryRoutes);
router.use(salesRoutes);
router.use(shiftsRoutes);
router.use(catalogRoutes);
router.use(registersRoutes);
router.use(restaurantRoutes);
router.use(goodsReceiptsRoutes);
router.use(cafeDailyStockRoutes);
router.use(cafeRegularCustomerRoutes);
router.use(contractMealsRoutes);

export default router;
