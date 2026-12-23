// Search, ordering and stored Library choices.
import assert from "node:assert/strict";
import { test } from "node:test";
import { orderLibrary } from "../../static/js/features/library-filter.js";
import { libraryPrefs } from "../../static/js/features/prefs.js";

const items = [
  { name: "Œuvre 10", kind: "video", duration: null, modified: 3 },
  { name: "Œuvre 2", kind: "video", duration: 12, modified: 2 },
  { name: "Écho", kind: "audio", duration: 4, modified: 1 },
  { name: "Echo", kind: "audio", duration: 4, modified: 0 },
];

test("search folds case, accents and ligatures and combines with filter and natural title order", () => {
  assert.deepEqual(orderLibrary(items, { search: " OEUVRé ", sort: "title", filter: "video" }, "fr"),
    [items[1], items[0]]);
  assert.deepEqual(orderLibrary(items, { search: "echo", filter: "video" }, "en"), []);
});

test("date and duration sorts preserve equal-key order and place unknown durations last", () => {
  for (const [sort, indexes] of Object.entries({
    newest: [0, 1, 2, 3], oldest: [3, 2, 1, 0],
    shortest: [2, 3, 1, 0], longest: [1, 2, 3, 0],
  })) {
    assert.deepEqual(orderLibrary(items, { sort }, "en"), indexes.map(index => items[index]));
  }
});

test("stored Library choices reject invalid values and ignore search", () => {
  assert.deepEqual(libraryPrefs({ library_sort: "longest", library_filter: "audio", search: "echo" }),
    { sort: "longest", filter: "audio" });
  assert.deepEqual(libraryPrefs({ library_sort: "other", library_filter: ["audio"] }),
    { sort: "newest", filter: "all" });
  assert.deepEqual(libraryPrefs(null), { sort: "newest", filter: "all" });
});
