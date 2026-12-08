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
export function MessageContent({ body }: { body: string }) {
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
