export const REFERENCE_PROJECT_SLUG = "euro-plaza" as const;
export type ReferenceProjectSlug = typeof REFERENCE_PROJECT_SLUG;

export interface ProjectProgressPhoto {
  id: string;
  imageUrl: string;
  caption: string;
  takenOn: string;
}

export interface ProjectInfoSection {
  id: string;
  title: string;
  body: string;
  imageUrl: string;
  caption: string;
}
export interface ProjectFact {
  id: string;
  value: string;
  label: string;
}
export const projectContentAssets = [
  "/building/euro-plaza/vision-mgl-mall-surrounding-parking.png",
  "/building/euro-plaza/aerial.jpeg",
  "/building/euro-plaza/mall.jpeg",
  "/building/euro-plaza/introduction.jpeg",
] as const;
export function isProjectContentImage(value: string): boolean {
  return (
    projectContentAssets.some((asset) => asset === value) ||
    isProjectProgressImage(value)
  );
}
export interface ProjectProgressContent {
  title: string;
  summary: string;
  description: string;
  address: string;
  statusLabel: string;
  completionLabel: string;
  contactPhone: string;
  heroImageUrl: string;
  aboutImageUrl: string;
  masterplanTitle: string;
  masterplanDescription: string;
  showMasterplan: boolean;
  showLayouts: boolean;
  facts: readonly ProjectFact[];
  sections: readonly ProjectInfoSection[];
  photos: readonly ProjectProgressPhoto[];
}

export interface ProjectProgressState {
  content: ProjectProgressContent;
  version: number;
  updatedAt: string | null;
}

