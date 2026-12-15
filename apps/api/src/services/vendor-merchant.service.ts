import { prisma } from "@mgl/database";
import type { QPayMerchantContext } from "./qpay.types";
import {
  buildQuickQrMerchantKey,
  isQuickQrMerchantId,
  redactQPayRegistrationResponse,
} from "./qpay-provider";
import {
  registerQPayMerchantCompany,
  registerQPayMerchantPerson,
  QPayAlreadyRegisteredError,
  type QPayBankAccount,
  type QPayRegisterCompanyParams,
  type QPayRegisterPersonParams,
} from "./qpay";
import {
  SystemQrLocationValidationError,
  registerSystemQrSubMerchant,
  resetSystemQrSubMerchantPassword,
  validateSystemQrCredentials,
  listSystemQrSubMerchants,
  type SystemQrRegisterSubMerchantParams,
} from "./systemqr";
import {
  isSystemQrRegistration001,
  isSystemQrRegistrationDuplicate,
  SYSTEMQR_REGISTRATION_001_MESSAGE,
} from "./systemqr-registration-error";
import {
  decodeSystemQrMerchantAuth,
  encodeSystemQrMerchantAuth,
  isSystemQrMerchantKey,
} from "./systemqr-merchant-auth";

export type ConnectMerchantResult = {
  success: boolean;
  message: string;
  merchantId?: string;
  alreadyRegistered?: boolean;
  code?: "INVALID_LOCATION" | "PROVIDER_REGISTRATION_FAILED";
  upstreamStatus?: string;
};

export type GetMerchantConfigResult = {
  success: boolean;
  config?: QPayMerchantContext | null;
  error?: string;
};

export type MerchantChannel = "POS" | "WEB";

export const normalizeMerchantChannel = (
  value?: string | null,
): MerchantChannel =>
  String(value || "")
    .trim()
    .toUpperCase() === "WEB"
    ? "WEB"
    : "POS";

export const isSystemQrMarker = (value?: string | null) =>
  String(value || "")
    .trim()
    .toUpperCase() === "SYSTEMQR" || isSystemQrMerchantKey(value);

const buildMerchantUpdateData = (
  channel: MerchantChannel,
  data: {
    merchantId?: string | null;
    merchantKey?: string | null;
    invoiceCode?: string | null;
    bankAccounts?: QPayBankAccount[] | null | undefined;
    enabled?: boolean;
    connectedAt?: Date | null;
  },
) => {
  if (channel === "WEB") {
    return {
      webQpayMerchantId: data.merchantId ?? null,
      webQpayMerchantKey: data.merchantKey ?? null,
      webQpayInvoiceCode: data.invoiceCode ?? null,
      ...(data.bankAccounts !== undefined
        ? { webQpayBankAccounts: data.bankAccounts as any }
        : {}),
      webQpayEnabled: data.enabled ?? false,
      webQpayConnectedAt: data.connectedAt ?? null,
    };
  }

  return {
    qpayMerchantId: data.merchantId ?? null,
    qpayMerchantKey: data.merchantKey ?? null,
    qpayInvoiceCode: data.invoiceCode ?? null,
    ...(data.bankAccounts !== undefined
      ? { qpayBankAccounts: data.bankAccounts as any }
      : {}),
    qpayEnabled: data.enabled ?? false,
    qpayConnectedAt: data.connectedAt ?? null,
  };
};

const pickMerchantFields = (org: any, channel: MerchantChannel) => {
  if (channel === "WEB") {
    return {
      enabled: org.webQpayEnabled,
      merchantId: org.webQpayMerchantId,
      merchantKey: org.webQpayMerchantKey,
      invoiceCode: org.webQpayInvoiceCode,
      bankAccounts: org.webQpayBankAccounts,
      connectedAt: org.webQpayConnectedAt,
    };
  }

  return {
    enabled: org.qpayEnabled,
    merchantId: org.qpayMerchantId,
    merchantKey: org.qpayMerchantKey,
    invoiceCode: org.qpayInvoiceCode,
    bankAccounts: org.qpayBankAccounts,
    connectedAt: org.qpayConnectedAt,
  };
};

async function findActiveMerchantOrganizationConflict(
  organizationId: string,
  merchantCode: string,
) {
  return prisma.organization.findFirst({
    where: {
      id: { not: organizationId },
      deletedAt: null,
      OR: [
        { qpayEnabled: true, qpayMerchantId: merchantCode },
        { webQpayEnabled: true, webQpayMerchantId: merchantCode },
      ],
    },
    select: { id: true },
  });
}

/**
 * Connect vendor organization to multi-merchant QPay account
 * Stores the QPay merchant ID and key for the organization
 */
