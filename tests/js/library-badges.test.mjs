// Test the quality labels shown on Library thumbnails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { qualityLabel } from "../../static/js/features/library-badges.js";

test("quality accounts for cropped, vertical and 4:3 video", () => {
  for (const [width, height, label] of [
    [3840, 2160, "4K"], [3840, 1600, "4K"], [1920, 1080, "1080p"],
    [1920, 804, "1080p"], [1080, 1920, "1080p"], [1440, 1080, "1080p"],
    [854, 480, "480p"], [1920, 1072, "1080p"], [1904, 800, "1080p"],
  ]) {
    assert.equal(qualityLabel(width, height), label, width + "x" + height);
  }
});

test("unknown dimensions have no quality label", () => {
  for (const [width, height] of [[undefined, 1080], [1920, null], [Infinity, 1080], [1920, 0]]) {
    assert.equal(qualityLabel(width, height), "");
  }
});
