// Queue tab: download cards, polled from /api/jobs (fast while something runs), and their buttons
// (cancel, resume, discard partial files, copy logs).
import { api } from "../core/api.js";
import { $, onClick } from "../core/dom.js";
import { esc, fmtBytes, fmtTime } from "../core/format.js";
import { app } from "../core/state.js";
import { copyText, toast } from "../core/toast.js";
import { onLangChange, t } from "../i18n/i18n.js";
import { copyLogsBtn, errorReport } from "./error-report.js";
import { fileRow, onFilesChanged } from "./files.js";
import { refreshHistory } from "./history.js";
import { errorClassHtml, recoveryText, stepsText } from "./recovery-labels.js";

export const FINISHED = ["done", "error", "cancelled", "interrupted"];
const RUNNING = ["starting", "downloading", "processing", "retrying", "updating"];
let pollTimer = null, lastJobsJson = "";

export async function pollJobs(force = false) {
  if (force) lastJobsJson = "";
  clearTimeout(pollTimer);
  let jobs = [];
  try {
    jobs = await api("/api/jobs");
    const json = JSON.stringify(jobs);
    if (json !== lastJobsJson) {
      lastJobsJson = json;
      renderJobs(jobs);
      if (jobs.some(j => j.status === "done")) refreshHistory();
    }
  } catch {}
  const active = jobs.some(j => !FINISHED.includes(j.status));
  pollTimer = setTimeout(pollJobs, active ? 800 : 4000);
}

function renderJobs(jobs) {
  const active = jobs.filter(j => !FINISHED.includes(j.status)).length;
  $("#c-queue").textContent = jobs.length ? ` ${active ? active + "/" : ""}${jobs.length}` : "";
  if (!jobs.length) {
    const hadFocus = $("#queue").contains(document.activeElement);
    app.jobsById = {};
    $("#queue").innerHTML = `<div class="empty">${esc(t("empty_queue"))}</div>`;
    if (hadFocus) $("#tab-queue").focus({ preventScroll: true });
    return;
  }
  app.jobsById = Object.fromEntries(jobs.map(j => [j.id, j]));
  const queue = $("#queue");
  const focused = document.activeElement;
  const focusedJob = focused.closest("[data-job]");
  const controls = "button, a[href], summary, pre";
  const openLogs = new Map([...queue.querySelectorAll("[data-job]")].map(card => [
    card.dataset.job, new Set([...card.querySelectorAll("details[open]")].map(log => log.dataset.log))
  ]));
  queue.innerHTML = jobs.map(jobCard).join("");
  for (const card of queue.querySelectorAll("[data-job]")) {
    for (const log of card.querySelectorAll("details")) {
      log.open = openLogs.get(card.dataset.job)?.has(log.dataset.log) ?? false;
    }
    if (card.dataset.job !== focusedJob?.dataset.job) continue;
    const match = [...card.querySelectorAll(controls)].find(control =>
      control.tagName === focused.tagName && !control.disabled
      && control.getAttribute("href") === focused.getAttribute("href")
      && JSON.stringify(control.dataset) === JSON.stringify(focused.dataset)
      && control.closest("details")?.dataset.log === focused.closest("details")?.dataset.log);
    (match || card.querySelector("button:enabled, a[href], summary") || $("#tab-queue"))
      .focus({ preventScroll: true });
  }
  if (focusedJob && !focused.isConnected && document.activeElement === document.body) {
    $("#tab-queue").focus({ preventScroll: true });
  }
}

// Gray line under the title: item, stage, %, size, speed, time left, attempt, fixes, format
function subLine(j, running, kept) {
  const sub = [], o = j.options;
  if (j.item) sub.push(`#${j.item}`);
  if (j.stage) sub.push(t("stage." + j.stage));
  if (j.status === "downloading" && j.progress != null) sub.push(j.progress.toFixed(1) + " %");
  if (j.total) sub.push(fmtBytes(j.total));
  if (j.speed) sub.push(fmtBytes(j.speed) + "/s");
  if (j.eta != null) sub.push(fmtTime(j.eta) + " " + t("left"));
  if (j.attempt > 1 && running) sub.push(t("attempt_n", j.attempt));
  if (j.steps?.length && j.status !== "done") sub.push(stepsText(j.steps));
  if (kept) sub.push(t("temp_kept", fmtBytes(j.temp_bytes)));
  sub.push(o.mode === "audio"
    ? t("audio_fmt", o.audio_format)
    : t("video_fmt", o.quality === "best" ? t("max") : o.quality + "p", o.container));
  return sub;
}

function logDetails(label, entries, formatEntry) {
  if (!entries?.length) return "";
  return `<details class="log" data-log="${label}"><summary>${esc(t(label))} (${entries.length})</summary>`
    + `<pre>${esc(entries.map(formatEntry).join("\n"))}</pre></details>`;
}

