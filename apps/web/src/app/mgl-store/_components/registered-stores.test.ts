import assert from "node:assert/strict";
import { test } from "node:test";
import {
  groupStoreLocations,
  hasMongoliaCoordinates,
  type RegisteredStoreBranch,
} from "./registered-stores";

function branch(
  id: string,
  lat: number | null,
  lng: number | null,
): RegisteredStoreBranch {
  return {
    id,
    name: id,
    address: "Хаяг",
    lat,
    lng,
    organization: { id, name: id, slug: id },
  };
}

test("country overview excludes missing and out-of-country coordinates", () => {
  assert.equal(hasMongoliaCoordinates(branch("ub", 47.918, 106.917)), true);
  assert.equal(
    hasMongoliaCoordinates(branch("wrong-lat", 85.867509, 106.829178)),
    false,
  );
  assert.equal(hasMongoliaCoordinates(branch("missing", null, null)), false);
  assert.equal(
    hasMongoliaCoordinates(branch("non-finite", NaN, 106.917)),
    false,
  );
});

test("nearby stores share a count marker while distant stores retain separate markers", () => {
  const groups = groupStoreLocations([
    branch("ub1", 47.918, 106.917),
    branch("ub2", 47.929, 106.945),
    branch("khovd", 48.005, 91.641),
    branch("wrong", 85.867509, 106.829178),
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(
    groups[0].branches.map((store) => store.id),
    ["ub1", "ub2"],
  );
  assert.deepEqual(
    groups[1].branches.map((store) => store.id),
    ["khovd"],
  );
});
