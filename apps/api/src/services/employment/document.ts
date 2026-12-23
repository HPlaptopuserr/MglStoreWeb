import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import JSZip from "jszip";
import { Prisma } from "@mgl/database";
import { shiftDescription } from "./calendar";
import PDFDocument from "pdfkit";
import {
  calendarLabel,
  contractNumber,
  localCalendarDay,
  type ContractInput,
  type Stroke,
} from "./terms";

const assets = path.resolve(__dirname, "../../../assets");
const wordNamespace =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export async function makeDocument(
  input: ContractInput,
  organizationName: string,
  id: string,
  createdAt: Date,
) {
  const trial = input.kind === "PROBATION";
  const fields: Record<string, string> = {
    ...input.fields,
    schedule: input.fields.schedule + " " + shiftDescription(input.baseShift),
    employeePhone: input.fields.employeePhone || "—",
    organizationName,
    number: contractNumber(id, createdAt),
    title: trial
      ? "Туршилтаар ажиллуулах хөдөлмөрийн гэрээ"
      : "Хугацаагүй хөдөлмөрийн гэрээ",
    madeOn: calendarLabel(localCalendarDay(createdAt)),
    startsOn: calendarLabel(input.startsOn),
    endClause: input.endsOn
      ? "Туршилт дуусах огноо: " + calendarLabel(input.endsOn) + "."
      : "Гэрээг хугацаагүй байгуулав.",
    termClause: trial
      ? "2.2. Ажилтныг энэ гэрээнд заасан ажлын байрны шаардлагыг хангах эсэхийг шалгах зорилгоор 2.1-д заасан хугацаагаар туршилтаар ажиллуулна."
      : "2.2. Ажилтан энэ гэрээнд заасан ажлын байранд хугацаагүй ажиллана.",
    reviewClause: trial
      ? "2.3. Туршилтын хугацаанд тохиролцсон ажил үүргийн гүйцэтгэл, ажлын чанар, ирц, сахилга батыг үнэлнэ. Хугацаа дуусахаас өмнө талууд үр дүнг дүгнэнэ. Туршилтын хугацааг сунгах бол Хөдөлмөрийн тухай хуулийн 64.2-т нийцүүлэн харилцан бичгээр тохиролцоно."
      : "",
    periodClause: trial
      ? "8.3. Туршилтын хугацаа дууссаны дараах хөдөлмөр эрхлэлтийн харилцааг энэ гэрээний 2.3 болон Хөдөлмөрийн тухай хуульд нийцүүлэн шийдвэрлэнэ."
      : "8.3. Талууд хугацаагүй хөдөлмөрийн харилцаагаа Хөдөлмөрийн тухай хуульд нийцүүлэн зохицуулна.",
    salary: input.salary
      .toFixed(input.salary.isInteger() ? 0 : 2)
      .replace(/\B(?=(\d{3})+(?!\d))/g, ","),
  };
  const zip = await JSZip.loadAsync(
    await readFile(path.join(assets, "employment/contract-mn-v1.docx")),
  );
  const paragraphs: string[] = [];
  for (const file of ["word/document.xml", "word/footer1.xml"]) {
    const part = zip.file(file);
    if (!part) throw new Error("Missing employment template part");
    const doc = new DOMParser().parseFromString(
      await part.async("string"),
      "application/xml",
    );
    for (const para of Array.from(
      doc.getElementsByTagNameNS(wordNamespace, "p"),
    )) {
      const nodes = Array.from(para.getElementsByTagNameNS(wordNamespace, "t"));
      if (
        !trial &&
        nodes.some((node) => node.textContent === "{{reviewClause}}")
      ) {
        para.parentNode?.removeChild(para);
        continue;
      }
      for (const node of nodes) {
        const before = node.textContent ?? "";
        if (!before.includes("{{")) continue;
        node.textContent = before.replace(
          /\{\{(\w+)\}\}/g,
          (_match: string, key: string) => {
            if (!Object.prototype.hasOwnProperty.call(fields, key))
              throw new Error("Invalid employment template field " + key);
            return fields[key];
          },
        );
      }
      if (file === "word/document.xml") {
        const line = Array.from(para.getElementsByTagName("*"))
          .filter(
            (el) =>
              el.namespaceURI === wordNamespace &&
              ["t", "tab", "br"].includes(el.localName),
          )
          .map((el) => (el.localName === "t" ? (el.textContent ?? "") : " "))
          .join("")
          .replace(/\s+/g, " ")
          .trim();
        if (line) paragraphs.push(line);
        if (line.startsWith("8.5.")) {
          const additions = input.fields.additionalConditions
            .split(/\r?\n/)
            .map((text) => text.trim())
            .filter(Boolean);
          if (new Prisma.Decimal(input.monthlyBonus.amountMnt).gt(0)) {
            additions.push(
              `Сарын урамшууллын тохиролцсон дүн: ${input.monthlyBonus.amountMnt} төгрөг.${input.monthlyBonus.condition ? ` Олгох нөхцөл: ${input.monthlyBonus.condition}` : ""}`,
            );
          }
          let anchor = para;
          for (const [index, text] of additions.entries()) {
            const content = `8.5.${index + 1}. ${text}`;
            const extra = doc.createElementNS(wordNamespace, "w:p");
            const style = Array.from(para.childNodes).find(
              (node) => node.nodeName === "w:pPr",
            );
            if (style) extra.appendChild(style.cloneNode(true));
            const run = doc.createElementNS(wordNamespace, "w:r");
            const value = doc.createElementNS(wordNamespace, "w:t");
            value.appendChild(doc.createTextNode(content));
            run.appendChild(value);
            extra.appendChild(run);
            anchor.parentNode?.insertBefore(extra, anchor.nextSibling);
            anchor = extra;
            paragraphs.push(content);
          }
        }
      }
    }
    zip.file(file, new XMLSerializer().serializeToString(doc));
  }
  const document = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  return {
    document,
    paragraphs,
    contentHash: createHash("sha256").update(document).digest("hex"),
  };
}

