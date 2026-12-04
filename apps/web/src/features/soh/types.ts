export interface EmailProfile {
  email: string | null;
  verified: boolean;
}
export interface Association {
  id: string;
  address: string;
  merchantCode: string | null;
  autoBilling: boolean;
  defaultMonthlyFee: string | null;
  billingDay: number;
  dueDay: number;
  reminderDay: number;
  organization: {
    id: string;
    name: string;
    taxId: string;
    phone: string | null;
  };
}
export interface Building {
  id: string;
  name: string;
  address: string | null;
  floors: number | null;
  entranceCount: number | null;
  unitCount: number | null;
  stats: {
    units: number;
    connected: number;
    invited: number;
    unpaid: number;
    overdue: number;
  };
}
export interface FloorUnitOverride {
  fromFloor: number;
  toFloor: number;
  unitsPerFloor: number;
}
export interface BuildingLayout {
  name: string;
  address?: string;
  numbering: "sequential" | "floor";
  startNumber: number;
  entrances: {
    label: string;
    floors: number;
    unitsPerFloor: number;
    floorOverrides?: FloorUnitOverride[];
    skip?: string[];
  }[];
}
export interface BuildingPreview {
  units: { entrance: string; floor: number | null; unitNumber: string }[];
  total: number;
  conflicts: string[];
}
export interface MaskedResident {
  id: string;
  maskedName: string;
  maskedPhone: string | null;
}
export interface HouseholdImportReport {
  valid: number;
  errors: { row: number; field: string; message: string }[];
  imported: number;
}
export interface BuildingUnit {
  householdId: string;
  entrance: string;
  floor: number | null;
  unitNumber: string;
  residentName: string;
  resident: MaskedResident | null;
  invite: { expiresAt: string } | null;
  monthlyFee: string;
  isActive: boolean;
  archivedAt?: string | null;
  balance: { unpaid: string; overdue: string };
}
export interface Household {
  id: string;
  building: string;
  entrance: string;
  unitNumber: string;
  floor: number | null;
  residentName: string;
  phone: string | null;
  monthlyFee: string;
  isActive: boolean;
  residentUserId: string | null;
  archivedAt?: string | null;
  resident: {
    email: string;
    sohEmailVerification: { email: string; verifiedAt: string | null } | null;
  } | null;
}
export interface ServiceItem {
  name: string;
  amount: string;
}
export interface ServiceTemplate {
  total: string;
  items: ServiceItem[];
}
export interface Charge {
  id: string;
  period: string;
  amount: string;
  dueAt: string;
  paidAt: string | null;
  serviceItems: ServiceItem[];
  kind?: "monthly" | "one_off";
  title?: string | null;
  voidedAt?: string | null;
}
export interface AdminCharge extends Charge {
  reminderStatus: string;
  reminderSentAt: string | null;
  voidReason?: string | null;
  manualPaymentMethod?: "cash" | "transfer" | null;
  manualPaymentNote?: string | null;
  household: Pick<
    Household,
    "building" | "entrance" | "unitNumber" | "residentName"
  >;
  payment: { id: string; status: string } | null;
}
export interface ChargeReport {
  charges: AdminCharge[];
  summary: { total: number; paid: number; invoiced: string; collected: string };
}
export interface ResidentHousehold {
  id: string;
  building: string;
  entrance: string;
  floor?: number | null;
  address?: string | null;
  unitNumber: string;
  association: { organization: { name: string; phone: string | null } };
  charges: Charge[];
}
export interface Payment {
  id: string;
  amount: string;
  invoiceCount?: number;
  status: string;
  qrText: string | null;
  bankLinks: { name: string; link: string }[];
  paidAt: string | null;
}
export type SohRequest = <T>(path: string, init?: RequestInit) => Promise<T>;
export { money, dateLabel, currentMonth } from "./format";
