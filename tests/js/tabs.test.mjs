// Keyboard navigation across the tab list.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tabForKey } from "../../static/js/features/tabs.js";

test("tab navigation wraps and supports both ends", () => {
  assert.equal(tabForKey("queue", "ArrowLeft"), "settings");
  assert.equal(tabForKey("settings", "ArrowRight"), "queue");
  assert.equal(tabForKey("queue", "ArrowRight"), "history");
  assert.equal(tabForKey("history", "ArrowLeft"), "queue");
  assert.equal(tabForKey("history", "ArrowRight"), "library");
  assert.equal(tabForKey("library", "ArrowRight"), "playlists");
  assert.equal(tabForKey("playlists", "ArrowRight"), "settings");
  assert.equal(tabForKey("history", "Home"), "queue");
  assert.equal(tabForKey("history", "End"), "settings");
  assert.equal(tabForKey("history", "Tab"), undefined);
});
