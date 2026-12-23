export type OfficeRole = "OWNER" | "ADMIN" | "STAFF";
export interface OfficeOrganization {
  id: string;
  name: string;
  role: OfficeRole;
  canUseTasks: boolean;
  canManageTasks: boolean;
  canViewFinance: boolean;
  canOpenAttendance: boolean;
}
export interface OfficeSession {
  user: { id: string; name: string };
  organizations: OfficeOrganization[];
  organizationId: string | null;
}
export interface OfficeMember {
  id: string;
  name: string;
  role: OfficeRole;
}
export type OfficeTaskStatus =
  | "PENDING"
  | "IN_PROGRESS"
  | "PENDING_REVIEW"
  | "DONE"
  | "CANCELLED";
export interface OfficePerson {
  id: string;
  fullName: string;
}
export interface OfficeAssignment {
  id: string;
  userId: string;
  fullName: string;
  status: OfficeTaskStatus;
  submittedAt: string | null;
  approvedAt: string | null;
  performanceStars: number | null;
  productivityPercent: number | null;
  evaluationNote: string | null;
  evidenceImages: { id: string; url: string; originalName: string | null }[];
}
export interface OfficeTask {
  id: string;
  organizationId: string;
  title: string;
  description: string | null;
  priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  dueAt: string | null;
  createdAt: string;
  createdBy: OfficePerson;
  assignees: OfficeAssignment[];
  subTasks: { id: string; title: string; isCompleted: boolean }[];
  comments: {
    id: string;
    body: string;
    createdAt: string;
    author: OfficePerson;
  }[];
}
