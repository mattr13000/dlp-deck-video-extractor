// Verify that copied reports redact local paths and keep diagnostic context.
import assert from "node:assert/strict";
import test from "node:test";
import { app } from "../../static/js/core/state.js";
import { errorReport } from "../../static/js/features/error-report.js";

const url = "https://example.test/clip";

test("redacts quoted and unquoted local paths in errors, attempts and logs", () => {
  const error = String.raw`ERROR: [Errno 13] Permission denied: 'C:\\Users\\Élodie Vale\\clip.mp4'`;
  const attempts = [
    { n: 1, cls: "io", error: String.raw`Cannot move \\nas\Media Pool\clip.mp4 -> D:/Video Cache/clip.mp4.` },
  ];
  const log = [
    { level: "ERROR", msg: 'ffmpeg: "/Users/Jo Vale/Ébauche/clip.mp4": Invalid data' },
    { level: "WARNING", msg: "Failed at /home/jo/Ébauche/clip.mp4." },
    { level: "ERROR", msg: "Could not open file:///C:/Users/Jo%20Vale/clip.mp4." },
    { level: "INFO", msg: "Writing to /home/jo/Video Cache/clip draft.mp4" },
  ];
  const report = errorReport({ url, error, attempts, log });
  assert.match(report, /Permission denied: '\[local path\]'$/m);
  assert.match(report, /Cannot move \[local path\] -> \[local path\]\./);
  assert.match(report, /ffmpeg: "\[local path\]": Invalid data$/m);
  assert.match(report, /Failed at \[local path\]\./);
  assert.match(report, /Could not open \[local path\]\./);
  assert.match(report, /Writing to \[local path\]$/);
  assert.match(error, /Élodie Vale/);
});

test("redacts the configured output folder wherever it appears", t => {
  const previous = app.status;
  t.after(() => { app.status = previous; });
  app.status = { output_dir: String.raw`D:\Élodie Vale\Saved Clips` };
  const message = String.raw`Folder D:\Élodie Vale\Saved Clips is full; D:/Élodie Vale/Saved Clips is full`;
  const attempts = [{ n: 1, cls: "io", error: message }];
  const log = [{ level: "ERROR", msg: message }];
  const report = errorReport({ url, error: message, attempts, log });
  assert.equal(report.split("Folder [local path] is full; [local path] is full").length - 1, 3);
});

test("preserves source and diagnostic web URLs, HTTP statuses and versions", () => {
  const previous = app.status;
  try {
    app.status = { ytdlp: "2026.01.14", python: "3.12.8" };
    const error = "HTTP 403 at https://example.test/home/jo?q=C:/kept, then /tmp/private.";
    const report = errorReport({ url, error, error_status: 403, error_class: "http" });
    assert.ok(report.includes(`URL: ${url}`));
    assert.ok(report.includes("yt-dlp 2026.01.14 · Python 3.12.8"));
    assert.ok(report.includes("Error class: http (HTTP 403)"));
    assert.ok(report.includes("HTTP 403 at https://example.test/home/jo?q=C:/kept, then [local path]."));
  } finally {
    app.status = previous;
  }
});

test("redacts extended-length Windows paths", () => {
  const paths = [
    String.raw`\\?\C:\Users\Jo\clip.mp4`,
    String.raw`\\\\?\\C:\\Users\\Jo\\clip.mp4`,
    String.raw`\\?\UNC\nas\Jo\clip.mp4`,
    String.raw`\\.\D:\Jo\clip.mp4`,
  ];
  for (const path of paths) {
    const report = errorReport({ url, error: `Cannot open ${path}: denied` });
    assert.match(report, /^Error: Cannot open \[local path\]: denied$/m, path);
  }
});
