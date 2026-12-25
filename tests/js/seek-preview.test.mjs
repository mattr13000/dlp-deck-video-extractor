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

function previewWithFrames(t, { frameCallback = true } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const drawn = [];
  const times = [];
  const reader = {
    readyState: 0, seeking: false, videoWidth: 160, videoHeight: 90, position: 0,
    get currentTime() { return this.position; },
    set currentTime(time) { this.position = time; this.seeking = true; },
    removeAttribute(name) { delete this[name]; },
    load() {},
    data() { this.readyState = 2; this.onloadeddata(); },
    arrive() { this.seeking = false; this.onseeked(); },
    present() { const waiting = this.waiting; this.waiting = undefined; waiting?.(); },
  };
  if (frameCallback) reader.requestVideoFrameCallback = callback => { reader.waiting = callback; };
  const picture = {
    hidden: true, width: 160,
    getContext: () => ({ drawImage: video => drawn.push(video.position) }),
  };
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => reader };
  t.after(() => { globalThis.document = savedDocument; });
  const preview = createSeekPreview({ hidden: true }, picture, time => times.push(time));
  const show = time => preview.show("/file", time);
  const open = time => {
    show(time);
    reader.readyState = 1;
    reader.onloadedmetadata();
  };
  return { reader, picture, drawn, times, preview, show, open, tick: time => t.mock.timers.tick(time) };
}

test("a new reader shows no picture before its first frame is painted", t => {
  const { reader, picture, drawn, open, tick } = previewWithFrames(t);
  open(8);
  reader.arrive();
  reader.data();
  tick(5000);
  assert.deepEqual(drawn, []);
  assert.equal(picture.hidden, true);
  reader.present();
  assert.deepEqual(drawn, [8]);
  assert.equal(picture.hidden, false);
});

test("the start of the file also waits for its first frame", t => {
  const { reader, picture, drawn, open } = previewWithFrames(t);
  open(0);
  reader.data();
  assert.equal(picture.hidden, true);
  reader.present();
  assert.deepEqual(drawn, [0]);
});

test("a finished seek waits for its own frame before the next one starts", t => {
  const { reader, drawn, times, open, show } = previewWithFrames(t);
  open(8);
  reader.present();
  assert.deepEqual(drawn, []);
  reader.arrive();
  assert.deepEqual(drawn, [8]);
  show(20);
  show(30);
  reader.arrive();
  assert.deepEqual(drawn, [8]);
  assert.equal(reader.position, 20);
  reader.present();
  assert.deepEqual(drawn, [8, 20]);
  assert.deepEqual(times, [8, 20, 30]);
  assert.equal(reader.position, 30);
});

test("a seek that lands on the same frame does not block the next positions", t => {
  const { reader, drawn, open, show, tick } = previewWithFrames(t);
  open(8);
  reader.arrive();
  reader.present();
  show(8.01);
  reader.arrive();
  tick(250);
  assert.deepEqual(drawn, [8, 8.01]);
  show(12);
  assert.equal(reader.position, 12);
});

test("a browser without frame callbacks still shows the picture", t => {
  const { reader, drawn, open, tick } = previewWithFrames(t, { frameCallback: false });
  open(8);
  reader.arrive();
  reader.data();
  tick(250);
  assert.deepEqual(drawn, [8]);
});

test("releasing the preview forgets a picture that was still expected", t => {
  const { reader, picture, drawn, open, preview, tick } = previewWithFrames(t);
  open(8);
  reader.arrive();
  preview.release();
  reader.present();
  tick(5000);
  assert.deepEqual(drawn, []);
  assert.equal(picture.hidden, true);
});
