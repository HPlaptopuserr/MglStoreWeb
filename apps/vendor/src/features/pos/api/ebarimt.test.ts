import assert from "node:assert/strict";
import test from "node:test";
import type { PosReceipt } from "@mgl/types";
import { parsePastedEbarimtTin } from "./ebarimt-tin";
import {
  EbarimtTinLookupUnavailableError,
  getCashierPosApi,
  issueLocalEbarimtReceipt,
  lookupEbarimtTin,
  parseInvalidReceiptSnapshot,
} from "./ebarimt";

function localLookupBrowser(t: { after: (fn: () => void) => void }) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
}

const bridgeLookup = "http://127.0.0.1:7420/ebarimt/tin?regNo=1234567";
const tinLookup = "https://api.ebarimt.mn/api/info/check/getTinInfo?regNo=1234567";
const vendorLookup = "/api/ebarimt/tin?regNo=1234567";
const nameLookup = "https://api.ebarimt.mn/api/info/check/getInfo?tin=12345678901";

test("a successful cashier bridge lookup is sufficient", async (t) => {
  localLookupBrowser(t);
  const request = t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    assert.equal(String(input), bridgeLookup);
    return Response.json({ regNo: "1234567", tin: "12345678901", name: "Тест ХХК" });
  });
  assert.deepEqual(await lookupEbarimtTin("1234567"), {
    regNo: "1234567", tin: "12345678901", name: "Тест ХХК",
  });
  assert.equal(request.mock.callCount(), 1);
});

test("a missing bridge uses the two official HTTPS requests without vendor credentials", async (t) => {
  localLookupBrowser(t);
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, options?: RequestInit) => {
    urls.push(String(input));
    if (String(input) === bridgeLookup) throw new TypeError("Connection refused");
    assert.equal(options?.credentials, "omit");
    assert.equal(options?.cache, "no-store");
    assert.ok(options?.signal instanceof AbortSignal);
    assert.ok(!new Headers(options?.headers).has("Authorization"));
    if (String(input) === tinLookup) return Response.json({ status: 200, data: 12345678901 });
    return Response.json({ status: 200, data: { found: true, name: "  Тест ХХК  " } });
  });
  assert.deepEqual(await lookupEbarimtTin("1234567"), {
    regNo: "1234567", tin: "12345678901", name: "Тест ХХК",
  });
  assert.deepEqual(urls, [bridgeLookup, tinLookup, nameLookup]);
});

test("a blocked browser response uses the same eBarimt lookup on the Vendor site", async (t) => {
  localLookupBrowser(t);
  const urls: string[] = [];
  const company = { regNo: "1234567", tin: "12345678901", name: "Тест ХХК" };
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    urls.push(String(input));
    if (String(input) === vendorLookup) return Response.json(company);
    throw new TypeError("Failed to fetch");
  });
  assert.deepEqual(await lookupEbarimtTin("1234567"), company);
  assert.deepEqual(urls, [bridgeLookup, tinLookup, vendorLookup]);
});

test("a disconnected or outdated bridge and a blocked browser lookup allow manual entry", async (t) => {
  localLookupBrowser(t);
  for (const bridgeResponse of [Response.json({}, { status: 503 }), new Response("Not found", { status: 404 })]) {
    const urls: string[] = [];
    const request = t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      urls.push(String(input));
      if (String(input) === bridgeLookup) return bridgeResponse;
      throw new TypeError("Failed to fetch");
    });
    await assert.rejects(lookupEbarimtTin("1234567"), EbarimtTinLookupUnavailableError);
    assert.deepEqual(urls, [bridgeLookup, tinLookup, vendorLookup]);
    request.mock.restore();
  }
});

test("a definitive negative lookup never authorizes a manual or alternate buyer", async (t) => {
  localLookupBrowser(t);
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ message: "Байгууллагын мэдээлэл олдсонгүй" }, { status: 404 }),
  );
  await assert.rejects(lookupEbarimtTin("1234567"), (error: unknown) =>
    error instanceof Error && !(error instanceof EbarimtTinLookupUnavailableError) &&
      error.message === "Байгууллагын мэдээлэл олдсонгүй",
  );
  assert.equal(request.mock.callCount(), 1);
  request.mock.mockImplementation(async () => Response.json({ status: 500, data: null, msg: "Хэрэглэгчийн мэдээлэл олдсонгүй." }));
  request.mock.mockImplementationOnce(async () => Response.json({}, { status: 503 }));
  await assert.rejects(lookupEbarimtTin("1234567"), /олдсонгүй/);
  assert.equal(request.mock.callCount(), 3);
});

