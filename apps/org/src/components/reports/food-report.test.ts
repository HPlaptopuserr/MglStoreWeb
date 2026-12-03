import assert from "node:assert/strict";
import test from "node:test";
import type {
  RestaurantSalesHistoryItem,
  RestaurantSalesHistoryLine,
} from "@/lib/restaurant-pos-api";
import {
  buildFoodReport,
  reportDate,
  reportDayRange,
  shiftReportDate,
} from "./food-report";
import { createFoodReportWorkbook } from "./food-report-export";

const line = (
  overrides: Partial<RestaurantSalesHistoryLine> = {},
): RestaurantSalesHistoryLine => ({
  productId: "food-1",
  productName: "Цуйван",
  productSku: "FOOD-1",
  qty: 2,
  unitPrice: 10000,
  discount: 1000,
  lineTotal: 18000,
  taxAmount: 1636.36,
  taxType: "VAT_ABLE",
  taxRate: 10,
  cityTaxRate: 0,
  cityTaxAmount: 0,
  classificationCode: null,
  taxProductCode: null,
  measureUnit: "pcs",
  ...overrides,
});
const sale = (
  overrides: Partial<RestaurantSalesHistoryItem> = {},
): RestaurantSalesHistoryItem => ({
  id: "sale-1",
  receiptNo: "R-1",
  ticketNo: null,
  orderMode: "DINE_IN",
  branchName: "Төв салбар",
  registerId: "register-1",
  registerName: "Касс 1",
  cashierName: "Кассчин",
  paymentMethod: "CASH",
  status: "COMPLETED",
  voidedAt: null,
  voidReason: null,
  ebarimt: null,
  subtotal: 20000,
  taxTotal: 1636.36,
  discountTotal: 2000,
  grandTotal: 18000,
  createdAt: "2026-12-02T16:30:00Z",
  lines: [line()],
  ...overrides,
});

