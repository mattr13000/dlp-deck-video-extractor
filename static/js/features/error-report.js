// "Copy logs": plain-text error report (English, to paste in an issue or a chat). No local paths.
import { esc } from "../core/format.js";
import { app } from "../core/state.js";
import { t } from "../i18n/i18n.js";

export const copyLogsBtn = attr => `<button class="btn small ghost" ${attr}>${esc(t("copy_logs"))}</button>`;

// Windows extended-length paths put \\?\ or \\.\ before the drive.
const longPrefix = String.raw`\\{2,}[?.]\\+(?:[a-z]:[\\/])?`;
const localRoot = String.raw`(?:${longPrefix}|file:\/\/(?:\/?[a-z]:)?|[a-z]:[\\/]|\\{2,}|\/{1,2})(?=[^\s"'<>])`;
const webUrl = String.raw`https?:\/\/[^\s"'<>]+`;
// Unquoted paths can contain spaces. Stop at common diagnostic separators or the next path.
const pathTail = String.raw`(?:(?![ \t]+(?:[-=]>|${localRoot}|${webUrl}))[^\r\n"'<>:;|,])*`;

function createPathRedactor(outputFolder) {
  const folder = outputFolder?.replace(/[\\/]+$/, "").split(/[\\/]+/)
    .map(part => part.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&")).join(String.raw`[\\/]+`);
  const configured = folder ? String.raw`${folder}(?:[\\/]+${pathTail}|(?=$|[\s"'<>:;|,.]))|` : "";
  const quoted = String.raw`(["'])${localRoot}(?:\\.|(?!\2)[^\r\n])*?\2`;
  const bare = String.raw`(?<![\p{L}\p{N}\\/])(?:${configured}${localRoot}${pathTail})`;
  const locations = new RegExp(String.raw`(${webUrl})|${quoted}|${bare}`, "giu");
  return value => String(value).replace(locations, (match, web, quote) => {
    if (web) return web;
    if (quote) return quote + "[local path]" + quote;
    const punctuation = match.match(/[.!?)\] \t]+$/)?.[0] || "";
    return "[local path]" + punctuation;
  });
}

export function errorReport({ url, options, error, error_class, error_status, error_code, attempts, log }) {
  const o = options || {};
  const status = app.status;
  const redact = createPathRedactor(status.output_dir);
  const mode = o.mode === "audio" ? `audio ${o.audio_format}` : `video ${o.quality} ${o.container}`;
  const tools = `ffmpeg ${status.ffmpeg ? "yes" : "no"} · impersonation ${status.impersonate ? "yes" : "no"}`;
  const lines = [
    "dlp-deck error report",
    `Date: ${new Date().toISOString()}`,
    `URL: ${url}`,
    o.mode ? `Options: ${mode}${o.playlist ? " playlist" : ""}` : null,
    `yt-dlp ${status.ytdlp || "?"} · Python ${status.python || "?"} · ${status.os || "?"} · ${tools}`,
    "",
    `Error class: ${error_class || error_code || "-"}${error_status ? ` (HTTP ${error_status})` : ""}`,
    `Error: ${redact(error || "-")}`,
  ];
  if (attempts?.length) lines.push("", "Attempts:", ...attempts.map(a =>
    `#${a.n} [${a.steps?.length ? a.steps.join(" + ") : "plain"}] -> ${a.cls}${a.status ? " " + a.status : ""}` +
    `\n   ${redact(a.error)}`));
  if (log?.length) lines.push("", "Log:", ...log.map(l =>
    `[${l.level}]${l.attempt ? ` #${l.attempt}` : ""} ${redact(l.msg)}`));
  return lines.filter(l => l !== null).join("\n").replace(/\n{3,}/g, "\n\n");
}
