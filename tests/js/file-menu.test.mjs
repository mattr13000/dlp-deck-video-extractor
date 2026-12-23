// Keyboard navigation in the file menu.
import assert from "node:assert/strict";
import { test } from "node:test";
import { itemForKey } from "../../static/js/features/file-menu.js";

test("menu navigation wraps and supports both ends", () => {
  assert.equal(itemForKey(4, 5, "ArrowDown"), 0);
  assert.equal(itemForKey(0, 5, "ArrowUp"), 4);
  assert.equal(itemForKey(2, 5, "Home"), 0);
  assert.equal(itemForKey(2, 5, "End"), 4);
  assert.equal(itemForKey(2, 5, "a"), undefined);
});
