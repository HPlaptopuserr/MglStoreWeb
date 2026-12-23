import { shouldStartBackgroundJobs } from "./config/background-jobs";
import networkCouponRoutes from "./routes/business/network-coupon.routes";
import { posServiceObservation } from "./middleware/pos-service-observation";
import { reconcilePendingPosQrPayments } from "./services/pos-qpay-lifecycle";
import { reconcileResolvedPosReservations } from "./services/pos-reservation-reconciliation";
import borrowerCreditAccountRoutes from "./routes/operations/pos/borrower-credit-account.routes";
import warehouseViewerRoutes from "./routes/operations/warehouse-viewer.routes";
import reelUploadRoutes from "./routes/content/reel-uploads.routes";
import { startReelUploadWorker } from "./services/reel-upload/worker";
import "./config/env";
import officeMailDirectoryRoutes from "./routes/officemail/directory.routes";
import sohRoutes from "./routes/soh";
import { processSohSchedules } from "./services/soh/reminders";
import { organizationGroupRoutes } from "./routes/organization-groups";
import { restrictKitchenMember } from "./middleware/kitchen-access";
import { reconcileRetailPayments } from "./services/warehouse-retail.service";
import { reconcilePendingMinuCards } from "./services/minu-card-reconciliation";
import { processMentorBookings } from "./services/mentor-bookings";
import { processWorkforceMailQueue } from "./services/workforce/mail-worker";
import { workforceIntegrationRouter } from "./routes/workforce/integration.routes";
import { workforceBillingPublicRouter } from "./routes/workforce/billing.routes";
import { officeRoutes } from "./routes/office";
import { workforceRoutes, workforceAdminRouter } from "./routes/workforce";
import { employeeCompensationRoutes } from "./routes/business/employee-compensation.routes";
import { employmentContractsRoutes } from "./routes/business/employment-contracts.routes";
import productHistoryRoutes from "./routes/operations/product-history.routes";
import esimRoutes, {
  reconcileEsimPurchases,
  esimAdminRoutes,
} from "./routes/esim";
import buildingRoutes from "./routes/building";
import miniAppAdminRoutes from "./routes/store/mini-app-admin.routes";
import warehouseRetailRoutes from "./routes/store/warehouse-retail.routes";
import miniAppCatalogRoutes from "./routes/store/mini-app-catalog.routes";
import storeOwnerProRoutes from "./routes/store/store-owner-pro.routes";
import visualSearchRoutes from "./routes/catalog/visual-search.routes";
import { startVisualSearchWorker } from "./services/visual-search/visual-search-worker";

import express from "express";
import nomadPaymentRoutes from "./routes/public/nomad-payment.routes";
import multer from "multer";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { prisma } from "@mgl/database";
import contractRoutes from "./routes/contract/contract.routes";
import { cancelExpiredStoreCheckouts } from "./services/store-checkout-expiration.service";
import {
  authRoutes,
  associationRoutes,
  businessDashboardRoutes,
  investorRoutes,
  orgJoinRoutes,
  orgMemberRoutes,
  orgTaskRoutes,
  orgAccessPinRoutes,
  orgGamesRoutes,
  partnerRequestRoutes,
  partnerRoutes,
  personalOrganizationRoutes,
  vendorSetupRoutes,
  warehouseSetupRoutes,
  salesRepresentativeRoutes,
  qualityRoutes,
  businessCategoriesRoutes,
  productsRoutes,
  reelsRoutes,
  servicePostsRoutes,
  postsRoutes,
  vendorContentReviewRoutes,
  jobApplicationRoutes,
  jobPositionRoutes,
  posRoutes,
  serviceRequestsRoutes,
  stockRequestsRoutes,
  warehousesRoutes,
  warehouseGoodsReceiptsRoutes,
  warehouseTransfersRoutes,
  deliveriesRoutes,
  deliveryPartnershipsRoutes,
  dashboardRoutes,
  siteSettingsRoutes,
  teamRoutes,
  formRoutes,
  attendanceRoutes,
  chatRoutes,
  dmRoutes,
  createDmRouter,
  storeCheckoutRoutes,
  vendorOrderRoutes,
  storeLoyaltyRoutes,
  storeBranchRoutes,
  hypermarketRoutes,
  vendorMerchantRoutes,
  vendorUpgradeRoutes,
  vendorCardTerminalRoutes,
  upgradePlansRoutes,
  adminGrantPlanRoutes,
  appVersionRoutes,
  metaMarketingRoutes,
} from "./routes";

