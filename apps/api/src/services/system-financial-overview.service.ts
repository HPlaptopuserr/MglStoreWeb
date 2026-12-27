import { prisma, type Prisma } from "@mgl/database";
import { createPaymentMethodBreakdown } from "./payment-method-breakdown";

const DAY_MS = 24 * 60 * 60 * 1000;
const MIXED_SALE_BATCH_SIZE = 2_000;

export type FinancialOverviewWindow = 7 | 30 | 90 | "all";

type SourceSummary = {
  amount: number;
  transactions: number;
};

type WindowRange = {
  since: Date;
  until?: Date;
};

const amount = (value: unknown): number => Number(value ?? 0);

const trend = (current: number, previous: number, allTime: boolean) =>
  allTime || previous <= 0
    ? null
    : Math.round(((current - previous) / previous) * 100);

const paidAtFilter = ({ since, until }: WindowRange) => ({
  gte: since,
  ...(until ? { lt: until } : {}),
});

const paidOrderWhere = (range: WindowRange) =>
  ({
    deletedAt: null,
    status: { not: "CANCELLED" },
    paymentStatus: "PAID",
    payments: {
      some: {
        status: "PAID",
        paidAt: paidAtFilter(range),
      },
    },
  }) satisfies Prisma.OrderWhereInput;

const completedSaleWhere = (range: WindowRange) =>
  ({
    status: "COMPLETED",
    createdAt: paidAtFilter(range),
  }) satisfies Prisma.PosSaleWhereInput;

const paidStockInvoiceWhere = (range: WindowRange) =>
  ({
    status: "PAID",
    paidAt: paidAtFilter(range),
    OR: [
      { transactionId: null },
      { transactionId: { not: { startsWith: "DEV-QPAY-" } } },
    ],
  }) satisfies Prisma.StockRequestPaymentWhereInput;

async function summarizeWindow(range: WindowRange) {
  const [online, pos, stockInvoices, planInvoices] = await Promise.all([
    prisma.order.aggregate({
      where: paidOrderWhere(range),
      _sum: { total: true },
      _count: { id: true },
    }),
    prisma.posSale.aggregate({
      where: completedSaleWhere(range),
      _sum: { grandTotal: true },
      _count: { id: true },
    }),
    prisma.stockRequestPayment.aggregate({
      where: paidStockInvoiceWhere(range),
      _sum: { paidAmount: true },
      _count: { id: true },
    }),
    prisma.orgUpgradePlan.aggregate({
      where: {
        status: "PAID",
        paidAt: paidAtFilter(range),
        grantedByAdmin: false,
      },
      _sum: { amount: true },
      _count: { id: true },
    }),
  ]);

  const sources = {
    onlineOrders: {
      amount: amount(online._sum.total),
      transactions: online._count.id,
    },
    posSales: {
      amount: amount(pos._sum.grandTotal),
      transactions: pos._count.id,
    },
    paidInvoices: {
      amount:
        amount(stockInvoices._sum.paidAmount) +
        amount(planInvoices._sum.amount),
      transactions: stockInvoices._count.id + planInvoices._count.id,
    },
  } satisfies Record<string, SourceSummary>;

  return {
    sources,
    confirmedAmount: Object.values(sources).reduce(
      (sum, source) => sum + source.amount,
      0,
    ),
    confirmedTransactions: Object.values(sources).reduce(
      (sum, source) => sum + source.transactions,
      0,
    ),
  };
}

