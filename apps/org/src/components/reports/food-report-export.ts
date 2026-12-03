import type { Workbook } from "exceljs";
import type { RestaurantSalesHistoryItem } from "@/lib/restaurant-pos-api";
import { formatRestaurantOrderNumber } from "@/lib/restaurant-order-number";
import {
  buildFoodReport,
  matchesFood,
  reportDate,
  reportUnit,
  sumReportMoney,
  type FoodReportRow,
  type ReportView,
} from "./food-report";

interface ExportInput {
  sales: RestaurantSalesHistoryItem[];
  from: string;
  to: string;
  organization: string;
  query: string;
  view: ReportView;
  filters: string;
}

const foodColumns = [
  "Хоол / бүтээгдэхүүн",
  "SKU",
  "Нэгж",
  "Борлуулсан тоо",
  "Баримтын тоо",
  "Дундаж нэгж үнэ",
  "Хөнгөлөлт",
  "Борлуулалт",
];
const foodValues = (row: FoodReportRow) => [
  row.name,
  row.sku,
  reportUnit(row.unit),
  row.quantity,
  row.orders,
  row.quantity ? row.revenue / row.quantity : 0,
  row.discount,
  row.revenue,
];

function addSheet(
  workbook: Workbook,
  name: string,
  input: ExportInput,
  headers: string[],
  rows: (string | number)[][],
  numericColumns: number[],
  totals: Map<number, number>,
) {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 5 }],
    pageSetup: {
      orientation: "landscape",
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  sheet.addRow([`${input.organization} · ${name}`]);
  sheet.mergeCells(1, 1, 1, headers.length);
  sheet.getRow(1).font = { bold: true, size: 16, color: { argb: "FF0F172A" } };
  sheet.getRow(1).height = 30;
  sheet.addRow([`${input.from} — ${input.to} · Улаанбаатарын цаг`]);
  sheet.addRow([
    `${input.filters}${input.query ? ` · Хайлт: ${input.query}` : ""}`,
  ]);
  sheet.addRow([
    "Нэгтгэлд цуцлагдсан захиалга орохгүй. Баримтын хуудсан дахь дүн нь захиалгын бүтэн дүн.",
  ]);
  for (const row of [2, 3, 4]) sheet.mergeCells(row, 1, row, headers.length);
  sheet.addRow(headers);
  sheet.getRow(5).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0F172A" },
    };
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  sheet.getRow(5).height = 32;
  sheet.addRows(rows);
  sheet.columns.forEach((column, index) => {
    column.width =
      index === 0 ? 30 : numericColumns.includes(index + 1) ? 20 : 25;
    if (numericColumns.includes(index + 1))
      column.numFmt = '#,##0.00;[Red](#,##0.00);"–"';
  });
  sheet.autoFilter = {
    from: { row: 5, column: 1 },
    to: { row: Math.max(5, 5 + rows.length), column: headers.length },
  };
  sheet.pageSetup.printTitlesRow = "1:5";
  if (totals.size) {
    const total = sheet.addRow(["НИЙТ"]);
    for (const [column, value] of totals) total.getCell(column).value = value;
    total.font = { bold: true };
    total.eachCell((cell) => {
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFE2E8F0" },
      };
    });
  }
  return sheet;
}

function foodTotals(rows: FoodReportRow[], offset = 0) {
  // Quantities with different measure units and per-product order counts are not additive.
  return new Map([
    [7 + offset, sumReportMoney(rows.map((row) => row.discount))],
    [8 + offset, sumReportMoney(rows.map((row) => row.revenue))],
  ]);
}

export async function createFoodReportWorkbook(
  input: ExportInput,
): Promise<Workbook> {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "MGL Store";
  workbook.created = new Date();
  const foodQuery = input.view === "RECEIPTS" ? "" : input.query;
  const foods = buildFoodReport(input.sales, foodQuery);
  const days = buildFoodReport(input.sales, foodQuery, true);
  const foodSheet = addSheet(
    workbook,
    "Хоолны нэгтгэл",
    input,
    foodColumns,
    foods.map(foodValues),
    [4, 5, 6, 7, 8],
    foodTotals(foods),
  );
  foodSheet.getColumn(4).numFmt = "#,##0.######";
  foodSheet.getColumn(5).numFmt = "#,##0";
  const dailySheet = addSheet(
    workbook,
    "Өдөр хоолоор",
    input,
    ["Огноо", ...foodColumns],
    days.map((row) => [row.date, ...foodValues(row)]),
    [5, 6, 7, 8, 9],
    foodTotals(days, 1),
  );
  dailySheet.getColumn(5).numFmt = "#,##0.######";
  dailySheet.getColumn(6).numFmt = "#,##0";
  const orderNumber = (sale: RestaurantSalesHistoryItem) =>
    formatRestaurantOrderNumber(sale.ticketNo || sale.receiptNo, sale.id);
  const status = (sale: RestaurantSalesHistoryItem) =>
    sale.status === "VOIDED" ? "Цуцлагдсан" : "Амжилттай";
  const timestamp = (sale: RestaurantSalesHistoryItem) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Ulaanbaatar",
      dateStyle: "short",
      timeStyle: "medium",
    }).format(new Date(sale.createdAt));
  const completed = input.sales.filter((sale) => sale.status !== "VOIDED");
  addSheet(
    workbook,
    "Баримтууд",
    input,
    [
      "Захиалга",
      "Баримт",
      "Огноо цаг",
      "Салбар",
      "Касс",
      "Кассчин",
      "Төлбөр",
      "Төлөв",
      "Хөнгөлөлт",
      "Захиалгын нийт дүн",
    ],
    input.sales.map((sale) => [
      orderNumber(sale),
      sale.receiptNo,
      timestamp(sale),
      sale.branchName,
      sale.registerName || "",
      sale.cashierName,
      sale.paymentMethod,
      status(sale),
      sale.discountTotal,
      sale.grandTotal,
    ]),
    [9, 10],
    new Map([
      [9, sumReportMoney(completed.map((sale) => sale.discountTotal))],
      [10, sumReportMoney(completed.map((sale) => sale.grandTotal))],
    ]),
  );
  const detailSheet = addSheet(
    workbook,
    "Хоолны дэлгэрэнгүй",
    input,
    [
      "Огноо",
      "Захиалга",
      "Баримт",
      "Хоол / бүтээгдэхүүн",
      "SKU",
      "Нэгж",
      "Тоо",
      "Нэгж үнэ",
      "Хөнгөлөлт / нэгж",
      "Мөрийн дүн",
      "Төлөв",
      "Салбар",
    ],
    input.sales.flatMap((sale) =>
      sale.lines
        .filter((line) => matchesFood(line, foodQuery))
        .map((line) => [
          reportDate(sale.createdAt),
          orderNumber(sale),
          sale.receiptNo,
          line.productName,
          line.productSku || "",
          reportUnit(line.measureUnit || "pcs"),
          line.qty,
          line.unitPrice,
          line.discount,
          line.lineTotal,
          status(sale),
          sale.branchName,
        ]),
    ),
    [7, 8, 9, 10],
    new Map([[10, sumReportMoney(foods.map((row) => row.revenue))]]),
  );
  detailSheet.getColumn(7).numFmt = "#,##0.######";
  return workbook;
}

export async function downloadFoodReport(input: ExportInput): Promise<void> {
  const workbook = await createFoodReportWorkbook(input);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([new Uint8Array(buffer)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `hoolnii-tailan-${input.from}-${input.to}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
