// Verify queue snapshots, bounded traversal and persisted defaults.
import assert from "node:assert/strict";
import test from "node:test";
import { PlayQueue } from "../../static/js/features/play-queue.js";

test("traverses a snapshot without wrapping and skips failed entries", () => {
  const items = [{ path: "a" }, { path: "b" }, { path: "c" }];
  const queue = new PlayQueue(items, "b");
  items.reverse();
  items[1].path = "changed";
  assert.equal(queue.current.path, "b");
  queue.fail();
  assert.equal(queue.move(-1), true);
  assert.equal(queue.current.path, "a");
  assert.equal(queue.move(1), true);
  assert.equal(queue.current.path, "c");
  assert.equal(queue.move(1), false);
  assert.equal(queue.current.path, "c");
  queue.fail();
  queue.fail();
  assert.equal(queue.failed.size, 2);
  assert.equal(queue.move(-1), true);
  queue.fail();
  assert.equal(queue.move(1), false);
  assert.equal(queue.move(-1), false);
});

test("shuffle keeps the selection and traverses the others once", () => {
  const queue = new PlayQueue(["a", "b", "c", "d"].map(path => ({ path })), "c", () => 0);
  queue.setShuffle(true);
  assert.equal(queue.current.path, "c");
  assert.equal(queue.move(-1), false);
  const traversed = [queue.current.path];
  while (queue.move(1)) traversed.push(queue.current.path);
  assert.deepEqual(traversed, ["c", "b", "d", "a"]);
  queue.setShuffle(false);
  assert.equal(queue.current.path, "a");
  assert.equal(queue.move(1), true);
  assert.equal(queue.current.path, "b");
});