async function summarizeVerifiedQPay(
  range: WindowRange,
): Promise<SourceSummary> {
  const [online, pos, stock, plans] = await Promise.all([
    prisma.paymentAttempt.aggregate({
      where: {
        method: "QPAY",
        status: "PAID",
        paidAt: paidAtFilter(range),
        order: { deletedAt: null, status: { not: "CANCELLED" } },
      },
      _sum: { amount: true },
      _count: { id: true },
    }),
    prisma.qPayInvoice.aggregate({
      where: {
        status: "PAID",
        paidAt: paidAtFilter(range),
        consumedAt: { not: null },
      },
      _sum: { amount: true },
      _count: { id: true },
    }),
    prisma.stockRequestPayment.aggregate({
      where: {
        status: "PAID",
        paymentMethod: "QPAY",
        paidAt: paidAtFilter(range),
        transactionId: { not: { startsWith: "DEV-QPAY-" } },
      },
      _sum: { paidAmount: true },
      _count: { id: true },
    }),
    prisma.orgUpgradePlan.aggregate({
      where: {
        status: "PAID",
        paidAt: paidAtFilter(range),
        grantedByAdmin: false,
      },
      _sum: { amount: true },
      _count: { id: true },
    }),
  ]);

  return {
    amount:
      amount(online._sum.amount) +
      amount(pos._sum.amount) +
      amount(stock._sum.paidAmount) +
      amount(plans._sum.amount),
    transactions:
      online._count.id + pos._count.id + stock._count.id + plans._count.id,
  };
}

async function summarizePaymentMethods(range: WindowRange) {
  const saleWhere = completedSaleWhere(range);
  const [orders, singleMethodSales, redemptions, stockInvoices, plans] =
    await Promise.all([
      prisma.order.groupBy({
        by: ["paymentMethod"],
        where: paidOrderWhere(range),
        _sum: { total: true },
        _count: { id: true },
      }),
      prisma.posSale.groupBy({
        by: ["paymentMethod"],
        where: { ...saleWhere, paymentMethod: { not: "MIXED" } },
        _sum: { grandTotal: true },
        _count: { id: true },
      }),
      prisma.posLoyaltyTransaction.findMany({
        where: {
          redeemedPoints: { gt: 0 },
          sale: { ...saleWhere, paymentMethod: { not: "MIXED" } },
        },
        select: {
          redeemedPoints: true,
          sale: { select: { paymentMethod: true } },
        },
      }),
      prisma.stockRequestPayment.findMany({
        where: paidStockInvoiceWhere(range),
        select: {
          paidAmount: true,
          paymentMethod: true,
          entries: {
            where: { status: "PAID" },
            select: { method: true, amount: true },
          },
        },
      }),
      prisma.orgUpgradePlan.aggregate({
        where: {
          status: "PAID",
          paidAt: paidAtFilter(range),
          grantedByAdmin: false,
        },
        _sum: { amount: true },
        _count: { id: true },
      }),
    ]);

  const breakdown = createPaymentMethodBreakdown();
  for (const row of orders) {
    breakdown.addGroup(
      row.paymentMethod,
      amount(row._sum.total),
      row._count.id,
    );
  }
  for (const row of singleMethodSales) {
    breakdown.addGroup(
      row.paymentMethod,
      amount(row._sum.grandTotal),
      row._count.id,
    );
  }
  for (const row of redemptions) {
    breakdown.moveToOther(row.sale.paymentMethod, row.redeemedPoints);
  }
  for (const invoice of stockInvoices) {
    const paidAmount = amount(invoice.paidAmount);
    const entries = invoice.entries.map((entry) => ({
      method: entry.method,
      amount: amount(entry.amount),
    }));
    const entryTotal = entries.reduce((sum, entry) => sum + entry.amount, 0);
    // Installments can use different methods; older invoices have no entries.
    breakdown.addSplit(
      paidAmount,
      Math.abs(entryTotal - paidAmount) < 0.01
        ? entries
        : [{ method: invoice.paymentMethod, amount: paidAmount }],
    );
  }
  // Upgrade plans can only be paid by QR (QPAY / SYSTEMQR).
  breakdown.addGroup("QPAY", amount(plans._sum.amount), plans._count.id);

  await addMixedSales(breakdown, range);
  return breakdown.result();
}

