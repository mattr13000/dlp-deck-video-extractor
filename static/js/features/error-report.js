// "Copy logs": plain-text error report (English, to paste in an issue or a chat). No local paths.
import { esc } from "../core/format.js";
import { app } from "../core/state.js";
import { t } from "../i18n/i18n.js";

export const copyLogsBtn = attr => `<button class="btn small ghost" ${attr}>${esc(t("copy_logs"))}</button>`;

export function errorReport({ url, options, error, error_class, error_status, error_code, attempts, log }) {
  const o = options || {}, status = app.status;
  const lines = [
    "dlp-deck error report",
    `Date: ${new Date().toISOString()}`,
    `URL: ${url}`,
    o.mode ? `Options: ${o.mode === "audio" ? `audio ${o.audio_format}` : `video ${o.quality} ${o.container}`}${o.playlist ? " playlist" : ""}` : null,
    `yt-dlp ${status.ytdlp || "?"} · Python ${status.python || "?"} · ${status.os || "?"} · ffmpeg ${status.ffmpeg ? "yes" : "no"} · impersonation ${status.impersonate ? "yes" : "no"}`,
    "",
    `Error class: ${error_class || error_code || "-"}${error_status ? ` (HTTP ${error_status})` : ""}`,
    `Error: ${error || "-"}`,
  ];
  if (attempts?.length) lines.push("", "Attempts:", ...attempts.map(a =>
    `#${a.n} [${a.steps?.length ? a.steps.join(" + ") : "plain"}] -> ${a.cls}${a.status ? " " + a.status : ""}\n   ${a.error}`));
  if (log?.length) lines.push("", "Log:", ...log.map(l => `[${l.level}]${l.attempt ? ` #${l.attempt}` : ""} ${l.msg}`));
  return lines.filter(l => l !== null).join("\n").replace(/\n{3,}/g, "\n\n");
}
