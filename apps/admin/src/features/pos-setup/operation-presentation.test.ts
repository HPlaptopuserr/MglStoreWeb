import assert from "node:assert/strict";
import test from "node:test";
import { operationHealthLabel, operationIssueText } from "./operation-presentation";

test("HTTP reachability, manual cards and unknown runtime state have distinct labels", () => {
  assert.equal(operationHealthLabel("HEALTHY", "HTTP_OBSERVATION"), "Сервертэй холбогдсон");
  assert.equal(operationHealthLabel("MANUAL", "CONFIGURATION"), "Гараар бүртгэнэ");
  assert.equal(operationHealthLabel("UNKNOWN"), "Ажиллагаа шалгагдаагүй");
});
test("paid but unfinished sales show the reason and an action that avoids charging twice", () => {
  const issue = operationIssueText("CARD_APPROVED_SALE_MISSING", "");
  assert.match(issue.title, /Төлбөр орсон/);
  assert.match(issue.action, /Дахин карт уншуулахгүй/);
  assert.doesNotMatch(issue.title, /CARD_/);
});
test("unrecognized issues preserve the server explanation rather than showing a raw code", () => {
  const issue = operationIssueText("NEW_PROVIDER_ERROR", "Төхөөрөмж холбогдоогүй байна");
  assert.equal(issue.title, "Төхөөрөмж холбогдоогүй байна");
  assert.doesNotMatch(issue.title + issue.action, /NEW_PROVIDER_ERROR/);
});
