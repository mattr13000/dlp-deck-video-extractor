// Verify repeat traversal and passage boundaries without a media element.
import assert from "node:assert/strict";
import test from "node:test";
import * as model from "../../static/js/features/play-queue.js";

test("repeat wraps shuffled traversal both ways and bounds failures", () => {
  const queue = new model.PlayQueue(["a", "b", "c"].map(path => ({ path })), "b", () => 0);
  queue.setShuffle(true);
  assert.equal(queue.move(-1, true), true);
  assert.equal(queue.index, queue.order.at(-1));
  assert.equal(queue.move(1, true), true);
  assert.equal(queue.current.path, "b");
  queue.fail();
  assert.equal(queue.move(1, true), true);
  queue.fail();
  assert.equal(queue.move(1, true), true);
  queue.fail();
  assert.equal(queue.move(1, true), false);
});

test("passage validates boundaries and loops on seek or natural end", () => {
  const start = model.setPassagePoint({}, "a", 2);
  assert.equal(model.setPassagePoint(start, "b", 2), null);
  assert.equal(model.setPassagePoint(start, "b", 1), null);
  assert.equal(model.setPassagePoint({}, "b", 3), null);
  const passage = model.setPassagePoint(start, "b", 5);
  assert.equal(model.passageTarget(passage, 1, false), undefined);
  assert.equal(model.passageTarget(passage, 5, false), 2);
  assert.equal(model.passageTarget(passage, 7, false), 2);
  assert.equal(model.passageTarget(passage, 4, true), 2);
  assert.equal(model.passageTarget(passage, 5, true), 2);
  assert.deepEqual(model.setPassagePoint(passage, "a", 5), { a: 5 });
});
