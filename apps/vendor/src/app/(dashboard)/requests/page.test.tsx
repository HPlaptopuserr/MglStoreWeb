import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { USB_BRIDGE_FIRST_INSTALL_URL, USB_BRIDGE_UPDATE_URL } from "@/features/pos/utils/bridge-downloads";
import RequestsHubPage from "./page";

test("cashier downloads and request links are available before any store settings or history load", () => {
  const html = renderToStaticMarkup(<RequestsHubPage />);
  for (const href of [
    "/shipments",
    "/returns",
    "/card-terminal",
    USB_BRIDGE_FIRST_INSTALL_URL,
    USB_BRIDGE_UPDATE_URL,
    "https://download.anydesk.com/AnyDesk.exe",
    "https://download.anydesk.com/anydesk.dmg",
    "https://share.itc.gov.mn/share/developer/PosService_3.0.12-Prod.zip",
  ]) {
    assert.ok(html.includes(`href="${href}"`), href);
  }
});

test("request tools expose setup guides and keep the tax checks behind a button", () => {
  const html = renderToStaticMarkup(<RequestsHubPage />);
  assert.match(html, /Бүх заавар/);
  assert.match(html, /Татвар шалгах/);
  assert.match(html, /PosAPI шалгах/);
  assert.match(html, /PosAPI_Setup/);
  assert.match(html, /apply-fix\.cmd/);
  assert.match(html, /AnyDesk хаягаа/);
  assert.doesNotMatch(html, /<dialog|\/rest\/info|\/rest\/receipt\/invalid\/list/);
});
