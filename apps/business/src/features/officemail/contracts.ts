export const mailDomains = ["mglbusiness.mn", "mglstore.mn"] as const;
export const userRoles = ["user", "admin"] as const;
export const userStatuses = ["pending", "active", "disabled"] as const;
export const mailFolders = ["inbox", "sent", "drafts", "junk", "trash"] as const;
export const mailboxStatuses = [
  "unprovisioned",
  "provisioning",
  "ready",
  "error",
] as const;

export type MailDomain = (typeof mailDomains)[number];
export type UserRole = (typeof userRoles)[number];
export type UserStatus = (typeof userStatuses)[number];
export type MailFolder = (typeof mailFolders)[number];
export type MailboxStatus = (typeof mailboxStatuses)[number];

export interface User {
  id: string;
  phone: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  email: string | null;
  mailboxStatus: MailboxStatus;
}

export interface SessionResponse {
  user: User | null;
  mailConfigured: boolean;
  mailReady: boolean;
}

export interface LoginRequest {
  phone: string;
  password: string;
}

export interface AdminUserFields {
  name: string;
  role: UserRole;
  status: UserStatus;
  localPart: string | null;
  domain: MailDomain | null;
}

export type AdminUpdateUserRequest = Partial<AdminUserFields> & { id: string };

export interface MailAddress {
  name: string;
  address: string;
}

export interface MailMessage {
  id: string;
  subject: string;
  preview: string;
  from: MailAddress | null;
  to: MailAddress[];
  date: string | null;
  isRead: boolean;
  hasAttachments: boolean;
  threadId?: string;
  replyTo?: MailAddress[];
  cc?: MailAddress[];
}

export interface MailMessageDetail extends MailMessage {
  body: string;
  links?: { label: string; url: string }[];
  bodyParts?: { text: string; url?: string }[];
  conversation?: MailMessage[];
  conversationTruncated?: boolean;
}

export interface MailMessagesResponse {
  messages: MailMessage[];
  nextCursor: string | null;
  total?: number;
  counts?: Partial<Record<MailFolder, { total: number; unread: number }>>;
}

export interface SendMailRequest {
  replyToMessageId?: string;
  to: string[];
  subject: string;
  body: string;
}

export interface SendMailResponse {
  accepted: true;
  rejectedRecipients?: string[];
}

export interface ApiErrorResponse {
  error: string;
  code: string;
}
