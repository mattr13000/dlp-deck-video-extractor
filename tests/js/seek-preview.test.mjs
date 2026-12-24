// Verify that an active preview seek keeps only the newest pending position.
import test from "node:test";
import assert from "node:assert/strict";
import { LatestSeek } from "../../static/js/features/seek-preview.js";

test("a completed seek displays only the currently requested position", () => {
  const request = new LatestSeek();
  request.target = 4;
  assert.equal(request.begin(), 4);
  request.target = 5;
  request.target = 6;
  assert.equal(request.begin(), undefined);
  assert.equal(request.finish(), false);
  assert.equal(request.begin(), 6);
  assert.equal(request.finish(), true);
});