test("eBarimt can reject the organization after returning a TIN", async (t) => {
  localLookupBrowser(t);
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    urls.push(String(input));
    if (String(input) === bridgeLookup) return Response.json({}, { status: 503 });
    if (String(input) === tinLookup) return Response.json({ status: 200, data: 12345678901 });
    return Response.json({ status: 200, data: { found: false } });
  });
  await assert.rejects(lookupEbarimtTin("1234567"), /Татвар төлөгчийн мэдээлэл олдсонгүй/);
  assert.deepEqual(urls, [bridgeLookup, tinLookup, nameLookup]);
});

test("a wrong registration number or a malformed TIN cannot be used as a buyer", async (t) => {
  localLookupBrowser(t);
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ status: 200, data: "12345678901" }));
  await assert.rejects(lookupEbarimtTin("123456"), /7 оронтой/);
  assert.equal(request.mock.callCount(), 0);
  request.mock.mockImplementationOnce(async () => Response.json({ regNo: "1234568", tin: "12345678901" }));
  await assert.rejects(lookupEbarimtTin("1234567"), /зөрүүтэй/);
  request.mock.mockImplementationOnce(async () => Response.json({}, { status: 503 }));
  request.mock.mockImplementationOnce(async () => Response.json({ status: 200, data: "bad12345678901" }), 2);
  await assert.rejects(lookupEbarimtTin("1234567"), EbarimtTinLookupUnavailableError);
  assert.equal(request.mock.callCount(), 4);
});

test("manual pasting extracts the TIN alone, never the HTTP status or a truncated number", () => {
  assert.equal(parsePastedEbarimtTin('{"msg":"Амжилттай","status":200,"data":12345678901}'), "12345678901");
  assert.equal(parsePastedEbarimtTin(" 01234567890123 "), "01234567890123");
  assert.equal(parsePastedEbarimtTin('{"status":500,"data":12345678901}'), null);
  assert.equal(parsePastedEbarimtTin("123456789012345"), null);
});

const receipt: PosReceipt = {
  id: "sale-vat",
  receiptNo: "POS-20261111-209609",
  branchName: "Store",
  cashierName: "Cashier",
  paymentMethod: "CARD",
  createdAt: "2026-11-11T10:33:29Z",
  subTotal: 10865,
  grandTotal: 10865,
  taxTotal: 987.72,
  discountTotal: 0,
  lines: [5910, 4955].map((lineTotal, index) => ({
    productId: `product-${index}`,
    name: `Item ${index}`,
    qty: 1,
    unitPrice: lineTotal,
    lineTotal,
    taxAmount: Math.round((lineTotal / 11) * 100) / 100,
    taxType: "VAT_ABLE",
    measureUnit: "pcs",
  })),
};

test("the actual PosAPI request independently calculates item and receipt VAT without changing sale or payments", async () => {
  const previous = globalThis.fetch;
  const original = structuredClone(receipt);
  let posted = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/rest/info"))
      return Response.json({
        posNo: "10052245",
        merchants: [{ tin: "75200179693", vatPayer: true }],
      });
    assert.equal(init?.method, "POST");
    const payload = JSON.parse(String(init?.body)) as {
      totalAmount: number;
      totalVAT: number;
      billIdSuffix: string;
      receipts: Array<{
        totalVAT: number;
        items: Array<{ totalVAT: number; totalAmount: number }>;
      }>;
      payments: Array<{ paidAmount: number; code: string }>;
    };
    payload.receipts[0].items.forEach((item) => {
      assert.equal(
        item.totalVAT,
        Math.round((item.totalAmount * 100) / 11) / 100,
      );
    });
    posted++;
    assert.equal(payload.totalAmount, 10865);
    assert.equal(payload.totalVAT, 987.73);
    assert.equal(payload.receipts[0].totalVAT, 987.73);
    assert.equal(
      payload.receipts[0].items.reduce(
        (sum, item) => sum + Math.round(item.totalVAT * 100),
        0,
      ),
      98772,
    );
    assert.deepEqual(
      payload.receipts[0].items.map((item) => item.totalAmount),
      [5910, 4955],
    );
    assert.deepEqual(payload.payments, [
      { code: "PAYMENT_CARD", status: "PAID", paidAmount: 10865 },
    ]);
    assert.equal(payload.billIdSuffix, "POS20261111209609");
    return Response.json({
      status: "SUCCESS",
      id: "fiscal-1",
      receipts: [{ id: "sub-1" }],
    });
  };
  try {
    const result = await issueLocalEbarimtReceipt(receipt, []);
    assert.equal(result.billId, "fiscal-1");
    assert.equal(posted, 1);
    assert.deepEqual(receipt, original);
  } finally {
    globalThis.fetch = previous;
  }
});