function jobCard(j) {
  const running = RUNNING.includes(j.status);
  const indet = ["starting", "processing", "retrying", "updating"].includes(j.status)
    || (j.status === "downloading" && j.progress == null);
  const cancelling = j.cancelling && running, badge = cancelling ? "cancelling" : j.status;
  const kept = j.temp_bytes > 0 && ["cancelled", "error", "interrupted"].includes(j.status);   // partial files on disk
  const sub = subLine(j, running, kept);
  const errText = j.error_class ? "" : j.error_code ? t("job_error." + j.error_code) : j.error;
  const errHtml = j.error_class
    ? errorClassHtml(j.error_class, j.error_status, j.error)
    : errText ? `<div class="err">${esc(errText)}</div>` : "";
  const warning = j.warning === "playlist_import_failed"
    ? `<div class="err">${esc(t("playlist_import_failed"))}</div>` : "";
  const stopped = j.status === "interrupted" && j.interrupted === "stopped"
    ? `<div class="hint" style="margin-top:4px">${esc(t("stopped_hint"))}</div>` : "";
  const recov = j.recovery && running ? `<div class="recov">${esc(recoveryText(j.recovery))}</div>` : "";
  const fixed = j.status === "done" && j.steps?.length
    ? `<div class="hint fixed" style="margin-top:4px">${esc(t("recovered_with", stepsText(j.steps)))}</div>` : "";
  const atts = logDetails("attempts", j.attempts, attempt =>
    `#${attempt.n} ${stepsText(attempt.steps)} → ${attempt.cls}${attempt.status ? " " + attempt.status : ""}\n`
    + `   ${attempt.error}`);
  const current = j.current && j.current !== j.title && j.options.playlist
    ? `<div class="hint" style="margin-top:4px">${esc(j.current)}</div>` : "";
  const logs = logDetails("log", j.log, entry => `[${entry.level}] ${entry.msg}`);
  return `<div class="job" data-job="${esc(j.id)}">
    <div class="head"><span class="badge ${badge}">${esc(t("status." + badge))}</span>
      <span class="title" title="${esc(j.url)}">${esc(j.title)}</span>
      ${j.status === "error" || j.error_code === "partial_fail" ? copyLogsBtn(`data-copy-log="${j.id}"`) : ""}
      ${kept ? `<button class="btn small" data-resume="${j.id}">${
        esc(t(j.status === "error" ? "retry" : "resume"))}</button>
        <button class="btn small ghost" data-discard="${j.id}">${esc(t("discard"))}</button>` : ""}
      ${running || j.status === "queued"
        ? `<button class="btn small ghost" data-cancel="${j.id}" ${cancelling ? "disabled" : ""}>`
          + `${esc(t(cancelling ? "cancelling_btn" : "cancel"))}</button>` : ""}</div>
    ${current}
    ${running || j.status === "queued"
      ? `<div class="bar ${indet ? "indet" : ""} ${cancelling ? "cancelling" : ""}">`
        + `<i style="width:${j.progress || 0}%"></i></div>` : ""}
    <div class="sub" style="margin-top:6px">${sub.map(esc).join("<span>·</span>")}</div>
    ${stopped}${recov}${errHtml}${warning}${fixed}
    ${j.files?.length ? `<div class="files">${j.files.map(f => fileRow(f)).join("")}</div>` : ""}
    ${atts}${logs}
  </div>`;
}

// ── card buttons ──
async function cancel(id) {
  const job = app.jobsById[id];   // show it at once: yt-dlp may take a moment to stop
  if (job) {
    job.cancelling = true;
    renderJobs(Object.values(app.jobsById));
  }
  await api(`/api/jobs/${id}/cancel`, {}).catch(() => {});
  pollJobs(true);
}

async function resume(el) {
  el.disabled = true;
  await api(`/api/jobs/${el.dataset.resume}/resume`, {}).catch(err => toast(err.message, true));
  pollJobs(true);
}

async function discard(el) {
  el.disabled = true;
  try {
    const r = await api(`/api/jobs/${el.dataset.discard}/discard`, {});
    toast(t("temp_deleted", fmtBytes(r.freed) || "0 KB"));
  }
  catch (err) { toast(err.message, true); }
  pollJobs(true);
}

export function initQueue() {
  onLangChange(() => pollJobs(true));
  onFilesChanged(() => pollJobs(true));
  onClick("[data-cancel]", el => cancel(el.dataset.cancel));
  onClick("[data-resume]", resume);
  onClick("[data-discard]", discard);
  onClick("[data-copy-log]", el => {
    const j = app.jobsById[el.dataset.copyLog];
    if (j) copyText(errorReport(j));
  });
  $("#btn-clear").onclick = async () => {
    await api("/api/jobs/clear", {});
    pollJobs();
  };

  // The browser shows its own generic text; leave_confirm is only used where a custom message is allowed.
  addEventListener("beforeunload", e => {
    if (app.leaving || !Object.values(app.jobsById).some(j => !FINISHED.includes(j.status))) return;
    e.preventDefault();
    e.returnValue = t("leave_confirm");
    return t("leave_confirm");
  });
}