const app = express();
app.use(posServiceObservation);
const isProduction = process.env.NODE_ENV === "production";
const contentAndMailJobsEnabled = shouldStartBackgroundJobs(process.env);

// Render sits behind a reverse proxy — trust it so rate-limit can see real IPs
if (isProduction) {
  app.set("trust proxy", 1);
}
const isLocalRequest = (ip?: string) =>
  ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

app.use("/pay", nomadPaymentRoutes);

const defaultAllowedOrigins = [
  "http://mglstore.mn:3002",
  "http://admin.mglstore.mn:3003",
  "http://vendor.mglstore.mn:3004",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
  "http://localhost:3003",
  "https://mgl-web-n7wg.onrender.com",
  "https://mgl-admin.onrender.com",
  "https://mgl-vendor.onrender.com",
  "https://mgl-warehouse.onrender.com",
  "https://mglstore.mn",
  "https://www.mglstore.mn",
  "https://admin.mglstore.mn",
  "https://vendor.mglstore.mn",
  "https://warehouse.mglstore.mn",
  "https://org.mglstore.mn",
  "https://mgl-org.onrender.com",
];

const envAllowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",")
      .map((o) => o.trim())
      .filter(Boolean)
  : [];

const allowedOrigins = Array.from(
  new Set([...defaultAllowedOrigins, ...envAllowedOrigins]),
);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (mobile apps, Postman, etc.)
      if (!origin) return callback(null, true);
      // Allow localhost only in development
      if (!isProduction && origin.startsWith("http://localhost:"))
        return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
    exposedHeaders: ["ETag", "X-MGL-Catalog-Count"],
  }),
);

// The mobile apps keep chat/call state fresh while they are in the foreground.
// A small IP-only limit also groups every employee behind the same office/NAT IP,
// so 200 requests was exhausted by a single active chat in a few minutes.
const globalRateLimitMax = Number(process.env.GLOBAL_RATE_LIMIT_MAX || 3000);
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: globalRateLimitMax,
    skip: (req) =>
      req.method === "OPTIONS" || (!isProduction && isLocalRequest(req.ip)),
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Хэт олон хүсэлт илгээлээ. Түр хүлээнэ үү." },
  }),
);
app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ limit: "20mb", extended: true }));
app.use("/internal/officemail", officeMailDirectoryRoutes);

app.use(["/api", "/auth"], restrictKitchenMember);

