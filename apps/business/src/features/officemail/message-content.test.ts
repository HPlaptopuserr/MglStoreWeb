import React from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageContent } from "./message-content";

test("email words render as inline links at their original position", () => {
  const output = renderToStaticMarkup(
    React.createElement(MessageContent, {
      body: "Fallback",
      bodyParts: [
        { text: "Sign in to Claude\n" },
        {
          text: "Sign in",
          url: "https://example.com/login?token=fixture&next=%2F",
        },
        { text: "\nDone" },
      ],
    }),
  );
  assert.ok(output.startsWith("Sign in to Claude"));
  assert.match(
    output,
    /href="https:\/\/example.com\/login\?token=fixture&amp;next=%2F"/,
  );
  assert.match(
    output,
    /target="_blank" rel="noopener noreferrer" title="example.com">Sign in<\/a>/,
  );
  assert.equal((output.match(/<a /g) ?? []).length, 1);
  assert.ok(!output.includes("Захидлын холбоосууд"));
});
test("inline email links escape text and reject executable destinations, including in quoted content", () => {
  const output = renderToStaticMarkup(
    React.createElement(MessageContent, {
      body: "",
      bodyParts: [
        { text: "<script>bad()</script>", url: "javascript:alert(1)" },
        { text: "\nOn Tue wrote:\n" },
        { text: "Support", url: "https://example.com/help" },
      ],
    }),
  );
  assert.ok(!output.includes("<script>"));
  assert.ok(!output.includes("javascript:"));
  assert.match(output, /<details/);
  assert.match(output, />Support<\/a>/);
});