export async function connectVendorMerchant(
  organizationId: string,
  merchantId: string,
  merchantKey: string,
  invoiceCode?: string,
  channel: MerchantChannel = "POS",
  systemQrCredentials?: { username: string; password: string },
): Promise<ConnectMerchantResult> {
  try {
    if (!organizationId || !merchantId || !merchantKey) {
      return {
        success: false,
        message: "Байгууллагын ID, merchant ID ба key шаардлагатай",
      };
    }

    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
    });

    if (!org) {
      return {
        success: false,
        message: "Байгууллага олдсонгүй",
      };
    }

    let normalizedMerchantId = merchantId.trim();
    let normalizedMerchantKey = merchantKey.trim();
    const normalizedInvoiceCode = invoiceCode?.trim() || null;
    const isSystemQr =
      isSystemQrMarker(normalizedMerchantKey) ||
      isSystemQrMarker(normalizedInvoiceCode);
    if (
      isSystemQr &&
      (await findActiveMerchantOrganizationConflict(
        organizationId,
        normalizedMerchantId,
      ))
    ) {
      return {
        success: false,
        message:
          "Энэ merchant code өөр байгууллагад идэвхтэй ашиглагдаж байна. Эхлээд хуучин холболтыг салгана уу.",
      };
    }

    if (isSystemQr) {
      try {
        const username = systemQrCredentials?.username.trim();
        const password = systemQrCredentials?.password;
        if (systemQrCredentials && (!username || !password)) {
          return { success: false, message: "Minu username болон password-оо хоёуланг оруулна уу." };
        }
        const merchants = await listSystemQrSubMerchants(username, password);
        const matches = merchants.filter((merchant) =>
          merchant.merchantCode === normalizedMerchantId ||
          merchant.terminalNo === normalizedMerchantId ||
          merchant.merchantNo === normalizedMerchantId,
        );
        const codes = [...new Set(matches.map((merchant) => merchant.merchantCode).filter(Boolean))];
        if (codes.length !== 1) {
          return {
            success: false,
            message: codes.length > 1
              ? "Энэ дугаарт хэд хэдэн мерчант таарлаа. Тухайн терминалын Merchant Code-ийг оруулна уу. Холболт өөрчлөгдөөгүй."
              : `“${normalizedMerchantId}” код эсвэл дугаар ${systemQrCredentials ? "өгсөн Minu" : "манай API"} эрхээр харагдах Minu Dynamic QR жагсаалтад олдсонгүй. Энэ нь Minu порталд бүртгэлгүй гэсэн үг биш. Терминалын API эрхийн холболтыг Minu талаас шалгуулна уу.`,
          };
        }
        const resolvedCode = codes[0]!;
        if (resolvedCode !== normalizedMerchantId &&
            await findActiveMerchantOrganizationConflict(organizationId, resolvedCode)) {
          return { success: false,
            message: "Энэ merchant code өөр байгууллагад идэвхтэй ашиглагдаж байна. Эхлээд хуучин холболтыг салгана уу." };
        }
        if (systemQrCredentials) {
          if (username !== resolvedCode) {
            return { success: false, message: "Minu username нь сонгосон мерчантын code-той таарахгүй байна." };
          }
          normalizedMerchantKey = encodeSystemQrMerchantAuth(username, systemQrCredentials.password);
        }
        normalizedMerchantId = resolvedCode;
      } catch {
        return {
          success: false,
          message: systemQrCredentials
            ? "Minu эрхээр мерчантын бүртгэлийг шалгаж чадсангүй. Username, password болон мерчантын эрхээ шалгана уу. Холболт хадгалагдаагүй."
            : "Minu Dynamic QR мерчантын бүртгэлийг шалгаж чадсангүй. Холболт хадгалагдаагүй. Дахин оролдоно уу.",
        };
      }
    }

    // Update organization with merchant credentials
    await prisma.organization.update({
      where: { id: organizationId },
      data: buildMerchantUpdateData(channel, {
        merchantId: normalizedMerchantId,
        merchantKey: normalizedMerchantKey,
        invoiceCode: normalizedInvoiceCode,
        enabled: true,
        connectedAt: new Date(),
        ...(isSystemQr && pickMerchantFields(org, channel).merchantId !== normalizedMerchantId
          ? { bankAccounts: [] } : {}),
      }),
    });

    return {
      success: true,
      message: "Мерчант данс амжилттай холбогдлоо",
      merchantId: normalizedMerchantId,
    };
  } catch (error) {
    console.error("vendor merchant connect error", error);
    return {
      success: false,
      message: "Мерчант данс холбохэд алдаа гарлаа",
    };
  }
}

/**
 * Disconnect vendor merchant account
 */
