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

function MessageLinks({ links }: { links?: { label: string; url: string }[] }) {
  const safeLinks = links?.flatMap(link => {
    try {
      const url = new URL(link.url);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? [{ ...link, url: url.href, host: url.hostname }] : [];
    } catch { return []; }
  });
  if (!safeLinks?.length) return null;
  return <section className="message-links" aria-label="Захидлын холбоосууд"><h3>Захидлын холбоосууд</h3>{safeLinks.map(link => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer"><strong>{link.label}</strong><small>{link.host} ↗</small></a>)}</section>;
}

export function MessageContent({ body, links }: { body: string; links?: { label: string; url: string }[] }) {
  const quoted = body.search(/\n(?:On [\s\S]{0,500}?wrote:\s*\n|[-]{5,} (?:Эх|Дамжуулсан) захидал|>)/);
  if (quoted < 0) return <><PlainText body={body} /><MessageLinks links={links} /></>;
  return <><PlainText body={body.slice(0, quoted).trimEnd()} /><details className="quoted-message"><summary>Өмнөх захидлыг харах</summary><div><PlainText body={body.slice(quoted).trimStart()} /></div></details><MessageLinks links={links} /></>;
}