app.use("/api", partnerRequestRoutes);
app.use("/api", associationRoutes);
app.use("/api", businessDashboardRoutes);
app.use("/api/business/organizations/:organizationId/coupons", networkCouponRoutes);
app.use("/api/building", buildingRoutes);
app.use("/api/soh", sohRoutes);
app.use("/api", partnerRoutes);
app.use("/api", orgJoinRoutes);
app.use("/api", employmentContractsRoutes);
app.use("/api", employeeCompensationRoutes);
app.use("/api", orgMemberRoutes);
app.use("/api", orgTaskRoutes);
app.use("/api", orgAccessPinRoutes);
app.use("/api", orgGamesRoutes);
app.use("/api", personalOrganizationRoutes);
app.use("/api", businessCategoriesRoutes);
app.use("/api", dashboardRoutes);
app.use("/api", jobApplicationRoutes);
app.use("/api", jobPositionRoutes);
app.use("/api", posRoutes);
app.use("/api", borrowerCreditAccountRoutes);
app.use("/api/mobile", posRoutes);
app.use("/api", serviceRequestsRoutes);
app.use("/api", warehouseViewerRoutes);
app.use("/api", warehousesRoutes);
app.use("/api", warehouseGoodsReceiptsRoutes);
app.use("/api", warehouseTransfersRoutes);
app.use("/api", productHistoryRoutes);
app.use("/api", deliveriesRoutes);
app.use("/api", deliveryPartnershipsRoutes);
app.use("/api", stockRequestsRoutes);
app.use("/api", vendorSetupRoutes);
app.use("/api", warehouseSetupRoutes);
app.use("/api", investorRoutes);
app.use("/api", siteSettingsRoutes);
app.use("/api", teamRoutes);
app.use("/api", productsRoutes);
app.use("/api", visualSearchRoutes);
app.use("/api", reelUploadRoutes);
app.use("/api", reelsRoutes);
app.use("/api", servicePostsRoutes);
app.use("/api", postsRoutes);
app.use("/api", vendorContentReviewRoutes);
app.use("/api", formRoutes);
app.use("/api", attendanceRoutes);
app.use("/api", workforceIntegrationRouter);
app.use("/api", workforceBillingPublicRouter);
app.use("/api", officeRoutes);
app.use("/api", workforceRoutes);
app.use("/api", organizationGroupRoutes);
app.use("/api", workforceAdminRouter);
app.use("/api", salesRepresentativeRoutes);
app.use("/api", qualityRoutes);
app.use("/api", chatRoutes);
app.use("/api", dmRoutes);
app.use("/api/store", createDmRouter("STORE"));
app.use("/api", storeCheckoutRoutes);
app.use("/api", esimRoutes);
app.use("/api", esimAdminRoutes);
app.use("/api", vendorOrderRoutes);
app.use("/api", storeLoyaltyRoutes);
app.use("/api", storeBranchRoutes);
app.use("/api", hypermarketRoutes);
app.use("/api", miniAppAdminRoutes);
app.use("/api", miniAppCatalogRoutes);
app.use("/api", storeOwnerProRoutes);
app.use("/api", warehouseRetailRoutes);
app.use("/api", vendorMerchantRoutes);
app.use("/api", vendorUpgradeRoutes);
app.use("/api", vendorCardTerminalRoutes);
app.use("/api", upgradePlansRoutes);
app.use("/api", adminGrantPlanRoutes);
app.use("/api", appVersionRoutes);
app.use("/api", metaMarketingRoutes);
app.use("/api", contractRoutes);

app.get("/", (_req, res) => {
  res.send("API is running...");
});

app.use("/auth", authRoutes);
app.use("/api/auth", authRoutes);

app.use(
  (
    error: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    if (error instanceof multer.MulterError) {
      const message =
        error.code === "LIMIT_FILE_SIZE"
          ? "Зургийн хэмжээ 5 MB-аас бага байх ёстой"
          : "Зураг upload хийх хүсэлт буруу байна";
      return res.status(413).json({ code: error.code, message });
    }

    if (
      error instanceof Error &&
      error.message.startsWith("Зөвхөн JPG, PNG, WebP, GIF")
    ) {
      return res.status(400).json({
        code: "UNSUPPORTED_IMAGE_TYPE",
        message: error.message,
      });
    }

    const requestError = error as {
      status?: number;
      statusCode?: number;
      type?: string;
    };
    if (
      requestError?.type === "entity.too.large" ||
      requestError?.status === 413 ||
      requestError?.statusCode === 413
    ) {
      return res.status(413).json({
        code: "PAYLOAD_TOO_LARGE",
        message:
          "Илгээж буй мэдээлэл хэт том байна. Зургуудаа тусад нь upload хийнэ үү.",
      });
    }

    console.error("[api] Unhandled request error", error);
    return res.status(500).json({
      code: "INTERNAL_SERVER_ERROR",
      message: "Серверийн алдаа гарлаа",
    });
  },
);

