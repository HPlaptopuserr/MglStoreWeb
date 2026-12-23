import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { applicableContractBonuses } from "./contract-bonus";
import { defaultShift } from "./calendar";
import { makeDocument } from "./document";
import { parseContract, parseMonthlyContractBonus } from "./terms";

const body = {
  kind: "INDEFINITE",
  startsOn: "2026-12-01",
  endsOn: null,
  monthlySalary: "3000000",
  requestKey: "monthly-bonus-test-20261223",
  baseShift: defaultShift,
  fields: {
    employeeName: "Ажилтан", employeeAddress: "Хаяг", employeePhone: "",
    representativeName: "Захирал", representativeTitle: "Эзэмшигч", place: "Улаанбаатар",
    workplace: "Оффис", workAddress: "Хаяг", jobTitle: "Мэргэжилтэн", duties: "Ажил үүрэг",
    conditions: "Хэвийн", schedule: "Үндсэн хуваарь", paySchedule: "Сар бүр",
    additionalConditions: "Зайнаас ажиллах өдрийг тохирно.",
  },
};
const date = (value: string) => new Date(`${value}T00:00:00Z`);
const contract = (id: string, start: string, amountMnt: string, end: string | null = null) => ({
  id, startsOn: date(start), endsOn: end ? date(end) : null,
  employeeSignedAt: date(start), terms: { monthlyBonus: { amountMnt, condition: `Нөхцөл ${id}` } },
});
const query = { month: "2026-12", asOf: "2026-12-23" };

test("optional monthly contract bonus is typed money, not inferred from free text", () => {
  assert.deepEqual(parseContract(body).monthlyBonus, { amountMnt: "0.00", condition: "" });
  assert.deepEqual(parseMonthlyContractBonus({ amountMnt: "300000.5", condition: "  Сарын үр дүн  " }), {
    amountMnt: "300000.50", condition: "Сарын үр дүн",
  });
  for (const amountMnt of ["-1", "1e6", "1.001", "NaN", "100000000000000", 10]) {
    assert.throws(() => parseMonthlyContractBonus({ amountMnt }));
  }
  assert.throws(() => parseMonthlyContractBonus({ amountMnt: "1", condition: "x".repeat(2001) }));
  assert.throws(() => parseMonthlyContractBonus({ amountMnt: "1", condition: "bad\u0001text" }));
});

test("bonus amount and exact user condition are in Word and review before signatures, and change the signed content hash", async () => {
  const plain = await makeDocument(parseContract(body), "Байгууллага", "bonus-test", date("2026-12-23"));
  const input = parseContract({ ...body, monthlyBonus: { amountMnt: "300000", condition: "Гүйцэтгэл >= 90% & чанар <алдаагүй>" } });
  const made = await makeDocument(input, "Байгууллага", "bonus-test", date("2026-12-23"));
  const bonusIndex = made.paragraphs.findIndex((line) => line.includes("300000.00 төгрөг"));
  assert.ok(bonusIndex > made.paragraphs.findIndex((line) => line.startsWith("8.5.1.")));
  assert.ok(bonusIndex < made.paragraphs.indexOf("ГЭРЭЭ БАЙГУУЛСАН:"));
  assert.ok(made.paragraphs[bonusIndex].includes(input.monthlyBonus.condition));
  assert.ok(made.paragraphs.some((line) => line.includes(body.fields.additionalConditions)));
  assert.notEqual(made.contentHash, plain.contentHash);
  const zip = await JSZip.loadAsync(made.document);
  const xml = await zip.file("word/document.xml")!.async("string");
  const parsed = new DOMParser().parseFromString(xml, "application/xml");
  assert.ok(parsed.documentElement.textContent?.includes(made.paragraphs[bonusIndex]));
  const changed = await makeDocument(parseContract({ ...body, monthlyBonus: { amountMnt: "300001", condition: input.monthlyBonus.condition } }), "Байгууллага", "bonus-test", date("2026-12-23"));
  assert.notEqual(changed.contentHash, made.contentHash);
});

test("a replacement divides applicable bonus definitions and awards are never assumed", () => {
  const definitions = applicableContractBonuses([
    contract("older", "2026-11-01", "100000"), contract("newer", "2026-12-10", "200000"),
    contract("future", "2026-12-25", "900000"),
  ], query);
  assert.deepEqual(definitions.map((row) => [row.contractId, row.amountMnt, row.applicableFrom, row.applicableTo]), [
    ["older", "100000.00", "2026-12-01", "2026-12-09"],
    ["newer", "200000.00", "2026-12-10", "2026-12-23"],
  ]);
  assert.ok(definitions.every((row) => !("award" in row)));
});

test("an expired replacement never revives older bonus and employment end is inclusive", () => {
  const rows = [contract("older", "2026-11-01", "100000"), contract("replacement", "2026-12-10", "200000", "2026-12-15")];
  assert.deepEqual(applicableContractBonuses(rows, query).map((row) => row.applicableTo), ["2026-12-09", "2026-12-15"]);
  assert.deepEqual(applicableContractBonuses(rows, { ...query, employmentEndedAt: date("2026-12-12") }).map((row) => row.applicableTo), ["2026-12-09", "2026-12-12"]);
  assert.deepEqual(applicableContractBonuses(rows, { month: "2027-01", asOf: "2027-01-15" }), []);
});

test("same-day contract selection is deterministic and legacy text does not become a bonus", () => {
  const a = contract("a", "2026-12-01", "100000");
  const z = contract("z", "2026-12-01", "200000");
  assert.equal(applicableContractBonuses([a, z], query)[0].contractId, "z");
  a.employeeSignedAt = date("2026-12-02");
  assert.equal(applicableContractBonuses([a, z], query)[0].contractId, "a");
  assert.deepEqual(applicableContractBonuses([{ ...a, terms: { additionalConditions: "Урамшуулал 300000 төгрөг" } }], query), []);
});
