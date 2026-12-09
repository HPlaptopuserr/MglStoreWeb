import { Fragment } from "react";

const messageDate = new Intl.DateTimeFormat("mn-MN", {
  timeZone: "Asia/Ulaanbaatar",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatMessageDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : messageDate.format(date);
}

// Mail stays plain text. Only HTTP(S) URLs become links; no HTML is interpreted.
function PlainText({ body }: { body: string }) {
  const parts = body.split(/(https?:\/\/[^\s<>"']+)/g);
  return parts.map((part, index) => {
    if (!/^https?:\/\//.test(part))
      return <Fragment key={index}>{part}</Fragment>;
    const url = part.replace(/[.,;!?]+$/, "");
    return (
      <Fragment key={index}>
        <a href={url} target="_blank" rel="noopener noreferrer">
          {url}
        </a>
        {part.slice(url.length)}
      </Fragment>
    );
  });
}

interface BodyPart {
  text: string;
  url?: string;
}
function safeUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}
function LinkedText({ parts }: { parts: BodyPart[] }) {
  return parts.map((part, index) => {
    const url = part.url ? safeUrl(part.url) : null;
    return url ? (
      <a
        className="message-inline-link"
        key={index}
        href={url.href}
        target="_blank"
        rel="noopener noreferrer"
        title={url.hostname}
      >
        {part.text}
      </a>
    ) : (
      <PlainText key={index} body={part.text} />
    );
  });
}
function sliceParts(parts: BodyPart[], start: number, end: number) {
  let offset = 0;
  return parts.flatMap((part) => {
    const from = Math.max(0, start - offset);
    const to = Math.min(part.text.length, end - offset);
    offset += part.text.length;
    return from < to ? [{ ...part, text: part.text.slice(from, to) }] : [];
  });
}
export function MessageContent({
  body,
  bodyParts,
}: {
  body: string;
  bodyParts?: BodyPart[];
}) {
  const parts = bodyParts?.length ? bodyParts : [{ text: body }];
  const text = parts.map((part) => part.text).join("");
  const quoted = text.search(
    /\n(?:On [\s\S]{0,500}?wrote:\s*\n|[-]{5,} (?:Эх|Дамжуулсан) захидал|>)/,
  );
  if (quoted < 0) return <LinkedText parts={parts} />;
  return (
    <>
      <LinkedText parts={sliceParts(parts, 0, quoted)} />
      <details className="quoted-message">
        <summary>Өмнөх захидлыг харах</summary>
        <div>
          <LinkedText parts={sliceParts(parts, quoted, text.length)} />
        </div>
      </details>
    </>
  );
}
