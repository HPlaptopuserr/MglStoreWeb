const defaultPublicOrigin = "https://org.mglstore.mn";

export function restaurantMenuUrl(token: string) {
  if (!token) return "";
  let origin = defaultPublicOrigin;
  try {
    const configured = new URL(
      process.env.NEXT_PUBLIC_ORG_URL?.trim() || defaultPublicOrigin,
    );
    if (configured.protocol === "https:" || configured.protocol === "http:")
      origin = configured.origin;
  } catch {
    // A kiosk origin may be reachable only on the restaurant network.
  }
  return `${origin}/menu/${encodeURIComponent(token)}`;
}

const escapeHtml = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

export function printRestaurantMenuQr({
  title,
  heading,
  subtitle,
  instruction,
  url,
  svg,
}: {
  title: string;
  heading: string;
  subtitle?: string;
  instruction: string;
  url: string;
  svg: string;
}) {
  const trigger = document.activeElement;
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";

  const cleanup = () => {
    window.setTimeout(() => {
      if (
        document.activeElement === iframe &&
        trigger instanceof HTMLElement &&
        trigger.isConnected
      ) {
        trigger.focus({ preventScroll: true });
      }
      iframe.remove();
    }, 800);
  };

  iframe.onload = () => {
    const printWindow = iframe.contentWindow;
    if (!printWindow) {
      cleanup();
      return;
    }
    window.setTimeout(() => {
      try {
        printWindow.focus();
        printWindow.print();
      } finally {
        cleanup();
      }
    }, 80);
  };

  iframe.srcdoc = `<!doctype html>
    <html lang="mn">
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(title)}</title>
        <style>
          @page { size: A4 portrait; margin: 12mm; }
          * { box-sizing: border-box; }
          body {
            margin: 0;
            color: #111827;
            background: #fff;
            font-family: "Segoe UI", Arial, Helvetica, sans-serif;
            text-align: center;
            min-height: calc(100vh - 24mm);
            display: flex;
            align-items: flex-start;
            justify-content: center;
            padding-top: 8mm;
          }
          .card {
            width: 82mm;
            border: 1.4pt solid #111827;
            border-radius: 14pt;
            padding: 8mm 7mm;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 4mm;
            break-inside: avoid;
            page-break-inside: avoid;
          }
          p { margin: 0; line-height: 1.35; }
          .table { font-size: 27pt; font-weight: 800; line-height: 1; }
          .qr-note { max-width: 68mm; font-size: 14pt; font-weight: 700; line-height: 1.25; }
          .qr-box {
            display: flex;
            width: 58mm;
            height: 58mm;
            align-items: center;
            justify-content: center;
          }
          .qr-box svg {
            display: block;
            width: 58mm !important;
            height: 58mm !important;
          }
          .url { max-width: 68mm; overflow-wrap: anywhere; font-size: 6pt; color: #6b7280; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="table">${escapeHtml(heading)}</div>
          ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ""}
          <p class="qr-note">${escapeHtml(instruction)}</p>
          <div class="qr-box">${svg}</div>
          <p class="url">${escapeHtml(url)}</p>
        </div>
      </body>
    </html>`;

  document.body.appendChild(iframe);
}
