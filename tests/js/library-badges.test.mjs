// Test the quality labels shown on Library thumbnails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { qualityLabel } from "../../static/js/features/library-badges.js";

import { card, find, page } from "./library-page.mjs";
import { initLibrary, refreshLibrary } from "../../static/js/features/library.js";

find("#library-sort").value = "newest";
find("#library-filter").value = "all";
find("#library-search").value = "";
find("#tab-library").hidden = false;
initLibrary();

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

test("cards update quality when only the dimensions change", async () => {
  const video = { path: "video.mp4", name: "video.mp4", kind: "video", duration: 12, modified: 3, version: "video" };
  page.files = [video];
  await refreshLibrary();
  const original = card(video.path);
  assert.equal(original.querySelector(".library-quality").hidden, true);

  const music = { path: "music.mp3", name: "music.mp3", kind: "audio", duration: 15, modified: 2, version: "music" };
  const unknown = { path: "unknown.mp4", name: "unknown.mp4", kind: "video", duration: null, modified: 1, version: "unknown" };
  const dimensions = { width: 1920, height: 1080 };
  page.files = [{ ...video, ...dimensions }, { ...music, ...dimensions }, unknown];
  await refreshLibrary();

  assert.equal(card(video.path), original);
  assert.equal(original.querySelector(".library-quality").textContent, "1080p");
  assert.equal(original.querySelector(".library-quality").hidden, false);
  assert.equal(original.querySelector(".library-duration").textContent, "0:12");
  assert.equal(original.querySelector(".library-duration").hidden, false);
  const accessible = original.querySelector(".library-play .library-badge-text");
  assert.equal(accessible.textContent, "0:12, 1080p");
  assert.equal(accessible.closest('[aria-hidden="true"]'), null);
  const musicQuality = card(music.path).querySelector(".library-quality");
  assert.equal(musicQuality.hidden, true);
  assert.equal(musicQuality.textContent, "");
  for (const badge of card(unknown.path).querySelectorAll(".library-badges span")) {
    assert.equal(badge.hidden, true);
    assert.equal(badge.textContent, "");
  }
});
