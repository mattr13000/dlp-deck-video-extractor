// Playlist playback skips unavailable entries and starts at the requested item.
import { test } from "node:test";
import assert from "node:assert/strict";
import { playlistPlayback } from "../../static/js/features/playlists.js";
import { PlayQueue } from "../../static/js/features/play-queue.js";

test("play all and play from an entry reuse the ordered queue", () => {
  const items = ["missing.mp4", "a.mp4", "b.mp3", "c.mp4"].map((path, i) => ({
    path, available: i !== 0,
  }));
  const all = playlistPlayback(items);
  assert.equal(all.path, "a.mp4");
  const started = playlistPlayback(items, "b.mp3");
  const queue = new PlayQueue(started.items, started.path);
  assert.equal(queue.current.path, "b.mp3");
  assert.equal(queue.move(1), true);
  assert.equal(queue.current.path, "c.mp4");
  assert.equal(playlistPlayback(items, "missing.mp4"), null);
  assert.equal(playlistPlayback([]), null);
});
