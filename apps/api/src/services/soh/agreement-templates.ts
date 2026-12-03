import { createHash } from "node:crypto";
import { SohError } from "./policy";

const version = "1.0";
const acceptanceText = "Би дээрх гэрээний нөхцөлтэй бүрэн танилцаж, тухайн тоотод бүртгэлтэй эрхийнхээ хүрээнд зөвшөөрч байна.";
const sharedTerms = "Тухайн тоотод хамаарах эрх, ашиглалтын хугацаа өөрчлөгдвөл оролцогч СӨХ-д мэдэгдэж бүртгэлээ шинэчлүүлнэ. Нөхцөл өөрчлөгдвөл шинэ хувилбарыг танилцуулж, дахин баталгаажуулна.";

const templates = {
  OWNER: {
    role: "OWNER",
    label: "Сууц өмчлөгч",
    title: "Сууц өмчлөгчийн СӨХ-ийн үйлчилгээ, төлбөрийн гэрээ",
    version,
    content: [
      "СӨХ болон сууц өмчлөгч нь энэ тоотод ногдох дундын өмчлөлийн эд хөрөнгийн ашиглалт, хамгаалалт, засвар үйлчилгээний зардлыг мэдээлэх, төлөх нөхцөлийг тохирно.",
      "Өмчлөгч хууль, холбооны дүрэм болон эрх бүхий шийдвэрийн дагуу тогтоосон өөрт ногдох зардлыг нэхэмжлэлд заасан хугацаанд төлнө. Сууцыг бусдад эзэмшүүлж, ашиглуулсан үед эзэмшигч, ашиглагчийн гүйцэтгээгүй үүргийг өмчлөгч хуульд заасны дагуу гүйцэтгэнэ.",
      "СӨХ нэхэмжлэлийн дүн, задаргаа, төлөх хугацаа, төлөлтийн мэдээллийг хүргэнэ. Өмчлөгч төлөлтийн баримтаа авах, зөрүүтэй мэдээллийг СӨХ-д мэдэгдэж шалгуулах эрхтэй.",
      sharedTerms,
    ].join("\n\n"),
  },
  TENANT: {
    role: "TENANT",
    label: "Түрээслэгч",
    title: "Түрээслэгчийн СӨХ-ийн үйлчилгээ, мэдээлэл ашиглах гэрээ",
    version,
    content: [
      "Энэ гэрээ түрээслэгч тухайн тоотод оршин суух хугацаанд дундын эд хөрөнгийг ашиглах, СӨХ-өөс тусад нь олгосон эрхийн хүрээнд үйлчилгээний мэдээлэл хүлээн авах нөхцөлийг зохицуулна.",
      "Түрээслэгч холбооны дүрэм, дундын эд хөрөнгө ашиглах журмыг мөрдөнө. Өмчлөгчтэй төлбөр төлөхөөр тохирсон бол тухайн тоотын нэхэмжлэлд уг төлөлтийг бүртгэнэ. Өмчлөгчийн өмнөх өр болон СӨХ-ийн өмнө хуулиар хүлээсэн төлбөрийн үүрэг өмчлөгчид хэвээр байна.",
      sharedTerms,
    ].join("\n\n"),
  },
  RESIDENT: {
    role: "RESIDENT",
    label: "Бусад оршин суугч",
    title: "Оршин суугчийн СӨХ-ийн үйлчилгээ, мэдээлэл ашиглах нөхцөл",
    version,
    content: [
      "Энэ нөхцөл нь оршин суугч тухайн тоотод оршин суух хугацаанд СӨХ-өөс тусад нь олгосон эрхийн хүрээнд үйлчилгээний мэдээлэл авах, дундын эд хөрөнгийг ашиглахтай холбоотой.",
      "Оршин суугч холбооны дүрэм, ашиглалтын журмыг мөрдөж, эвдрэл гэмтэл илэрвэл СӨХ-д мэдэгдэнэ. Төлбөрийн үүргийг өмчлөгч хуульд заасны дагуу хариуцна.",
      sharedTerms,
    ].join("\n\n"),
  },
} as const;

export type AgreementRole = keyof typeof templates;

export const agreementTemplates = Object.values(templates).map(({ role, title, version, content }) => ({
  role, title, version, content,
}));

export function agreementRole(value: unknown): AgreementRole {
  if (value === "OWNER" || value === "TENANT" || value === "RESIDENT") return value;
  throw new SohError(400, "Гэрээний төрлөө сонгоно уу.");
}

function locationLabel(value: string, label: string) {
  const cleaned = value.trim();
  return cleaned.toLocaleLowerCase("mn").split(/\s+/).at(-1) === label ? cleaned : `${cleaned} ${label}`;
}

export function agreementSnapshot(input: {
  role: AgreementRole;
  householdId: string;
  buildingId: string;
  residentUserId: string;
  issuedById: string;
  issuerName: string;
  residentName: string;
  associationName: string;
  associationTaxId: string | null;
  associationPhone: string | null;
  address: string;
  building: string;
  entrance: string;
  unitNumber: string;
}) {
  const { role, householdId, buildingId, residentUserId, issuedById, residentName, associationName, building, entrance, unitNumber } = input;
  const template = templates[role];
  const location = [
    locationLabel(building, "байр"),
    entrance && locationLabel(entrance, "орц"),
    locationLabel(unitNumber, "тоот"),
  ].filter(Boolean).join(" · ");
  const organization = [associationName, input.associationTaxId && `РД ${input.associationTaxId}`].filter(Boolean).join(" · ");
  const content = [
    `СӨХ: ${organization}`,
    `СӨХ-ийн төлөөлөгч: ${input.issuerName}`,
    `Хаяг: ${input.address}. ${location}`,
    `${template.label}: ${residentName}`,
    input.associationPhone && `СӨХ-ийн холбоо барих утас: ${input.associationPhone}`,
    `Хувилбар: ${template.version}`,
  ].filter(Boolean).join("\n") + `\n\n${template.content}`;
  const contentHash = createHash("sha256").update(JSON.stringify([
    householdId, buildingId, residentUserId, issuedById,
    role, template.version, template.title, content, acceptanceText,
  ])).digest("hex");
  return {
    title: template.title, version: template.version, role, content, contentHash, acceptanceText,
    householdId, buildingId, residentUserId, issuedById, residentName, associationName, building, entrance, unitNumber,
  };
}
