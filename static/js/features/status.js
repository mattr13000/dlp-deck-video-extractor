// Server status (/api/status + /api/setup): version chips in the header, "missing tool" banners.
// Other features re-render through onStatus() when a new status arrives.
import { api } from "../core/api.js";
import { $ } from "../core/dom.js";
import { esc } from "../core/format.js";
import { app } from "../core/state.js";
import { onLangChange, t } from "../i18n/i18n.js";

const listeners = [];
export function onStatus(fn) { listeners.push(fn); }

export function setStatus(status) {
  app.status = status;
  listeners.forEach(fn => fn());
}

export async function refreshStatus() {
  let status;
  try { [status, app.setup] = await Promise.all([api("/api/status"), api("/api/setup")]); } catch { return; }
  if (document.activeElement !== $("#outdir")) $("#outdir").value = status.output_dir || "";
  setStatus(status);
}

function renderChips() {
  const s = app.status;
  if (!s.ytdlp) return;
  const js = Object.keys(s.js_runtimes || {});
  $("#chips").innerHTML = [
    `<span class="chip">yt-dlp ${esc(s.ytdlp)}</span>`,
    `<span class="chip ${s.ffmpeg ? "ok" : "bad"}">ffmpeg ${s.ffmpeg ? "✓" : "✗"}</span>`,
    `<span class="chip ${js.length ? "ok" : "bad"}">JS ${js.length ? esc(js.join(", ")) : "✗"}</span>`,
  ].join("");
}

function renderBanners() {
  const s = app.status;
  if (!s.ytdlp) return;
  const b = [];
  if (!s.ffmpeg) b.push([t("ffmpeg_missing"), "ffmpeg"]);
  if (!Object.keys(s.js_runtimes || {}).length) {
    b.push([t("js_missing"), "deno"]);
  } else if (!s.ejs) {
    b.push([t("ejs_missing"), null]);
  }
  $("#banners").innerHTML = b.map(([text, tool]) => `<div class="banner"><span>⚠ ${esc(text)}</span>
    ${tool ? `<button class="btn small" data-install="${tool}">${esc(t("install"))}</button>` : ""}</div>`).join("");
}

export function initStatus() {
  onStatus(renderChips);
  onStatus(renderBanners);
  onLangChange(renderBanners);
}
