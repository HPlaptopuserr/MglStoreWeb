/** Transcribed from the four supplied MGL-MALL-{S,M,L,XL}.pdf presentations. */
export type MallFormatId = "s" | "m" | "l" | "xl";

export interface MallLocation {
  region: string;
  city?: string;
  branches: number;
}

export interface MallFormat {
  id: MallFormatId;
  name: string;
  description: string;
  budgetBillions: number;
  buildingArea: number;
  landHectares: number;
  parking: number;
  floors: string;
  locations: readonly MallLocation[];
}

export const mallFormats: readonly MallFormat[] = [
  {
    id: "s",
    name: "MGL MALL S",
    description:
      "3,000 м² талбайтай, нэг давхар худалдаа, үйлчилгээний төвийн загвар.",
    budgetBillions: 5,
    buildingArea: 3000,
    landHectares: 0.6,
    parking: 55,
    floors: "1",
    locations: [
      { region: "Завхан", city: "Улиастай", branches: 1 },
      { region: "Говь-Алтай", city: "Алтай", branches: 1 },
      { region: "Булган", city: "Булган", branches: 1 },
      { region: "Дундговь", city: "Мандалговь", branches: 1 },
      { region: "Дорноговь", city: "Сайншанд", branches: 1 },
      { region: "Дорноговь", city: "Замын-Үүд", branches: 1 },
      { region: "Төв", city: "Зуунмод", branches: 1 },
      { region: "Хэнтий", city: "Чингис", branches: 1 },
      { region: "Сүхбаатар", city: "Баруун-Урт", branches: 1 },
      { region: "Говьсүмбэр", city: "Чойр", branches: 1 },
      { region: "Орхон", city: "Эрдэнэт-2", branches: 1 },
      { region: "Дархан-Уул", city: "Дархан-2", branches: 1 },
    ],
  },
  {
    id: "m",
    name: "MGL MALL M",
    description:
      "5,000 м² талбай, мезонин давхар бүхий худалдаа, үйлчилгээний төвийн загвар.",
    budgetBillions: 9,
    buildingArea: 5000,
    landHectares: 1,
    parking: 100,
    floors: "1 + мезонин",
    locations: [
      { region: "Дорнод", city: "Чойбалсан", branches: 1 },
      { region: "Ховд", city: "Ховд", branches: 1 },
      { region: "Баян-Өлгий", city: "Өлгий", branches: 1 },
      { region: "Хөвсгөл", city: "Мөрөн", branches: 1 },
      { region: "Увс", city: "Улаангом", branches: 1 },
      { region: "Өвөрхангай", city: "Арвайхээр", branches: 1 },
      { region: "Баянхонгор", city: "Баянхонгор", branches: 1 },
      { region: "Архангай", city: "Цэцэрлэг", branches: 1 },
      { region: "Сэлэнгэ", city: "Сүхбаатар", branches: 1 },
      { region: "Өмнөговь", city: "Даланзадгад", branches: 1 },
    ],
  },
  {
    id: "l",
    name: "MGL MALL L",
    description:
      "8,000 м² талбайтай, хоёр давхар худалдаа, үйлчилгээний төвийн загвар.",
    budgetBillions: 14,
    buildingArea: 8000,
    landHectares: 1.4,
    parking: 175,
    floors: "2",
    locations: [
      { region: "Улаанбаатар", branches: 2 },
      { region: "Орхон", city: "Эрдэнэт", branches: 1 },
      { region: "Дархан-Уул", city: "Дархан", branches: 1 },
    ],
  },
  {
    id: "xl",
    name: "MGL MALL XL",
    description:
      "13,000 м² талбайтай, хоёр давхар худалдаа, үйлчилгээний төвийн загвар.",
    budgetBillions: 31,
    buildingArea: 13000,
    landHectares: 2,
    parking: 300,
    floors: "2",
    locations: [{ region: "Улаанбаатар", branches: 3 }],
  },
];

export const mallNavigation = [
  { label: "MGL MALL M", href: "/mgl-mall/m", id: "m" },
  { label: "MGL MALL L", href: "/mgl-mall/l", id: "l" },
  { label: "MGL MALL S", href: "/mgl-mall/s", id: "s" },
  { label: "MGL MALL XL", href: "/mgl-mall/xl", id: "xl" },
  { label: "MGL PLAZA", href: "/building/projects/euro-plaza", id: "plaza" },
] as const;

export const branchCount = (format: MallFormat) =>
  format.locations.reduce((total, location) => total + location.branches, 0);

export const displayNumber = (value: number) =>
  new Intl.NumberFormat("en-US").format(value);
