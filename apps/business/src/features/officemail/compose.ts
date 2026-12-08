import type { MailMessage, MailMessageDetail } from "./contracts";

export type ComposeMode = "new" | "reply" | "replyAll" | "forward";
export interface ComposeDraft {
  mode: ComposeMode;
  to: string;
  subject: string;
  body: string;
  quote: string;
  includeQuote: boolean;
  replyToMessageId?: string;
}

export function emptyDraft(): ComposeDraft {
  return { mode: "new", to: "", subject: "", body: "", quote: "", includeQuote: true };
}

export function recipientAddresses(value: string): string[] {
  return [...new Map(value.split(/[,;\n]+/).map((address) => address.trim())
    .filter(Boolean).map((address) => [address.toLowerCase(), address])).values()];
}

export function replyRecipients(message: MailMessage, ownAddress: string, all = false): string[] {
  const own = ownAddress.toLowerCase();
  const from = message.from?.address;
  const targets = from?.toLowerCase() === own
    ? message.to.map((address) => address.address)
    : [...(message.replyTo?.length ? message.replyTo.map((address) => address.address) : [from || ""]), ...(all ? [...message.to, ...(message.cc || [])].map((address) => address.address) : [])];
  return recipientAddresses(targets.filter((address) => address.toLowerCase() !== own).join(","));
}

export function messageDraft(mode: Exclude<ComposeMode, "new">, message: MailMessageDetail, ownAddress: string): ComposeDraft {
  const forward = mode === "forward";
  const prefix = forward ? "Fwd:" : "Re:";
  const alreadyPrefixed = forward ? /^(fwd?|wg):\s*/i : /^(re|aw|sv):\s*/i;
  const sender = message.from
    ? `${message.from.name || message.from.address} <${message.from.address}>`
    : "";
  const date = message.date && !Number.isNaN(Date.parse(message.date))
    ? new Intl.DateTimeFormat("mn-MN", { timeZone: "Asia/Ulaanbaatar", dateStyle: "medium", timeStyle: "short" }).format(new Date(message.date))
    : "";
  const header = [
    forward ? "---------- Дамжуулсан захидал ----------" : "---------- Эх захидал ----------",
    `Хэнээс: ${sender}`,
    `Хэнд: ${message.to.map((address) => address.address).join(", ")}`,
    ...(date ? [`Огноо: ${date}`] : []),
    `Гарчиг: ${message.subject || "Гарчиггүй"}`,
  ].join("\n");
  return {
    mode,
    replyToMessageId: forward ? undefined : message.id,
    to: forward ? "" : replyRecipients(message, ownAddress, mode === "replyAll").join(", "),
    subject: alreadyPrefixed.test(message.subject) ? message.subject : `${prefix} ${message.subject}`.trim(),
    body: "",
    quote: `${header}\n\n${message.body.split("\n").map((line) => `> ${line}`).join("\n")}`,
    includeQuote: true,
  };
}

export function draftHasContent(draft: ComposeDraft): boolean {
  return Boolean(draft.to || draft.subject || draft.body || draft.quote);
}

export function outgoingBody(draft: ComposeDraft): string {
  return [draft.body.trim(), draft.includeQuote ? draft.quote : ""].filter(Boolean).join("\n\n");
}
