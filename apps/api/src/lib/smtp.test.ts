import assert from "node:assert/strict";
import test from "node:test";
import net from "node:net";
import { once } from "node:events";
import { sendSmtpMail } from "./smtp";

test("SMTP sends a branded UTF-8 sender using the configured envelope and embeds the fiscal PNG", async t => {
  let received = "";
  let envelope = "";
  let refuseDelivery = false;
  const server = net.createServer(socket => {
    socket.setEncoding("utf8");
    socket.write("220 ready\r\n");
    let buffer = "";
    let data = false;
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (data) {
        if (!buffer.endsWith("\r\n.\r\n")) return;
        received = buffer;
        buffer = "";
        data = false;
        socket.write("250 accepted\r\n");
        return;
      }
      while (buffer.includes("\r\n")) {
        const end = buffer.indexOf("\r\n");
        const command = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (command.startsWith("MAIL FROM")) {
          envelope = command;
          if (refuseDelivery) { socket.write("550 refused\r\n"); continue; }
        }
        if (command === "DATA") { data = true; socket.write("354 send\r\n"); }
        else if (command === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const values = {
    SMTP_HOST: "127.0.0.1", SMTP_PORT: String(address.port), SMTP_SECURE: "false",
    SMTP_REQUIRE_TLS: "false", SMTP_FROM: "MGL <receipt@mglstore.mn>",
    SMTP_USER: "", SMTP_PASS: "", EMAIL_CAPTURE_FILE: "",
  };
  const old = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => { for (const key of Object.keys(values)) {
    if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
  } });
  await sendSmtpMail({
    to: "customer@example.com", fromName: "Ресторан · MGL", subject: "Баримт", text: "Receipt",
    html: '<img src="cid:ebarimt-receipt" />', requireDelivery: true,
    inlineAttachments: [{ contentId: "ebarimt-receipt", content: Buffer.from([137, 80, 78, 71]) }],
  });
  assert.equal(envelope, "MAIL FROM:<receipt@mglstore.mn>");
  assert.match(received, /From: =\?UTF-8\?B\?.+\?= <receipt@mglstore.mn>/);
  assert.match(received, /multipart\/related/);
  assert.match(received, /multipart\/alternative/);
  assert.match(received, /Content-ID: <ebarimt-receipt>/);
  assert.match(received, /iVBORw==/);
  refuseDelivery = true;
  t.mock.method(console, "error", () => undefined);
  await assert.rejects(sendSmtpMail({
    to: "customer@example.com", subject: "Receipt", text: "Receipt", requireDelivery: true,
  }), /550 refused/);
});