export async function disconnectVendorMerchant(
  organizationId: string,
  channel: MerchantChannel = "POS",
): Promise<ConnectMerchantResult> {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
    });

    if (!org) {
      return {
        success: false,
        message: "Байгууллага олдсонгүй",
      };
    }

    // Clear merchant credentials but keep bank accounts so re-registration can use them
    await prisma.organization.update({
      where: { id: organizationId },
      data: buildMerchantUpdateData(channel, {
        merchantId: null,
        merchantKey: null,
        invoiceCode: null,
        enabled: false,
        connectedAt: null,
      }),
    });

    return {
      success: true,
      message: "Мерчант данс сүүлэм салгагдлоо",
    };
  } catch (error) {
    console.error("vendor merchant disconnect error", error);
    return {
      success: false,
      message: "Мерчант данс салгахэд алдаа гарлаа",
    };
  }
}

/**
 * Get merchant configuration for organization
 */
export async function getVendorMerchantConfig(
  organizationId: string,
  channel: MerchantChannel = "POS",
  options: { allowCentralFallback?: boolean } = {},
): Promise<GetMerchantConfigResult> {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        qpayEnabled: true,
        qpayMerchantId: true,
        qpayMerchantKey: true,
        qpayInvoiceCode: true,
        qpayConnectedAt: true,
        qpayBankAccounts: true,
        webQpayEnabled: true,
        webQpayMerchantId: true,
        webQpayMerchantKey: true,
        webQpayInvoiceCode: true,
        webQpayConnectedAt: true,
        webQpayBankAccounts: true,
        taxId: true,
        name: true,
        email: true,
        phone: true,
        address: true,
      },
    });

    if (!org) {
      return {
        success: false,
        error: "Байгууллага олдсонгүй",
      };
    }

    const selected = pickMerchantFields(org, channel);

    console.log("[getVendorMerchantConfig] org Minu state:", {
      channel,
      qpayEnabled: selected.enabled,
      qpayMerchantId: selected.merchantId,
      qpayMerchantKey: selected.merchantKey ? "set" : "null",
    });

    if (!selected.enabled || !selected.merchantId) {
      return {
        success: true,
        config: null,
      };
    }

    const masterUsername = (
      process.env.QPAY_QUICKQR_MASTER_USERNAME || ""
    ).trim();
    const masterPassword = (
      process.env.QPAY_QUICKQR_MASTER_PASSWORD || ""
    ).trim();
    const masterTerminalId = (
      process.env.QPAY_QUICKQR_MASTER_TERMINAL_ID || masterUsername
    ).trim();
    const quickqrBaseUrl = (process.env.QPAY_QUICKQR_BASE_URL || "").trim();

    // Check if the merchantId is a QuickQR UUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)
    const isQuickQrUUID = isQuickQrMerchantId(selected.merchantId);

    // QuickQR path: UUID merchantId + valid master credentials + base URL configured
    if (isQuickQrUUID && masterUsername && masterPassword && quickqrBaseUrl) {
      console.log(
        "[getVendorMerchantConfig] Using QuickQR path for merchant:",
        selected.merchantId,
      );
      const merchantContext: QPayMerchantContext = {
        username: masterUsername,
        password: masterPassword,
        terminalId: masterTerminalId,
        invoiceCode: null,
        merchantId: selected.merchantId,
        merchantKey: buildQuickQrMerchantKey("vendor", selected.merchantId),
        bankAccounts: Array.isArray(selected.bankAccounts)
          ? (selected.bankAccounts as unknown as QPayBankAccount[])
          : null,
      };

      return {
        success: true,
        config: merchantContext,
      };
    }

    // Standard QPay V2 path
    const centralClientId = (process.env.QPAY_CLIENT_ID || "").trim();
    const centralClientSecret = (process.env.QPAY_CLIENT_SECRET || "").trim();
    const centralInvoiceCode = (process.env.QPAY_INVOICE_CODE || "").trim();
    const orgInvoiceCode = (selected.invoiceCode || "").trim();
    const orgMerchantKey = (selected.merchantKey || "").trim();
    const orgBankAccounts = Array.isArray(selected.bankAccounts)
      ? (selected.bankAccounts as unknown as QPayBankAccount[])
      : null;

    // If the vendor has their own QPay credentials, use them directly.
    // QPay authenticates as their own merchant → payments go to their registered bank account.
    if (selected.merchantId && orgMerchantKey) {
      console.log(
        "[getVendorMerchantConfig] Using vendor-own Minu V2 credentials for:",
        selected.merchantId,
      );
      const merchantContext: QPayMerchantContext = {
        username: selected.merchantId,
        password: orgMerchantKey,
        invoiceCode: orgInvoiceCode || null,
        merchantKey: `v2-own:${selected.merchantId}`,
        bankAccounts: orgBankAccounts,
      };
      return { success: true, config: merchantContext };
    }

    // If vendor has saved bank accounts + QuickQR is configured →
    // auto-register them as a QuickQR sub-merchant so their bank account is used.
    if (
      orgBankAccounts?.length &&
      masterUsername &&
      masterPassword &&
      quickqrBaseUrl &&
      org.taxId
    ) {
      console.log(
        "[getVendorMerchantConfig] Auto-registering vendor via QuickQR for org:",
        organizationId,
      );
      try {
        const regResult = await registerQPayMerchantCompany({
          register_number: org.taxId,
          company_name: org.name,
          name: org.name,
          mcc_code: "5999",
          city: "11000",
          district: "110400",
          address: org.address || org.name,
          phone: org.phone || "99999999",
          email: org.email || "info@mglstore.mn",
          bank_accounts: orgBankAccounts,
        });

        if (regResult.merchantId) {
          const isNewUUID = isQuickQrMerchantId(regResult.merchantId);
          await prisma.organization.update({
            where: { id: organizationId },
            data: buildMerchantUpdateData(channel, {
              merchantId: regResult.merchantId,
              merchantKey: regResult.merchantKey || null,
              invoiceCode: regResult.invoiceCode || null,
              enabled: isNewUUID
                ? true
                : !!(regResult.merchantId && regResult.merchantKey),
              connectedAt: new Date(),
            }),
          });

          if (isNewUUID) {
            console.log(
              "[getVendorMerchantConfig] QuickQR auto-registration success, UUID:",
              regResult.merchantId,
            );
            const merchantContext: QPayMerchantContext = {
              username: masterUsername,
              password: masterPassword,
              terminalId: masterTerminalId,
              invoiceCode: null,
              merchantId: regResult.merchantId,
              merchantKey: buildQuickQrMerchantKey(
                "vendor",
                regResult.merchantId,
              ),
              bankAccounts: orgBankAccounts,
            };
            return { success: true, config: merchantContext };
          }
        }
      } catch (regError: any) {
        // Already registered → try to recover via register number
        if (
          regError?.message?.includes("ALREADY") ||
          regError?.message?.includes("exist")
        ) {
          console.log(
            "[getVendorMerchantConfig] Already registered in QuickQR, attempting recovery for:",
            org.taxId,
          );
        } else {
          console.warn(
            "[getVendorMerchantConfig] QuickQR auto-registration failed, falling back to V2:",
            regError?.message,
          );
        }
      }
    }

    // Marketplace checkout must never route a seller payment to the platform
    // account when the seller's own merchant setup is incomplete.
    if (options.allowCentralFallback === false) {
      console.warn(
        "[getVendorMerchantConfig] Seller-owned merchant config is incomplete; central fallback is disabled",
        { organizationId, channel },
      );
      return { success: true, config: null };
    }

    // Fall back to central credentials for explicitly supported platform flows.
    if (!centralClientId || !centralClientSecret) {
      console.warn("[getVendorMerchantConfig] No Minu credentials configured");
      return { success: true, config: null };
    }

    console.log(
      "[getVendorMerchantConfig] Using central Minu V2 credentials, invoiceCode:",
      orgInvoiceCode || centralInvoiceCode,
    );
    const merchantContext: QPayMerchantContext = {
      username: centralClientId,
      password: centralClientSecret,
      invoiceCode: orgInvoiceCode || centralInvoiceCode || null,
      merchantKey: `v2:${selected.merchantId}`,
      bankAccounts: orgBankAccounts,
    };

    return { success: true, config: merchantContext };
  } catch (error) {
    console.error("vendor merchant config error", error);
    return {
      success: false,
      error: "Мерчант конфиг авахэд алдаа гарлаа",
    };
  }
}