async function addMixedSales(
  breakdown: ReturnType<typeof createPaymentMethodBreakdown>,
  range: WindowRange,
) {
  let cursor: string | undefined;
  for (;;) {
    const sales = await prisma.posSale.findMany({
      where: { ...completedSaleWhere(range), paymentMethod: "MIXED" },
      orderBy: { id: "asc" },
      take: MIXED_SALE_BATCH_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        receiptNo: true,
        grandTotal: true,
        paymentMethod: true,
        paymentBreakdown: true,
        loyalty: { select: { redeemedPoints: true } },
        creditSale: { select: { principalAmount: true } },
      },
    });
    if (sales.length === 0) return;

    const saleReference = { in: sales.map((sale) => sale.receiptNo) };
    const [cards, qrs] = await Promise.all([
      prisma.cardPaymentAttempt.findMany({
        where: { saleReference, status: "APPROVED" },
        select: { saleReference: true, amount: true },
      }),
      prisma.qPayInvoice.findMany({
        where: { saleReference, status: "PAID" },
        select: { saleReference: true, amount: true },
      }),
    ]);
    const cardByReceipt = amountsByReceipt(cards);
    const qrByReceipt = amountsByReceipt(qrs);

    for (const sale of sales) {
      breakdown.addSale({
        grandTotal: amount(sale.grandTotal),
        paymentMethod: sale.paymentMethod,
        paymentBreakdown: sale.paymentBreakdown,
        redeemedPoints: sale.loyalty?.redeemedPoints ?? 0,
        cardPayments: cardByReceipt.get(sale.receiptNo),
        qpayPayments: qrByReceipt.get(sale.receiptNo),
        creditAmount: amount(sale.creditSale?.principalAmount),
      });
    }

    if (sales.length < MIXED_SALE_BATCH_SIZE) return;
    cursor = sales[sales.length - 1].id;
  }
}

function amountsByReceipt(
  rows: { saleReference: string | null; amount: unknown }[],
) {
  const result = new Map<string, number[]>();
  for (const row of rows) {
    if (!row.saleReference) continue;
    const amounts = result.get(row.saleReference) ?? [];
    amounts.push(amount(row.amount));
    result.set(row.saleReference, amounts);
  }
  return result;
}

export async function buildSystemFinancialOverview(
  window: FinancialOverviewWindow,
) {
  const allTime = window === "all";
  const now = new Date();
  const days = allTime ? 0 : window;
  const since = allTime ? new Date(0) : new Date(now.getTime() - days * DAY_MS);
  const previousSince = allTime
    ? new Date(0)
    : new Date(now.getTime() - days * 2 * DAY_MS);

  const [current, previous, verifiedQPay, paymentMethods] = await Promise.all([
    summarizeWindow({ since, until: now }),
    allTime
      ? Promise.resolve(null)
      : summarizeWindow({ since: previousSince, until: since }),
    summarizeVerifiedQPay({ since, until: now }),
    summarizePaymentMethods({ since, until: now }),
  ]);

  return {
    privacyLevel: "ANONYMIZED_AGGREGATE" as const,
    generatedAt: now.toISOString(),
    windowDays: window,
    confirmedAmount: current.confirmedAmount,
    confirmedTransactions: current.confirmedTransactions,
    amountTrend: trend(
      current.confirmedAmount,
      previous?.confirmedAmount ?? 0,
      allTime,
    ),
    transactionTrend: trend(
      current.confirmedTransactions,
      previous?.confirmedTransactions ?? 0,
      allTime,
    ),
    sources: current.sources,
    verifiedQPay,
    paymentMethods,
    excluded: {
      bankAccountBalances: true,
      organizationBreakdown: true,
      customerIdentity: true,
      pendingAndFailedPayments: true,
      localFakePayments: true,
    },
    note: "Энэ нь банкны дансны үлдэгдэл эсвэл платформын цэвэр орлого биш. Зөвхөн MGL системд баталгаажсан нэргүйжүүлсэн мөнгөн урсгалын aggregate дүн.",
  };
}
