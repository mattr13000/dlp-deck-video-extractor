// Verify when a thumbnail excerpt starts, what it plays and that nothing stays loaded afterwards.
import test from "node:test";
import assert from "node:assert/strict";
import { chooseExcerpt, createHoverPreview } from "../../static/js/features/hover-preview.js";

class FakeVideo extends EventTarget {
  currentTime = 0;
  ready = false;
  plays = 0;
  classList = { add: () => { this.ready = true; }, remove: () => { this.ready = false; } };
  play() { this.plays += 1; return Promise.resolve(); }
  load() { this.loadedSrc = this.src; }
  remove() { this.cover = null; }
  removeAttribute(name) { delete this[name]; }
  requestVideoFrameCallback(callback) { this.paint = callback; }
  emit(name) { this.dispatchEvent(new Event(name)); }
  open(duration) { this.duration = duration; this.emit("loadedmetadata"); }
}

function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const video = new FakeVideo();
  const blocked = new Set();
  const created = [];
  const preview = createHoverPreview({
    createVideo: () => { created.push(video); return video; },
    canPlay: cover => !blocked.has(cover),
  });
  const card = path => {
    const cover = { path };
    cover.querySelector = () => ({ dataset: { path }, after: element => { element.cover = cover; } });
    return cover;
  };
  return { video, blocked, created, preview, card, tick: time => t.mock.timers.tick(time) };
}

test("the excerpt starts at 20% of the file and lasts six seconds", () => {
  assert.deepEqual(chooseExcerpt(100), { start: 20, end: 26 });
  assert.deepEqual(chooseExcerpt(7200), { start: 1440, end: 1446 });
});

test("a short file plays its last six seconds, or all of it", () => {
  assert.deepEqual(chooseExcerpt(7), { start: 1, end: 7 });
  assert.deepEqual(chooseExcerpt(3), { start: 0, end: 3 });
  assert.deepEqual(chooseExcerpt(Infinity), { start: 0, end: 6 });
  assert.deepEqual(chooseExcerpt(NaN), { start: 0, end: 6 });
});

test("only a mouse that rests on a thumbnail starts an excerpt", t => {
  const { video, preview, card, created, tick } = setup(t);
  for (let n = 0; n < 60; n += 1) {
    preview.hover(card(`clip ${n}.mp4`));
    tick(80);
  }
  assert.equal(created.length, 0);
  tick(419);
  assert.equal(video.src, undefined);
  tick(1);
  assert.equal(video.src, "/file?path=clip%2059.mp4");
});

test("moving inside the same thumbnail does not start the wait again", t => {
  const { video, preview, card, tick } = setup(t);
  const cover = card("a.mp4");
  preview.hover(cover);
  tick(400);
  preview.hover(cover);
  tick(100);
  assert.equal(video.cover, cover);
});

test("the thumbnail stays visible until a frame is painted", t => {
  const { video, preview, card, tick } = setup(t);
  preview.hover(card("a.mp4"));
  tick(500);
  video.open(100);
  assert.equal(video.currentTime, 20);
  video.emit("seeked");
  video.emit("playing");
  assert.equal(video.ready, false);
  video.paint();
  assert.equal(video.ready, true);
});

test("the excerpt repeats from its start", t => {
  const { video, preview, card, tick } = setup(t);
  preview.hover(card("a.mp4"));
  tick(500);
  video.open(100);
  video.currentTime = 25.9;
  video.emit("timeupdate");
  assert.equal(video.currentTime, 25.9);
  video.currentTime = 26.1;
  video.emit("timeupdate");
  assert.equal(video.currentTime, 20);
  video.currentTime = 100;
  video.emit("ended");
  assert.equal(video.currentTime, 20);
  assert.equal(video.plays, 3);
});

test("leaving releases the file and ignores what still comes from it", t => {
  const { video, preview, card, tick } = setup(t);
  preview.hover(card("a.mp4"));
  tick(500);
  video.open(100);
  const { paint } = video;
  preview.hover(null);
  assert.equal(video.cover, null);
  assert.equal(video.src, undefined);
  assert.equal(video.loadedSrc, undefined);
  const next = card("b.mp4");
  preview.hover(next);
  tick(500);
  paint();
  assert.equal(video.ready, false);
  assert.equal(video.cover, next);
});

test("a click stops the excerpt, and it does not start again under the same mouse", t => {
  const { video, preview, card, tick } = setup(t);
  const cover = card("a.mp4");
  preview.hover(cover);
  tick(500);
  preview.stop();
  assert.equal(video.src, undefined);
  preview.hover(cover);
  tick(5000);
  assert.equal(video.src, undefined);
});

test("a card that starts playing loses its excerpt", t => {
  const { video, blocked, preview, card, tick } = setup(t);
  const cover = card("a.mp4");
  preview.hover(cover);
  tick(500);
  video.open(100);
  blocked.add(cover);
  video.emit("timeupdate");
  assert.equal(video.src, undefined);
  preview.hover(null);
  preview.hover(cover);
  tick(500);
  assert.equal(video.src, undefined);
});

test("music has no excerpt, and an unreadable file gives its thumbnail back", t => {
  const { video, preview, card, tick } = setup(t);
  preview.hover(card("song.mp3"));
  tick(500);
  assert.equal(video.src, undefined);
  preview.hover(card("broken.mp4"));
  tick(500);
  video.emit("error");
  assert.equal(video.cover, null);
  assert.equal(video.src, undefined);
});