export async function getVendorSystemQrConfig(
  organizationId: string,
  channel: MerchantChannel = "POS",
): Promise<{
  merchantCode: string;
  username?: string;
  password?: string;
} | null> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      qpayEnabled: true,
      qpayMerchantId: true,
      qpayMerchantKey: true,
      qpayInvoiceCode: true,
      webQpayEnabled: true,
      webQpayMerchantId: true,
      webQpayMerchantKey: true,
      webQpayInvoiceCode: true,
    },
  });

  if (!org) return null;

  const selected = pickMerchantFields(org, channel);
  if (!selected.enabled || !selected.merchantId) return null;
  if (
    !isSystemQrMarker(selected.invoiceCode) &&
    !isSystemQrMarker(selected.merchantKey)
  ) {
    return null;
  }

  const merchantCode = String(selected.merchantId).trim();
  const auth = decodeSystemQrMerchantAuth(selected.merchantKey, merchantCode);
  return {
    merchantCode,
    ...(auth.password
      ? { username: auth.username || merchantCode, password: auth.password }
      : {}),
  };
}

export async function recoverVendorSystemQrCredentials(
  organizationId: string,
  channel: MerchantChannel = "POS",
  expectedMerchantCode?: string,
): Promise<ConnectMerchantResult & { username?: string }> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      qpayEnabled: true,
      qpayMerchantId: true,
      qpayMerchantKey: true,
      qpayInvoiceCode: true,
      qpayConnectedAt: true,
      webQpayEnabled: true,
      webQpayMerchantId: true,
      webQpayMerchantKey: true,
      webQpayInvoiceCode: true,
      webQpayConnectedAt: true,
    },
  });

  if (!org) {
    return { success: false, message: "Байгууллага олдсонгүй" };
  }

  const selected = pickMerchantFields(org, channel);
  const merchantCode = String(selected.merchantId || "").trim();
  if (
    !selected.enabled ||
    !merchantCode ||
    (!isSystemQrMarker(selected.invoiceCode) &&
      !isSystemQrMarker(selected.merchantKey))
  ) {
    return {
      success: false,
      message: "Энэ байгууллагад Minu Dynamic QR merchant холбогдоогүй байна.",
    };
  }

  const normalizedExpectedMerchantCode = String(
    expectedMerchantCode || "",
  ).trim();
  if (
    normalizedExpectedMerchantCode &&
    normalizedExpectedMerchantCode !== merchantCode
  ) {
    return {
      success: false,
      message:
        "Merchant code өөрчлөгдсөн байна. Хуудсаа шинэчлээд дахин оролдоно уу.",
    };
  }

  try {
    // A password reset affects the Minu submerchant itself. Refuse to rotate
    // credentials while another organization actively references this code.
    const conflictingOrganization =
      await findActiveMerchantOrganizationConflict(
        organizationId,
        merchantCode,
      );
    if (conflictingOrganization) {
      return {
        success: false,
        message:
          "Энэ merchant code өөр байгууллагад идэвхтэй ашиглагдаж байгаа тул нэвтрэх эрхийг сэргээсэнгүй.",
      };
    }

    const result = await resetSystemQrSubMerchantPassword(merchantCode);
    const returnedMerchantCode = String(result.merchantCode || "").trim();
    const username = String(result.username || returnedMerchantCode).trim();
    const password = String(result.password || "");

    if (returnedMerchantCode !== merchantCode) {
      throw new Error(
        "Minu өөр merchant-ийн мэдээлэл буцаалаа. Тохиргоо хадгалагдсангүй.",
      );
    }
    if (!username || !password) {
      throw new Error("Minu шинэ username/password буцаасангүй.");
    }

    const merchantAuth = encodeSystemQrMerchantAuth(username, password);
    const updateData = buildMerchantUpdateData(channel, {
      merchantId: merchantCode,
      merchantKey: merchantAuth,
      invoiceCode: "SYSTEMQR",
      enabled: true,
      connectedAt: selected.connectedAt || new Date(),
    });

    // If the same organization uses this exact Minu merchant on both POS and
    // WEB, keep both channels valid after the provider rotates the password.
    const otherChannel: MerchantChannel = channel === "POS" ? "WEB" : "POS";
    const otherSelected = pickMerchantFields(org, otherChannel);
    if (
      otherSelected.enabled &&
      String(otherSelected.merchantId || "").trim() === merchantCode &&
      (isSystemQrMarker(otherSelected.invoiceCode) ||
        isSystemQrMarker(otherSelected.merchantKey))
    ) {
      Object.assign(
        updateData,
        buildMerchantUpdateData(otherChannel, {
          merchantId: merchantCode,
          merchantKey: merchantAuth,
          invoiceCode: "SYSTEMQR",
          enabled: true,
          connectedAt: otherSelected.connectedAt || new Date(),
        }),
      );
    }

    await prisma.organization.update({
      where: { id: organizationId },
      data: updateData,
    });

    return {
      success: true,
      message: "Minu Dynamic QR нэвтрэх эрх сэргээгдэж, аюулгүй хадгалагдлаа.",
      merchantId: merchantCode,
      username,
    };
  } catch (error) {
    console.error("recoverVendorSystemQrCredentials error", {
      organizationId,
      channel,
      merchantCode,
      error,
    });
    return {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "Minu Dynamic QR нэвтрэх эрх сэргээхэд алдаа гарлаа.",
    };
  }
}

