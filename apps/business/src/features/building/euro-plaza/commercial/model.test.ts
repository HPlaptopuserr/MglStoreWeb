import assert from "node:assert/strict";
import test from "node:test";
import {
  initialViewport,
  mallFloors,
  mallFloorIds,
  selectionOutline,
  validateSelection,
  zoomViewport,
  type MallFloor,
} from "./model";
import { suppliedInventory } from "../masterplan/supplied-inventory";

const grid: MallFloor = {
  name: "Test",
  title: "Test",
  subtitle: "",
  concept: true,
  categories: [{ code: "A", name: "Category", color: "#ffffff", area: 6 }],
  cells: Array.from({ length: 6 }, (_, index) => ({
    id: `cell-${index}`,
    x: index % 3,
    y: Math.floor(index / 3),
    category: "A",
    zone: "same",
    aisleFront: index < 3,
  })),
};
test("source import preserves the three floor totals and unique module coordinates", () => {
  assert.deepEqual(
    mallFloorIds.map((id) => mallFloors[id].cells.length),
    [391, 438, 422],
  );
  for (const floor of Object.values(mallFloors)) {
    assert.equal(
      new Set(floor.cells.map((cell) => cell.id)).size,
      floor.cells.length,
    );
    assert.equal(
      new Set(floor.cells.map((cell) => `${cell.x},${cell.y}`)).size,
      floor.cells.length,
    );
    assert.equal(
      floor.categories.reduce((sum, category) => sum + category.area, 0),
      floor.cells.length,
    );
    for (const cell of floor.cells)
      assert.ok(
        floor.categories.some((category) => category.code === cell.category),
      );
  }
  assert.equal(mallFloors.B1.concept, true);
});
test("16 above-ground floors and basement B1 are available without duplicating floor 1", () => {
  const block = suppliedInventory.blocks.B04;
  assert.equal(block.reportedFloorCount, 16);
  assert.deepEqual(
    block.floors.map((floor) => floor.number),
    [...Array.from({ length: 16 }, (_, index) => 16 - index), -1],
  );
  assert.deepEqual(block.commercialFloors, [-1, 1, 2, 3]);
});
test("adjacent modules with aisle access form a valid selection", () => {
  assert.equal(validateSelection(grid, ["cell-0", "cell-1"]).ok, true);
  assert.equal(validateSelection(grid, ["cell-3"]).ok, false);
  assert.equal(validateSelection(grid, ["cell-0", "cell-2"]).ok, false);
  assert.equal(validateSelection(grid, ["cell-0", "missing"]).ok, false);
  assert.equal(validateSelection(grid, ["cell-0", "cell-0"]).ok, false);
});
test("a merged selection cannot leave remaining modules without aisle access", () => {
  const result = validateSelection(grid, ["cell-0", "cell-1", "cell-2"]);
  assert.equal(result.ok, false);
  assert.match(result.message, /гарц/);
});
test("different zones and mixed counter selections are rejected regardless of order", () => {
  const mixed = {
    ...grid,
    cells: grid.cells.map((cell, index) => ({
      ...cell,
      category: index === 1 ? "Z" : "A",
    })),
  };
  assert.equal(validateSelection(mixed, ["cell-0", "cell-1"]).ok, false);
  assert.equal(validateSelection(mixed, ["cell-1", "cell-0"]).ok, false);
  const zones = {
    ...grid,
    cells: grid.cells.map((cell, index) => ({
      ...cell,
      zone: index === 1 ? "other" : "same",
    })),
  };
  assert.equal(validateSelection(zones, ["cell-0", "cell-1"]).ok, false);
});
test("merged outline omits the shared border between adjacent square metres", () => {
  const path = selectionOutline(grid.cells.slice(0, 2));
  assert.equal((path.match(/M/g) ?? []).length, 6);
});
test("zoom preserves the pointed location and stays within supported bounds", () => {
  const point = { x: 12, y: 8 };
  const next = zoomViewport(initialViewport, 0.5, point);
  assert.equal(
    (point.x - initialViewport.x) / initialViewport.width,
    (point.x - next.x) / next.width,
  );
  assert.equal(zoomViewport(initialViewport, 0.00001).width, 3);
  assert.equal(zoomViewport(initialViewport, 100).width, 80);
});
