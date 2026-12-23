// Verify the player settings use the existing preference storage.
import assert from "node:assert/strict";
import test from "node:test";
import { loadPrefs, playbackPrefs, savePrefs } from "../../static/js/features/prefs.js";

test("player preferences validate defaults and round-trip booleans", () => {
  const fields = new Map();
  let stored;
  globalThis.document = {
    querySelector(id) {
      if (!fields.has(id)) fields.set(id, {});
      return fields.get(id);
    },
    querySelectorAll: () => [],
  };
  globalThis.localStorage = {
    getItem: () => stored,
    setItem(key, value) {
      assert.equal(key, "dlp-deck.prefs");
      stored = value;
    },
  };
  stored = '{"player_auto":"false","player_shuffle":1,"player_repeat":"invalid"}';
  loadPrefs();
  assert.deepEqual(playbackPrefs, { automatic: true, shuffle: false, repeat: "off" });
  playbackPrefs.automatic = false;
  playbackPrefs.shuffle = true;
  playbackPrefs.repeat = "all";
  savePrefs();
  assert.equal(JSON.parse(stored).player_repeat, "all");
  assert.equal(JSON.parse(stored).player_auto, false);
  assert.equal(JSON.parse(stored).player_shuffle, true);
  playbackPrefs.automatic = true;
  playbackPrefs.shuffle = false;
  loadPrefs();
  assert.deepEqual(playbackPrefs, { automatic: false, shuffle: true, repeat: "all" });
});