export async function saveVendorSystemQrCredentials(
  organizationId: string,
  username: string,
  password: string,
  channel: MerchantChannel = "POS",
): Promise<ConnectMerchantResult> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      qpayEnabled: true,
      qpayMerchantId: true,
      qpayMerchantKey: true,
      qpayInvoiceCode: true,
      qpayConnectedAt: true,
      webQpayEnabled: true,
      webQpayMerchantId: true,
      webQpayMerchantKey: true,
      webQpayInvoiceCode: true,
      webQpayConnectedAt: true,
    },
  });

  if (!org) return { success: false, message: "Байгууллага олдсонгүй" };

  const selected = pickMerchantFields(org, channel);
  const merchantCode = String(selected.merchantId || "").trim();
  const normalizedUsername = String(username || "").trim();
  const normalizedPassword = String(password || "");
  if (
    !selected.enabled ||
    !merchantCode ||
    (!isSystemQrMarker(selected.invoiceCode) &&
      !isSystemQrMarker(selected.merchantKey))
  ) {
    return {
      success: false,
      message: "Энэ байгууллагад Minu Dynamic QR merchant холбогдоогүй байна.",
    };
  }
  if (normalizedUsername !== merchantCode) {
    return {
      success: false,
      message: "Minu username нь холбогдсон merchant code-той таарахгүй байна.",
    };
  }
  if (!normalizedPassword) {
    return { success: false, message: "Minu password оруулна уу." };
  }

  try {
    await validateSystemQrCredentials(normalizedUsername, normalizedPassword);
    await prisma.organization.update({
      where: { id: organizationId },
      data: buildMerchantUpdateData(channel, {
        merchantId: merchantCode,
        merchantKey: encodeSystemQrMerchantAuth(
          normalizedUsername,
          normalizedPassword,
        ),
        invoiceCode: "SYSTEMQR",
        enabled: true,
        connectedAt: selected.connectedAt || new Date(),
      }),
    });

    return {
      success: true,
      message:
        "Minu credential шалгагдаж, байгууллагын тохиргоонд хадгалагдлаа.",
      merchantId: merchantCode,
    };
  } catch (error) {
    console.error("saveVendorSystemQrCredentials error", {
      organizationId,
      channel,
      merchantCode,
      error,
    });
    const message = error instanceof Error ? error.message : "";
    return {
      success: false,
      message: /login|username|password|credential|401|403/i.test(message)
        ? "Minu username эсвэл password буруу байна."
        : message || "Minu credential хадгалахад алдаа гарлаа.",
    };
  }
}