const port = process.env.PORT || 4000;

app.listen(Number(port), "0.0.0.0", () => {
  console.log(`[api] Application is running on: http://0.0.0.0:${port}`);
  if (contentAndMailJobsEnabled) startVisualSearchWorker();
});

const checkoutExpirationTimer = setInterval(() => {
  void cancelExpiredStoreCheckouts().catch((error: unknown) => {
    console.error("[api] Store checkout expiration failed", error);
  });
}, 30_000);
checkoutExpirationTimer.unref();

// Jobs remain recoverable across restarts; database leases coordinate replicas.
let esimReconciliationRunning = false;
const esimReconciliationTimer = setInterval(() => {
  if (esimReconciliationRunning || process.env.ESIM_WORKER_ENABLED !== "true")
    return;
  esimReconciliationRunning = true;
  void reconcileEsimPurchases()
    .catch(() => {
      console.error("[esim] Reconciliation unavailable; pending jobs retained");
    })
    .finally(() => {
      esimReconciliationRunning = false;
    });
}, 15000);
esimReconciliationTimer.unref();

const mentorBookingTimer = setInterval(() => {
  void processMentorBookings().catch(() => console.error("[mentor] booking worker unavailable"));
}, 60_000);
mentorBookingTimer.unref();

if (contentAndMailJobsEnabled) {
  const workforceMailTimer = setInterval(() => {
    void processWorkforceMailQueue();
  }, 60_000);
  workforceMailTimer.unref();
}

let retailReconciliationRunning = false;
const retailReconciliationTimer = setInterval(() => {
  if (retailReconciliationRunning) return;
  retailReconciliationRunning = true;
  void reconcileRetailPayments()
    .catch((error: unknown) => {
      console.error("[warehouse retail] reconciliation unavailable", error);
    })
    .finally(() => {
      retailReconciliationRunning = false;
    });
}, 60_000);
retailReconciliationTimer.unref();

let minuCardReconciliationRunning = false;
const minuCardReconciliationTimer = setInterval(() => {
  if (minuCardReconciliationRunning) return;
  minuCardReconciliationRunning = true;
  void reconcilePendingMinuCards()
    .catch((error: unknown) => {
      console.error("[pos card] Minu reconciliation unavailable", error);
    })
    .finally(() => {
      minuCardReconciliationRunning = false;
    });
}, 15_000);
minuCardReconciliationTimer.unref();

let qrReconciliationRunning = false;
const qrReconciliationTimer = setInterval(() => {
  if (qrReconciliationRunning) return;
  qrReconciliationRunning = true;
  void reconcilePendingPosQrPayments()
    .catch(() => console.error("[pos qr] Reconciliation unavailable; original invoices retained"))
    .finally(() => { qrReconciliationRunning = false; });
}, 15_000);
qrReconciliationTimer.unref();

let reservationReconciliationRunning = false;
const reservationReconciliationTimer = setInterval(() => {
  if (reservationReconciliationRunning) return;
  reservationReconciliationRunning = true;
  void reconcileResolvedPosReservations()
    .catch(() => console.error("[pos stock] Reservation reconciliation unavailable"))
    .finally(() => { reservationReconciliationRunning = false; });
}, 15_000);
reservationReconciliationTimer.unref();
console.info("[pos stock] Reservation reconciliation enabled", { intervalMs: 15_000, batchSize: 25 });


if (contentAndMailJobsEnabled) startReelUploadWorker();

// Durable database claims keep monthly billing and reminders safe across replicas.
const sohScheduleTimer = setInterval(() => {
  void processSohSchedules().catch(() => console.error("[soh] Scheduled processing unavailable"));
}, 60_000);
sohScheduleTimer.unref();