test("an uncertain receipt POST never falls back to a second transport", async () => {
  const previous = globalThis.fetch;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  let posted = 0;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {},
  });
  globalThis.fetch = async (input) => {
    if (String(input).includes("/rest/info"))
      return Response.json({
        posNo: "1",
        merchants: [{ tin: "75200179693", vatPayer: true }],
      });
    posted++;
    throw new TypeError("Response lost after PosAPI accepted request");
  };
  try {
    await assert.rejects(
      issueLocalEbarimtReceipt(receipt, []),
      /Response lost/,
    );
    assert.equal(posted, 1);
  } finally {
    globalThis.fetch = previous;
    if (previousWindow)
      Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (previousStorage)
      Object.defineProperty(globalThis, "localStorage", previousStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("cashier checks use only read-only loopback endpoints and never retry through the server", async (t) => {
  localLookupBrowser(t);
  const previous = process.env.NEXT_PUBLIC_EBARIMT_POS_API_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_EBARIMT_POS_API_URL;
    else process.env.NEXT_PUBLIC_EBARIMT_POS_API_URL = previous;
  });
  process.env.NEXT_PUBLIC_EBARIMT_POS_API_URL = "https://example.org";
  assert.equal(getCashierPosApi().webUrl, "http://localhost:7080/web");
  process.env.NEXT_PUBLIC_EBARIMT_POS_API_URL = "http://127.0.0.1:7081/";
  const api = getCashierPosApi();
  const request = t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    if (String(input) === "http://127.0.0.1:7081/rest/info") return Response.json({ posNo: "123" });
    if (String(input) === "http://127.0.0.1:7081/rest/receipt/invalid/list") throw new TypeError("blocked");
    assert.fail(`Unexpected endpoint ${String(input)}`);
  });
  const { signal } = new AbortController();
  assert.deepEqual(await api.readInfo(signal), { posNo: "123" });
  await assert.rejects(api.readInvalidReceipts(signal), /blocked/);
  assert.equal(request.mock.callCount(), 2);
});

test("cashier checks distinguish an unsupported reply from an empty invalid receipt list", async (t) => {
  const api = getCashierPosApi();
  const { signal } = new AbortController();
  t.mock.method(globalThis, "fetch", async () => new Response("<html>Unavailable</html>"));
  assert.equal(await api.readInfo(signal), null);
  assert.equal((await api.readInvalidReceipts(signal)).recognized, false);
  t.mock.method(globalThis, "fetch", async () => Response.json({ Content: "[]" }));
  const snapshot = await api.readInvalidReceipts(signal);
  assert.equal(snapshot.recognized, true);
  assert.deepEqual(snapshot.receipts, []);
});

test("invalid-list parsing handles both object and JSON Content wrappers without treating unknown responses as empty", () => {
  for (const raw of [
    [{ id: "original" }],
    { Content: [{ id: "original" }] },
    { Content: JSON.stringify([{ id: "original" }]) },
    { data: { items: [{ id: "original" }] } },
  ]) {
    const result = parseInvalidReceiptSnapshot(raw);
    assert.equal(result.recognized, true);
    assert.deepEqual(
      result.receipts.map((entry) => entry.id),
      ["original"],
    );
  }
  assert.equal(parseInvalidReceiptSnapshot([]).recognized, true);
  assert.equal(parseInvalidReceiptSnapshot({ data: [] }).recognized, true);
  assert.equal(
    parseInvalidReceiptSnapshot({ message: "unsupported" }).recognized,
    false,
  );
  assert.equal(
    parseInvalidReceiptSnapshot([{ message: "not a receipt" }]).recognized,
    false,
  );
});

test("local receipt mutation awaits the asynchronous server claim after read-only preparation", async () => {
  const previous = globalThis.fetch;
  let posted = 0;
  let entered: () => void = () => {};
  const enteredClaim = new Promise<void>(resolve => { entered = resolve; });
  let granted: () => void = () => {};
  const grantedClaim = new Promise<void>(resolve => { granted = resolve; });
  globalThis.fetch = async input => {
    if (String(input).endsWith("/rest/info")) return Response.json({ posNo: "10052245", merchants: [{ tin: "75200179693", vatPayer: true }] });
    posted += 1;
    return Response.json({ status: "SUCCESS", id: "fiscal-claimed" });
  };
  try {
    const operation = issueLocalEbarimtReceipt(receipt, [], undefined, { type: "B2C" }, async () => {
      entered();
      await grantedClaim;
    });
    await enteredClaim;
    assert.equal(posted, 0, "no fiscal mutation may precede exclusive claim acknowledgement");
    granted();
    await operation;
    assert.equal(posted, 1);
    await assert.rejects(issueLocalEbarimtReceipt(receipt, [], undefined, { type: "B2C" }, async () => {
      throw new Error("Server claim is owned by another terminal");
    }), /another terminal/);
    assert.equal(posted, 1);
  } finally { globalThis.fetch = previous; }
});