export type RegisterVendorParams =
  | ({ type: "company" } & Omit<QPayRegisterCompanyParams, never>)
  | ({ type: "person" } & Omit<QPayRegisterPersonParams, never>);

export type RegisterVendorSystemQrParams = SystemQrRegisterSubMerchantParams & {
  bank_accounts?: QPayBankAccount[];
};

export async function registerVendorWithSystemQr(
  organizationId: string,
  params: RegisterVendorSystemQrParams,
  channel: MerchantChannel = "POS",
): Promise<
  ConnectMerchantResult & { raw?: Record<string, unknown>; username?: string }
> {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
    });
    if (!org) return { success: false, message: "Байгууллага олдсонгүй" };

    const merchantName = String(params.merchantName || "").trim();
    const corporateFlag = String(params.corporateFlag || "").trim();
    const normalizedParams: RegisterVendorSystemQrParams = {
      ...params,
      merchantName,
      firstName: String(
        params.firstName || (corporateFlag === "1" ? merchantName : ""),
      ).trim(),
      lastName: String(
        params.lastName || (corporateFlag === "1" ? "-" : ""),
      ).trim(),
      corporateName:
        corporateFlag === "1"
          ? String(params.corporateName || merchantName).trim()
          : params.corporateName,
    };

    const result = await registerSystemQrSubMerchant(normalizedParams);
    const bankAccounts: QPayBankAccount[] = normalizedParams.bank_accounts
      ?.length
      ? normalizedParams.bank_accounts
      : [
          {
            account_bank_code: normalizedParams.bankCode,
            account_number: normalizedParams.accountNumber,
            account_name: normalizedParams.merchantName,
            is_default: true,
          },
        ];

    await prisma.organization.update({
      where: { id: organizationId },
      data: buildMerchantUpdateData(channel, {
        merchantId: result.merchantCode,
        merchantKey: result.password
          ? encodeSystemQrMerchantAuth(
              result.username || result.merchantCode,
              result.password,
            )
          : "systemqr",
        invoiceCode: "SYSTEMQR",
        bankAccounts,
        enabled: true,
        connectedAt: new Date(),
      }),
    });

    return {
      success: true,
      message: "Minu Dynamic QR дэд мерчант амжилттай бүртгэгдлээ",
      merchantId: result.merchantCode,
      username: result.username,
      raw: result.raw,
    };
  } catch (error: unknown) {
    console.error("registerVendorWithSystemQr error", error);
    if (isSystemQrRegistrationDuplicate(error)) {
      return {
        success: false,
        alreadyRegistered: true,
        message:
          "Ижил нэртэй Minu мерчант бүртгэлтэй байна. Өмнөх мерчантаа Minu Merchant дээрх Merchant Code-оор холбоно уу.",
      };
    }
    if (error instanceof SystemQrLocationValidationError) {
      return {
        success: false,
        code: "INVALID_LOCATION",
        message: error.message,
      };
    }
    if (isSystemQrRegistration001(error)) {
      return {
        success: false,
        code: "PROVIDER_REGISTRATION_FAILED",
        upstreamStatus: "001",
        message: SYSTEMQR_REGISTRATION_001_MESSAGE,
      };
    }
    const message = error instanceof Error ? error.message : "";
    if (/P2002|Unique constraint/i.test(message)) {
      return {
        success: false,
        message:
          "Энэ merchantCode өөр байгууллага дээр аль хэдийн холбогдсон байна.",
      };
    }
    return {
      success: false,
      message: message || "Minu Dynamic QR дэд мерчант бүртгэхэд алдаа гарлаа",
    };
  }
}