export function defaultProjectProgress(): ProjectProgressState {
  return {
    version: 0,
    updatedAt: null,
    content: {
      title: "Mgl Plaza",
      summary: "Орон сууц, худалдаа, үйлчилгээ нэг дор.",
      description:
        "Mgl Plaza нь Улаанбаатар хотын 3, 4-р хорооллын бүсэд орон сууц, MGL MALL худалдаа, үйлчилгээний төвийг нэг дор төлөвлөсөн төсөл юм.",
      address: "Улаанбаатар · 3, 4-р хороолол",
      statusLabel: "",
      completionLabel: "",
      contactPhone: "95114691",
      heroImageUrl: projectContentAssets[0],
      aboutImageUrl: projectContentAssets[1],
      masterplanTitle: "Амьдрахад ойр. Бүхэнд ойр.",
      masterplanDescription:
        "Орон сууц, үйлчилгээ, ногоон орчин нэгдсэн төлөвлөлтөд.",
      showMasterplan: true,
      showLayouts: true,
      facts: [
        { id: "floors", value: "16", label: "ДАВХАР" },
        { id: "homes", value: "195", label: "ТАНИЛЦУУЛГАД ЗААСАН АЙЛ" },
        { id: "layouts", value: "7", label: "ТӨЛӨВЛӨЛТИЙН ТӨРӨЛ" },
        { id: "area", value: "34.26–71.37", label: "М² СОНГОЛТ" },
      ],
      sections: [
        {
          id: "mall",
          title: "Таны бизнесийн шинэ хаяг. MGL MALL.",
          body: "Худалдаа, үйлчилгээ, өдөр тутмын хэрэглээг нэг дор төвлөрүүлсэн орчин.\n\nB1 — MGL MALL\n1F — Банк, брэндийн дэлгүүрүүд. Сул талбай үлдээгүй.\n2F — Технологийн худалдаа\n3F — Худалдаа, үйлчилгээ\n4-р давхрын шинэчилсэн төлөвлөлт хүлээгдэж байна.",
          imageUrl: projectContentAssets[2],
          caption: "Эх танилцуулгын дүрслэл",
        },
        {
          id: "advantages",
          title: "Төслийн давуу тал",
          body: "3, 4-р хорооллын бүсэд, худалдаа үйлчилгээ болон нийтийн тээвэрт ойр.\n\nТом цонх, байгалийн гэрэлтүүлэг, орон зайн оновчтой зохион байгуулалт.\n\nНогоон байгууламж, амралтын талбайтай нэгдсэн төлөвлөлт.",
          imageUrl: "",
          caption: "",
        },
        {
          id: "faq",
          title: "Танд хэрэгтэй мэдээлэл",
          body: "1 өрөө: 34.26, 36.88 м².\n2 өрөө: 49.32, 51.90, 53.63 м².\n3 өрөө: 60.98, 71.37 м².\n\n2023 оны ажлын зурагт 5–10-р давхар бүр 14 айл, 11–16-р давхар бүр 12 айл буюу нийт 156 айл байна. Танилцуулгын 195 айлтай зөрүүтэй. Үнэ, төлбөрийн нөхцөлийг борлуулалтаас лавлана уу.",
          imageUrl: "",
          caption: "",
        },
      ],
      photos: [],
    },
  };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isProjectProgressImage(value: string): boolean {
  if (
    /^\/api\/forms\/mgl-club\/website-images\/[0-9a-f-]{36}\.webp$/i.test(value)
  )
    return true;
  try {
    const url = new URL(value);
    return (
      value.length <= 500 &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^\/storage\/v1\/object\/public\/product-images\/mgl-club\/website\/[0-9a-f-]{36}\.webp$/i.test(
        url.pathname,
      )
    );
  } catch {
    return false;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim().length <= max
    ? value.trim()
    : null;
}
function validDate(value: string): boolean {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export function parseProjectProgressContent(
  input: unknown,
): ProjectProgressContent | null {
  const row = record(input);
  if (!row) return null;
  const title = text(row.title, 120),
    summary = text(row.summary, 300),
    description = text(row.description, 6000),
    address = text(row.address, 300),
    statusLabel = text(row.statusLabel, 160),
    completionLabel = text(row.completionLabel, 160),
    contactPhone = text(row.contactPhone, 60);
  if (
    !title ||
    summary === null ||
    description === null ||
    address === null ||
    statusLabel === null ||
    completionLabel === null ||
    contactPhone === null ||
    !/^[+\d ()-]*$/.test(contactPhone) ||
    !Array.isArray(row.photos) ||
    row.photos.length > 30
  )
    return null;
  const photos: ProjectProgressPhoto[] = [],
    ids = new Set<string>();
  for (const item of row.photos as unknown[]) {
    const photo = record(item);
    if (!photo) return null;
    const id = text(photo.id, 36),
      imageUrl = text(photo.imageUrl, 500),
      caption = text(photo.caption, 200),
      takenOn = text(photo.takenOn, 10);
    if (
      !id ||
      !uuid.test(id) ||
      ids.has(id) ||
      !imageUrl ||
      !isProjectProgressImage(imageUrl) ||
      caption === null ||
      takenOn === null ||
      !validDate(takenOn)
    )
      return null;
    ids.add(id);
    photos.push({ id, imageUrl, caption, takenOn });
  }
  const heroImageUrl = text(row.heroImageUrl, 500),
    aboutImageUrl = text(row.aboutImageUrl, 500),
    masterplanTitle = text(row.masterplanTitle, 200),
    masterplanDescription = text(row.masterplanDescription, 1000);
  if (
    heroImageUrl === null ||
    (heroImageUrl && !isProjectContentImage(heroImageUrl)) ||
    aboutImageUrl === null ||
    (aboutImageUrl && !isProjectContentImage(aboutImageUrl)) ||
    !masterplanTitle ||
    masterplanDescription === null ||
    typeof row.showMasterplan !== "boolean" ||
    typeof row.showLayouts !== "boolean" ||
    !Array.isArray(row.sections) ||
    row.sections.length > 30 ||
    !Array.isArray(row.facts) ||
    row.facts.length > 12
  )
    return null;
  const sections: ProjectInfoSection[] = [],
    facts: ProjectFact[] = [],
    sectionIds = new Set<string>(),
    factIds = new Set<string>();
  for (const item of row.sections as unknown[]) {
    const section = record(item);
    if (!section) return null;
    const id = text(section.id, 60),
      title = text(section.title, 200),
      body = text(section.body, 6000),
      imageUrl = text(section.imageUrl, 500),
      caption = text(section.caption, 200);
    if (
      !id ||
      !/^[a-z0-9-]+$/i.test(id) ||
      sectionIds.has(id) ||
      !title ||
      body === null ||
      imageUrl === null ||
      (imageUrl && !isProjectContentImage(imageUrl)) ||
      caption === null
    )
      return null;
    sectionIds.add(id);
    sections.push({ id, title, body, imageUrl, caption });
  }
  for (const item of row.facts as unknown[]) {
    const fact = record(item);
    if (!fact) return null;
    const id = text(fact.id, 60),
      value = text(fact.value, 100),
      label = text(fact.label, 150);
    if (!id || !/^[a-z0-9-]+$/i.test(id) || factIds.has(id) || !value || !label)
      return null;
    factIds.add(id);
    facts.push({ id, value, label });
  }
  return {
    title,
    summary,
    description,
    address,
    statusLabel,
    completionLabel,
    contactPhone,
    heroImageUrl,
    aboutImageUrl,
    masterplanTitle,
    masterplanDescription,
    showMasterplan: row.showMasterplan,
    showLayouts: row.showLayouts,
    facts,
    sections,
    photos,
  };
}

export function parseProjectProgressState(
  input: unknown,
): ProjectProgressState | null {
  const row = record(input);
  if (
    !row ||
    typeof row.version !== "number" ||
    !Number.isSafeInteger(row.version) ||
    row.version < 0 ||
    !(
      row.updatedAt === null ||
      (typeof row.updatedAt === "string" &&
        Number.isFinite(Date.parse(row.updatedAt)))
    )
  )
    return null;
  const content = parseProjectProgressContent(row.content);
  return content
    ? { content, version: row.version, updatedAt: row.updatedAt }
    : null;
}