export interface Signer {
  name: string;
  time: Date;
  strokes: Stroke[];
}

function drawSigner(pdf: PDFKit.PDFDocument, label: string, signer: Signer) {
  if (pdf.y > pdf.page.height - 172) pdf.addPage();
  const x = pdf.page.margins.left;
  pdf.fontSize(11).text(label + " · " + signer.name);
  const at = localCalendarDay(signer.time)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
  pdf.fontSize(9).text(at + " (Улаанбаатар)", { lineGap: 2 });
  const y = pdf.y + 4;
  pdf.save().lineWidth(1.25).lineCap("round").lineJoin("round");
  for (const points of signer.strokes) {
    const first = points[0];
    pdf.moveTo(x + first[0] * 0.18, y + first[1] * 0.06);
    for (const [px, py] of points.slice(1))
      pdf.lineTo(x + px * 0.18, y + py * 0.06);
    pdf.stroke();
  }
  pdf.restore();
  pdf.y = y + 70;
}

export async function acceptedPdf(
  paragraphs: string[],
  number: string,
  employer: Signer,
  employee: Signer,
): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: "A4",
    margins: { top: 48, bottom: 48, left: 54, right: 49 },
    info: { Title: paragraphs[0], Author: employer.name },
    compress: true,
  });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdf.once("end", () => resolve(Buffer.concat(chunks)));
    pdf.once("error", reject);
  });
  pdf.font(path.join(assets, "fonts/NotoSans-Regular.ttf"));
  for (const [index, text] of paragraphs.entries()) {
    const heading =
      index === 0 ||
      (text.length < 90 && text === text.toLocaleUpperCase("mn-MN"));
    if (heading && pdf.y > pdf.page.height - 100) pdf.addPage();
    pdf.fontSize(index === 0 ? 16 : heading ? 11 : 10).text(text, {
      paragraphGap: heading ? 6 : 3,
      lineGap: 1,
      align: index === 0 ? "center" : "left",
    });
  }
  if (pdf.y > pdf.page.height - 330) pdf.addPage();
  pdf.moveDown().fontSize(13).text("Гэрээний цахим баталгаажуулалт");
  pdf
    .fontSize(9)
    .text(
      "Гэрээ № " +
        number +
        ". Талууд гэрээний эхтэй танилцаж, зөвшөөрч гарын үсгээ зурсан.",
      { paragraphGap: 8 },
    );
  drawSigner(pdf, "Ажил олгогчийг төлөөлж", employer);
  drawSigner(pdf, "Ажилтан", employee);
  pdf.end();
  return result;
}