test("food reports combine a product across receipts and exclude voided orders", () => {
  const rows = buildFoodReport([
    sale(),
    sale({ id: "sale-2" }),
    sale({ id: "void", status: "VOIDED" }),
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    {
      quantity: rows[0].quantity,
      orders: rows[0].orders,
      discount: rows[0].discount,
      revenue: rows[0].revenue,
    },
    { quantity: 4, orders: 2, discount: 4000, revenue: 36000 },
  );
});

test("daily rows use Ulaanbaatar midnight even when the UTC date differs", () => {
  const rows = buildFoodReport(
    [sale(), sale({ id: "previous-day", createdAt: "2026-12-02T15:59:59Z" })],
    "",
    true,
  );
  assert.deepEqual(
    rows.map((row) => row.date),
    ["2026-12-03", "2026-12-02"],
  );
  assert.equal(reportDate("2026-12-02T16:00:00Z"), "2026-12-03");
  assert.equal(
    reportDayRange("2026-12-03").from.toISOString(),
    "2026-12-02T16:00:00.000Z",
  );
  assert.equal(
    reportDayRange("2026-12-03").to.toISOString(),
    "2026-12-03T15:59:59.999Z",
  );
  assert.equal(shiftReportDate("2026-12-01", -1), "2026-11-30");
  assert.equal(shiftReportDate("2026-12-31", 1), "2027-01-01");
});

test("food search excludes other food on the same receipt and supports SKU", () => {
  const source = [
    sale({
      lines: [
        line(),
        line({
          productId: "tea",
          productName: "Цай",
          productSku: "TEA",
          qty: 1,
          lineTotal: 2000,
        }),
      ],
    }),
  ];
  assert.equal(buildFoodReport(source, " цуйВАН ")[0].revenue, 18000);
  assert.equal(buildFoodReport(source, "TEA")[0].name, "Цай");
  assert.equal(buildFoodReport(source, "байхгүй").length, 0);
});

test("identity and units stay separate and repeated lines count a receipt only once", () => {
  const rows = buildFoodReport([
    sale({
      lines: [
        line(),
        line(),
        line({ productId: "other", productName: "Цуйван" }),
        line({ measureUnit: "kg", qty: 0.125 }),
      ],
    }),
  ]);
  assert.equal(rows.length, 3);
  const pieces = rows.find(
    (row) => row.productId === "food-1" && row.unit === "pcs",
  )!;
  assert.equal(pieces.quantity, 4);
  assert.equal(pieces.orders, 1);
  assert.equal(rows.find((row) => row.unit === "kg")?.quantity, 0.125);
});

test("stored payable totals are not recalculated from current prices or double-taxed", () => {
  const rows = buildFoodReport([
    sale({ lines: [line({ lineTotal: 0.1 }), line({ lineTotal: 0.2 })] }),
  ]);
  assert.equal(rows[0].revenue, 0.3);
  assert.deepEqual(buildFoodReport([]), []);
});

test("fractional quantities reconcile gross less discount to the stored payable cents", () => {
  const [row] = buildFoodReport([
    sale({
      lines: [
        line({ qty: 0.5, unitPrice: 0.03, discount: 0.02, lineTotal: 0 }),
      ],
    }),
  ]);
  assert.equal(row.gross, 0.02);
  assert.equal(row.discount, 0.02);
  assert.equal(row.gross - row.discount, row.revenue);
});

test("Excel preserves numeric cells, all matching lines, distinct receipts and filtered totals after round trip", async () => {
  const source = [
    sale(),
    sale({ id: "sale-2", receiptNo: "R-2" }),
    sale({ id: "void", receiptNo: "V", status: "VOIDED" }),
  ];
  const workbook = await createFoodReportWorkbook({
    sales: source,
    from: "2026-12-03",
    to: "2026-12-03",
    organization: "Тест",
    query: "Цуйван",
    view: "FOOD",
    filters: "Бүх салбар",
  });
  const bytes = await workbook.xlsx.writeBuffer();
  const { default: ExcelJS } = await import("exceljs");
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(bytes);
  assert.equal(restored.worksheets.length, 4);
  const food = restored.getWorksheet("Хоолны нэгтгэл")!;
  assert.equal(food.getCell("D6").value, 4);
  assert.equal(food.getCell("H6").value, 36000);
  assert.equal(food.getCell("H7").value, 36000);
  assert.equal(food.views[0].state, "frozen");
  assert.ok(food.autoFilter);
  const receipts = restored.getWorksheet("Баримтууд")!;
  assert.equal(receipts.getCell("J9").value, 36000);
  assert.equal(receipts.rowCount, 9);
  assert.equal(
    restored.getWorksheet("Хоолны дэлгэрэнгүй")!.getCell("J9").value,
    36000,
  );
});

test("Excel exports every row rather than only the visible UI page and treats names as text", async () => {
  const source = Array.from({ length: 25 }, (_, i) =>
    sale({
      id: `sale-${i}`,
      lines: [
        line({ productId: `food-${i}`, productName: '=HYPERLINK("bad")' }),
      ],
    }),
  );
  const workbook = await createFoodReportWorkbook({
    sales: source,
    from: "2026-12-03",
    to: "2026-12-03",
    organization: "Тест",
    query: "",
    view: "FOOD",
    filters: "Бүх салбар",
  });
  const foods = workbook.getWorksheet("Хоолны нэгтгэл")!;
  assert.equal(foods.rowCount, 31);
  assert.equal(foods.getCell("A6").value, '=HYPERLINK("bad")');
  assert.equal(foods.getCell("H31").value, 450000);
});

test("food-filtered Excel excludes other dishes while retaining one full receipt for reconciliation", async () => {
  const source = sale({
    grandTotal: 20000,
    lines: [
      line(),
      line({
        productId: "tea",
        productName: "Цай",
        qty: 1,
        unitPrice: 2000,
        discount: 0,
        lineTotal: 2000,
      }),
    ],
  });
  const workbook = await createFoodReportWorkbook({
    sales: [source],
    from: "2026-12-03",
    to: "2026-12-03",
    organization: "Тест",
    query: "Цуйван",
    view: "FOOD",
    filters: "Бүх салбар",
  });
  assert.equal(
    workbook.getWorksheet("Хоолны нэгтгэл")!.getCell("H6").value,
    18000,
  );
  assert.equal(workbook.getWorksheet("Хоолны дэлгэрэнгүй")!.rowCount, 7);
  assert.equal(workbook.getWorksheet("Баримтууд")!.getCell("J6").value, 20000);
});