/**
 * Register vendor with QPay QuickQR and save credentials to org
 */
export async function registerVendorWithQPay(
  organizationId: string,
  params: RegisterVendorParams,
  channel: MerchantChannel = "POS",
): Promise<ConnectMerchantResult & { raw?: Record<string, unknown> }> {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
    });
    if (!org) return { success: false, message: "Байгууллага олдсонгүй" };

    const result =
      params.type === "company"
        ? await registerQPayMerchantCompany(params as QPayRegisterCompanyParams)
        : await registerQPayMerchantPerson(params as QPayRegisterPersonParams);

    console.log(
      "Minu registration raw response:",
      JSON.stringify(redactQPayRegistrationResponse(result.raw), null, 2),
    );
    console.log(
      "Minu parsed → merchantId:",
      result.merchantId,
      "| merchantKey:",
      result.merchantKey,
      "| invoiceCode:",
      result.invoiceCode,
    );

    const bankAccounts: QPayBankAccount[] = (params as any).bank_accounts || [];

    const isQuickQrUUID = isQuickQrMerchantId(result.merchantId);
    // QuickQR UUID merchants authenticate via master credentials — no per-vendor key needed
    const qpayEnabled = isQuickQrUUID
      ? !!result.merchantId
      : !!(result.merchantId && result.merchantKey);

    await prisma.organization.update({
      where: { id: organizationId },
      data: buildMerchantUpdateData(channel, {
        merchantId: result.merchantId || null,
        merchantKey: result.merchantKey || null,
        invoiceCode: result.invoiceCode || null,
        bankAccounts: bankAccounts.length > 0 ? bankAccounts : undefined,
        enabled: qpayEnabled,
        connectedAt: new Date(),
      }),
    });

    return {
      success: true,
      message: "Minu мерчант амжилттай бүртгэгдлээ",
      merchantId: result.merchantId,
      raw: result.raw,
    };
  } catch (error: any) {
    console.error("registerVendorWithQPay error", error);
    const errorMessage = String(error?.message || "");
    // Аль хэдийн бүртгэгдсэн → auto-recover хийх
    if (error instanceof QPayAlreadyRegisteredError) {
      try {
        const bankAccounts: QPayBankAccount[] =
          (params as any).bank_accounts || [];
        const recovered = await autoRecoverMerchant(
          organizationId,
          error.registerNumber,
          bankAccounts,
          channel,
        );
        if (recovered.success) return recovered;
      } catch (recErr) {
        console.error("auto-recover failed", recErr);
      }
      return {
        success: false,
        message: `Энэ регистрийн дугаараар Minu мерчант аль хэдийн бүртгэгдсэн. Recover автоматаар амжилтгүй боллоо — Minu-тай шууд холбогдоно уу.`,
        alreadyRegistered: true,
      };
    }
    if (
      /QPAY_QUICKQR|QuickQR.*тохиргоо дутуу|QuickQR.*credentials/i.test(
        errorMessage,
      )
    ) {
      return {
        success: false,
        message:
          'Minu QuickQR бүртгэл энэ орчинд идэвхгүй байна. Minu Dynamic QR ашиглах бол "Данс аль хэдийн байна" хэсгээс "Minu Dynamic QR" сонгоод тухайн дэлгүүрийн merchantCode оруулна уу.',
      };
    }
    return {
      success: false,
      message: errorMessage || "Бүртгэхэд алдаа гарлаа",
    };
  }
}

