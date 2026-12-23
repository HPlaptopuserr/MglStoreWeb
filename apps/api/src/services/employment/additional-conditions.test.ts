import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { parseContract } from "./terms";
import { defaultShift } from "./calendar";
import { makeDocument } from "./document";
const fields = {
  employeeName: "Ажилтан",
  employeeAddress: "Хаяг",
  employeePhone: "",
  representativeName: "Төлөөлөгч",
  representativeTitle: "Захирал",
  place: "Улаанбаатар",
  workplace: "Оффис",
  workAddress: "Хаяг",
  jobTitle: "Мэргэжилтэн",
  duties: "Ажил үүрэг",
  conditions: "Хэвийн",
  schedule: "Үндсэн хуваарь",
  paySchedule: "Сар бүр",
};
const body = {
  kind: "INDEFINITE",
  startsOn: "2026-12-01",
  endsOn: null,
  monthlySalary: "3000000",
  requestKey: "additional-condition-test",
  baseShift: defaultShift,
  fields,
};
test("legacy clients may omit optional additional conditions", () => {
  assert.equal(parseContract(body).fields.additionalConditions, "");
});
test("additional conditions are bounded and reject control characters", () => {
  for (const text of ["x".repeat(5001), "bad\u0001text"])
    assert.throws(() =>
      parseContract({
        ...body,
        fields: { ...fields, additionalConditions: text },
      }),
    );
});
test("additional conditions persist in review paragraphs and Word before signatures", async () => {
  const input = parseContract({
    ...body,
    fields: {
      ...fields,
      additionalConditions:
        "Тоног төхөөрөмж & хэрэгсэл <бүртгэлтэй>\nЗайнаас ажиллах өдрийг тохиролцоно.",
    },
  });
  const result = await makeDocument(
    input,
    "Туршилтын байгууллага",
    "test-additions-contract",
    new Date("2026-12-23T01:00:00Z"),
  );
  const index = result.paragraphs.findIndex((p) => p.startsWith("8.5.1."));
  assert.ok(index > 0);
  assert.equal(
    result.paragraphs[index],
    "8.5.1. Тоног төхөөрөмж & хэрэгсэл <бүртгэлтэй>",
  );
  assert.equal(
    result.paragraphs[index + 1],
    "8.5.2. Зайнаас ажиллах өдрийг тохиролцоно.",
  );
  assert.ok(index < result.paragraphs.indexOf("ГЭРЭЭ БАЙГУУЛСАН:"));
  const zip = await JSZip.loadAsync(result.document);
  const xml = await zip.file("word/document.xml")!.async("string");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  assert.ok(
    doc.documentElement.textContent?.includes(result.paragraphs[index]),
  );
});
