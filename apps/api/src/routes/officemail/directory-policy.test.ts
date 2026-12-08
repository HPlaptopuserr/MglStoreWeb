import { strict as assert } from "node:assert";
import { test } from "node:test";
import { directoryPhone, validDirectoryCredential } from "./directory-policy";
test("directory fails closed without its separate service credential", () => {
  const key = "A".repeat(43);
  assert.equal(validDirectoryCredential("Bearer " + key, key), true);
  for (const header of [
    undefined,
    "Bearer wrong",
    "Basic " + key,
    "Bearer " + key + " ",
  ])
    assert.equal(validDirectoryCredential(header, key), false);
  assert.equal(validDirectoryCredential("Bearer " + key, undefined), false);
  assert.equal(validDirectoryCredential("Bearer short", "short"), false);
});
test("directory accepts one exact Mongolian phone and rejects bulk or partial input", () => {
  for (const phone of ["99112233", "+976 9911-2233", "97699112233"])
    assert.equal(directoryPhone(phone), "99112233");
  for (const phone of [
    "9911",
    ["99112233", "88112233"],
    {},
    "99112233,88112233",
  ])
    assert.equal(directoryPhone(phone), null);
});
