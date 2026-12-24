// Verify the time calculations used by the video controls.
import test from "node:test";
import assert from "node:assert/strict";
import { positionAt, seekBy } from "../../static/js/features/player-controls.js";

test("pointer positions are clamped and require a finite duration", () => {
  assert.equal(positionAt(75, 25, 100, 120), 60);
  assert.equal(positionAt(-5, 25, 100, 120), 0);
  assert.equal(positionAt(130, 25, 100, 120), 120);
  assert.equal(positionAt(75, 25, 0, 120), undefined);
  assert.equal(positionAt(75, 25, 100, Infinity), undefined);
});

test("arrow seeks stay within the file", () => {
  assert.equal(seekBy(2, 20, -5), 0);
  assert.equal(seekBy(18, 20, 5), 20);
  assert.equal(seekBy(10, 20, -5), 5);
  assert.equal(seekBy(10, NaN, 5), undefined);
});