async function autoRecoverMerchant(
  organizationId: string,
  registerNumber: string,
  bankAccounts: QPayBankAccount[],
  channel: MerchantChannel = "POS",
): Promise<ConnectMerchantResult> {
  const quickqrBaseUrl = (process.env.QPAY_QUICKQR_BASE_URL || "").trim();
  const masterUsername = (
    process.env.QPAY_QUICKQR_MASTER_USERNAME || ""
  ).trim();
  const masterPassword = (
    process.env.QPAY_QUICKQR_MASTER_PASSWORD || ""
  ).trim();
  const terminalId = (
    process.env.QPAY_QUICKQR_MASTER_TERMINAL_ID || masterUsername
  ).trim();

  if (!quickqrBaseUrl || !masterUsername || !masterPassword) {
    throw new Error("Minu QR тохиргоо дутуу");
  }

  const credentials = Buffer.from(
    `${masterUsername}:${masterPassword}`,
  ).toString("base64");
  const tokenRes = await fetch(`${quickqrBaseUrl}/auth/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ terminal_id: terminalId }),
  });
  if (!tokenRes.ok) throw new Error("Minu auth алдаа");
  const { access_token } = (await tokenRes.json()) as { access_token: string };

  const listRes = await fetch(`${quickqrBaseUrl}/merchant/list`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ offset: { page_number: 1, page_limit: 200 } }),
  });
  if (!listRes.ok) throw new Error("Мерчант жагсаалт авахэд алдаа");

  const listData = (await listRes.json()) as Record<string, unknown>;
  const rows = (listData.rows ||
    listData.merchants ||
    listData.data ||
    listData) as Record<string, unknown>[];
  if (!Array.isArray(rows)) throw new Error("Мерчант жагсаалт буруу формат");

  const match = rows.find((m) => {
    const reg = String(
      m.register_number || m.register_no || m.register || "",
    ).toLowerCase();
    return reg === registerNumber.toLowerCase();
  });

  if (!match) throw new Error(`"${registerNumber}" мерчант Minu-д олдсонгүй`);

  const merchantId = String(
    match.merchant_id || match.id || match.username || "",
  );
  if (!merchantId) throw new Error("Мерчант ID олдсонгүй");

  const merchantKey = String(
    match.merchant_key || match.password || match.secret || "",
  );
  const isUUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      merchantId,
    );

  await prisma.organization.update({
    where: { id: organizationId },
    data: buildMerchantUpdateData(channel, {
      merchantId,
      merchantKey: merchantKey || null,
      bankAccounts: bankAccounts.length > 0 ? bankAccounts : undefined,
      enabled: true,
      connectedAt: new Date(),
    }),
  });

  console.log(
    `[autoRecover] Merchant recovered: ${merchantId} (UUID: ${isUUID})`,
  );
  return {
    success: true,
    message: "Minu мерчант олдоод амжилттай холбогдлоо",
    merchantId,
  };
}

/**
 * Check if vendor has merchant account connected
 */
export async function isVendorMerchantConnected(
  organizationId: string,
  channel: MerchantChannel = "POS",
): Promise<boolean> {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        qpayEnabled: true,
        qpayMerchantId: true,
        webQpayEnabled: true,
        webQpayMerchantId: true,
      },
    });

    if (!org) return false;
    const selected = pickMerchantFields(org, channel);
    return !!(selected.enabled && selected.merchantId);
  } catch {
    return false;
  }
}

/**
 * Get vendor merchant status and info
 */
export async function getVendorMerchantStatus(
  organizationId: string,
  channel: MerchantChannel = "POS",
) {
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        name: true,
        qpayEnabled: true,
        qpayMerchantId: true,
        qpayMerchantKey: true,
        qpayInvoiceCode: true,
        qpayConnectedAt: true,
        webQpayEnabled: true,
        webQpayMerchantId: true,
        webQpayMerchantKey: true,
        webQpayInvoiceCode: true,
        webQpayConnectedAt: true,
      },
    });

    if (!org) {
      return { success: false, error: "Байгууллага олдсонгүй" };
    }

    const selected = pickMerchantFields(org, channel);
    const isSystemQr =
      isSystemQrMarker(selected.merchantKey) ||
      isSystemQrMarker(selected.invoiceCode);
    const systemQrAuth = isSystemQr
      ? decodeSystemQrMerchantAuth(
          selected.merchantKey,
          String(selected.merchantId || "").trim(),
        )
      : null;

    return {
      success: true,
      isConnected: selected.enabled && !!selected.merchantId,
      merchantId: selected.merchantId || null,
      connectedAt: selected.connectedAt,
      orgName: org.name,
      managedBySystem: isSystemQr,
      systemQrCredentialsStored: Boolean(systemQrAuth?.password),
      provider: isSystemQr ? "SYSTEMQR" : "QPAY",
      channel,
      settlementMode: isSystemQr
        ? "PROVIDER"
        : isQuickQrMerchantId(selected.merchantId || "")
          ? "BANK_ACCOUNTS"
          : selected.enabled && selected.merchantId
            ? "PROVIDER"
            : "UNCONNECTED",
    };
  } catch (error) {
    console.error("vendor merchant status error", error);
    return {
      success: false,
      error: "Мерчант төлөв авахэд алдаа гарлаа",
    };
  }
}
