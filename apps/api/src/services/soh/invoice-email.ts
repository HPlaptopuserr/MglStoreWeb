import { Prisma } from "@mgl/database";
import { validAssociationPhone } from "./policy";

type ReminderInvoice = {
  id: string;
  amount: Prisma.Decimal;
  period: string;
  title: string | null;
  dueAt: Date;
  createdAt: Date;
  serviceItems: Prisma.JsonValue;
};

type MoneyRow = { label: string; amount: Prisma.Decimal };

const portal = "https://mglstore.mn/soh";
const formatMoney = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const money = (amount: Prisma.Decimal) => `${formatMoney.format(amount.toNumber())} ₮`;
const localDate = (value: Date) => new Date(value.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
const month = (period: string) => `${Number(period.slice(5))}-р сар`;
const htmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => htmlEntities[character]);

function serviceRows(value: Prisma.JsonValue): MoneyRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
      typeof item.name !== "string" || typeof item.amount !== "string" || !/^\d+(\.\d{1,2})?$/.test(item.amount)) return [];
    return [{ label: item.name, amount: new Prisma.Decimal(item.amount) }];
  });
}

function tableRows(rows: [string, string][]) {
  return rows.map(([label, value]) => `<tr><td style="color:#60708D;padding:7px 12px 7px 0">${escapeHtml(label)}</td><td align="right" style="font-weight:600;padding:7px 0;word-break:break-word">${escapeHtml(value)}</td></tr>`).join("");
}

function card(heading: string, rows: [string, string][], after = "") {
  return `<tr><td style="height:12px"></td></tr><tr><td style="padding:18px;border:1px solid #DCE6F5;border-radius:16px;background:#fff">
    <strong>${escapeHtml(heading)}</strong><table width="100%" role="presentation" style="margin-top:5px;font-size:14px">${tableRows(rows)}</table>${after}
    </td></tr>`;
}

export function invoiceReminder(input: {
  invoice: ReminderInvoice;
  association: { name: string; phone: string | null };
  unit: { building: string; entrance: string; unitNumber: string; residentName: string };
  previous: { period: string; title: string | null; amount: Prisma.Decimal }[];
  now: Date;
}) {
  const { invoice, association, unit, previous, now } = input;
  const title = invoice.title || `${month(invoice.period)}ын нэхэмжлэл`;
  const due = localDate(invoice.dueAt);
  const late = invoice.dueAt < now;
  const location = [
    /байр/i.test(unit.building) ? unit.building : `${unit.building} байр`,
    unit.entrance && `${unit.entrance} орц`,
    `${unit.unitNumber} тоот`,
  ].filter(Boolean).join(" · ");
  const phone = association.phone && validAssociationPhone(association.phone) ? association.phone : null;
  const displayAmount = money(invoice.amount);
  const subject = `${late ? "Хугацаа хэтэрсэн · " : ""}${association.name} · ${title} · ${displayAmount}`
    .replace(/[\r\n]+/g, " ");
  const preheader = `${displayAmount} · төлөх хугацаа ${due} · ${location}`;
  const status = late ? `Хугацаа хэтэрсэн · ${due}` : `Төлөх хугацаа · ${due}`;
  const details: [string, string][] = [
    ["Нэхэмжлэлийн дугаар", invoice.id],
    ["Үүссэн огноо", localDate(invoice.createdAt)],
    ["Төлөх хугацаа", due],
  ];
  if (unit.residentName) details.push(["Оршин суугч", unit.residentName]);
  const services: [string, string][] = serviceRows(invoice.serviceItems)
    .map(({ label, amount }) => [label, money(amount)]);
  if (services.length) services.push(["Нийт", displayAmount]);
  const previousTotal = previous.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
  const arrears: [string, string][] = previous.slice(0, 3)
    .map((item) => [item.title || `${item.period.slice(0, 4)} оны ${month(item.period)}`, money(item.amount)]);
  if (previous.length > 3) {
    const remaining = previous.slice(3).reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
    arrears.push([`Бусад ${previous.length - 3} нэхэмжлэл`, money(remaining)]);
  }
  if (previous.length) {
    arrears.push(["Өмнөх үлдэгдэл", money(previousTotal)], ["Энэ нэхэмжлэлтэй нийлээд", money(previousTotal.plus(invoice.amount))]);
  }
  const followUp = "Хэрэв та дөнгөж төлсөн бол апп дээр төлбөрийн төлөвөө шалгана уу.";
  const why = "Та энэ тоотод холбогдож, имэйлээ баталгаажуулсан тул төлбөрийн сануулга хүлээн авч байна.";
  const asText = (rows: [string, string][]) => rows.map(([label, value]) => `${label} · ${value}`);
  const plain = [
    association.name, title, location, displayAmount, status, "", ...asText(details),
    ...(services.length ? ["", "Үйлчилгээний задаргаа", ...asText(services)] : []),
    ...(arrears.length ? ["", "Өмнөх төлөгдөөгүй нэхэмжлэлүүд", ...asText(arrears)] : []),
    "", `MGL Store-оор төлөх · ${portal}`,
    ...(phone ? [`СӨХ-ийн утас · ${phone}`] : []),
    followUp, why,
  ].join("\n");
  const html = `<!doctype html><html lang="mn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#F4F7FC;color:#07152F;font-family:Arial,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
  <table width="100%" role="presentation" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 12px">
    <table width="100%" role="presentation" cellspacing="0" cellpadding="0" style="max-width:560px;text-align:left">
      <tr><td style="padding:0 4px 10px;color:#60708D;font-size:13px">${escapeHtml(association.name)} · MGL Store</td></tr>
      <tr><td style="background:#001B4D;color:white;padding:22px;border-radius:18px">
        <div style="color:#D6E4FF;font-size:14px">${escapeHtml(title)} · ${escapeHtml(invoice.period.slice(0, 4))}</div>
        <div style="margin-top:8px;font-size:36px;font-weight:800">${displayAmount}</div>
        <div style="margin-top:8px;color:#D6E4FF;font-size:14px">${escapeHtml(location)}</div>
        <div style="display:inline-block;margin-top:12px;padding:5px 10px;border-radius:14px;background:${late ? "#FDECEC" : "#FFF4DF"};color:${late ? "#C62828" : "#A15C00"};font-size:13px;font-weight:700">${escapeHtml(status)}</div>
        <div style="margin-top:18px"><a href="${portal}" style="display:block;background:white;padding:14px;border-radius:12px;color:#001B4D;text-align:center;text-decoration:none;font-weight:700">MGL Store-оор төлөх →</a></div>
      </td></tr>
      ${card("Нэхэмжлэлийн дэлгэрэнгүй", details)}
      ${services.length ? card("Үйлчилгээний задаргаа", services) : ""}
      ${arrears.length ? card("Өмнөх төлөгдөөгүй нэхэмжлэлүүд", arrears) : ""}
      <tr><td style="padding:16px 4px;font-size:13px;line-height:1.5;color:#60708D">
        ${phone ? `<p>СӨХ-ийн утас · <a href="tel:${phone}">${phone}</a></p>` : ""}
        <p>${followUp}</p><p>${why}</p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  return { subject, text: plain, html };
}
