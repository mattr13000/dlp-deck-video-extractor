// Exercise viewport anchoring with measured rectangles and a minimal DOM.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as inline from "../../static/js/features/inline-player.js";

function fixture() {
  const rect = top => ({
    top, isConnected: true, hidden: false,
    getBoundingClientRect() { return { top: this.top, bottom: this.top + 100 }; },
  });
  const player = rect(-800);
  const card = rect(219);
  const controls = rect(40);
  const scrolls = [];
  globalThis.window = { innerHeight: 720, scrollBy: ({ top }) => scrolls.push(top) };
  globalThis.document = {
    querySelector: () => player,
    querySelectorAll: selector => selector === ".library-play" ? [] : [card],
  };
  return { player, card, controls, scrolls };
}

test("closing measures the visible card before collapsing the media", () => {
  const { card, scrolls } = fixture();
  inline.removeInlineMedia(() => { card.top -= 620; });
  assert.deepEqual(scrolls, [-620]);
});

test("transition to a hidden audio card preserves the visible row across height changes", () => {
  const { card, scrolls } = fixture();
  inline.transitionInline("hidden.mp3", () => { card.top -= 534; });
  assert.deepEqual(scrolls, [-534]);
});

test("reordering at the controls anchors the controls instead of a moving card", () => {
  const { card, controls, scrolls } = fixture();
  inline.preserveLibraryControls(() => { card.top += 5417; }, controls);
  assert.deepEqual(scrolls, []);
});

test("visible queue cards receive the player, with placement deferred in fullscreen", () => {
  const { player } = fixture();
  const moves = [];
  const card = { after: node => moves.push(node) };
  const button = {
    dataset: { play: "next.mp4" },
    closest: selector => selector === ".library-card" ? card : null,
  };
  document.querySelectorAll = selector => selector === ".library-play" ? [button] : [];
  document.querySelector = selector => selector === ".library-player" ? button : player;
  player.contains = () => false;
  document.fullscreenElement = {};
  let starts = 0;
  inline.transitionInline("next.mp4", () => starts++);
  assert.deepEqual(moves, []);
  document.fullscreenElement = null;
  inline.transitionInline("next.mp4", () => starts++);
  assert.deepEqual(moves, [player]);
  assert.equal(starts, 2);
});
