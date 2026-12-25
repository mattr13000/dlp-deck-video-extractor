// Verify that an active preview seek keeps only the newest pending position.
import test from "node:test";
import assert from "node:assert/strict";
import { createSeekPreview, LatestSeek } from "../../static/js/features/seek-preview.js";

test("a completed seek displays before the latest pending position starts", () => {
  const request = new LatestSeek();
  request.target = 4;
  assert.equal(request.begin(), 4);
  request.target = 5;
  request.target = 6;
  assert.equal(request.begin(), undefined);
  assert.equal(request.finish(), 4);
  assert.equal(request.begin(), 6);
  assert.equal(request.finish(), 6);
});

test("leaving or releasing the preview disconnects its reader", ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const reader = {
    removeAttribute(name) { delete this[name]; },
    load() { this.reset = true; },
  };
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => reader };
  try {
    const label = { hidden: true };
    const picture = { hidden: true };
    const preview = createSeekPreview(label, picture, () => {});
    preview.show("/file?first", 8);
    preview.leave();
    assert.equal(label.hidden, true);
    mock.timers.tick(300);
    assert.equal(reader.src, undefined);
    assert.equal(reader.reset, true);

    preview.show("/file?second", 9);
    preview.leave();
    reader.onerror();
    assert.equal(label.hidden, true);
    assert.equal(reader.src, undefined);

    preview.show("/file?third", 11);
    preview.release();
    assert.equal(reader.src, undefined);
    assert.equal(picture.hidden, true);
  } finally {
    globalThis.document = savedDocument;
  }
});
