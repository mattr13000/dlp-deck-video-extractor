// Installer dialog for ffmpeg / Deno: pick a method, show the exact command, run it, follow its log.
// The page only sends a tool id and an option index: the commands come from installers.json.
import { openDialog } from "../core/dialog.js";
import { api } from "../core/api.js";
import { $, onClick } from "../core/dom.js";
import { esc } from "../core/format.js";
import { app } from "../core/state.js";
import { copyText, toast } from "../core/toast.js";
import { I18N, lang, loc, onLangChange, t } from "../i18n/i18n.js";
import { refreshStatus } from "./status.js";

const OS_LABEL = { windows: "Windows", darwin: "macOS", linux: "Linux" };
let inTool = null, inOption = null, inPoll = null;
let inChoose = true;   // show the method picker, not a past result

async function refreshSetup() { try { app.setup = await api("/api/setup"); } catch {} }
const currentTool = () => app.setup?.tools.find(x => x.id === inTool);

async function openInstall(opener) {
  const id = opener.dataset.install;
  const scope = opener.closest("#deps, #banners");
  inTool = id;
  inOption = null;
  inChoose = true;
  await refreshSetup();
  const tool = currentTool();
  if (!tool) return;
  const first = tool.options.find(o => o.available);
  inOption = first ? first.index : null;
  renderInstall();
  openDialog($("#installer"), opener, () => [...scope.querySelectorAll("[data-install]")]
    .find(button => button.dataset.install === id), opener.closest("section") || $("#select-queue"));
  pollInstall();
}

function renderInstall() {
  const tool = currentTool();
  if (!tool) return;
  const job = tool.job;
  let html;
  if (job?.status === "running") {
    inChoose = false;
    html = runningView(tool, job);
  } else if (tool.installed && !inChoose) {
    html = successView(tool, job);
  } else if (job?.status === "error" && !inChoose) {
    html = errorView(tool, job);
  } else {
    html = chooseView(tool);
  }
  $("#in-body").innerHTML = html;
  const lb = $("#in-log");
  if (lb) lb.scrollTop = lb.scrollHeight;
}

// ── the four views of the dialog ──
const logBox = job => job?.log?.length ? `<pre class="logbox" id="in-log">${esc(job.log.join("\n"))}</pre>` : "";
const manualLink = tool => tool.manual
  ? `<a class="btn small ghost" href="${esc(tool.manual)}" target="_blank" rel="noopener">`
    + `${esc(t("manual_link"))} ↗</a>`
  : "";

function runningView(tool, job) {
  return `<strong>${esc(t("installing", tool.name))}</strong>
    <pre class="cmd">${esc(job.command)}</pre>
    <div class="bar indet"><i></i></div>${logBox(job)}
    <span class="hint">${esc(t("bg_note"))}</span>
    <div class="row"><div class="spacer"></div><button class="btn" data-in="close">${esc(t("close"))}</button></div>`;
}

function successView(tool, job) {
  return `<div class="success">${esc(t("install_ok", tool.name))}</div>
    <span class="hint" style="font-family:var(--mono)">${esc(tool.installed)}</span>${logBox(job)}
    <div class="row"><div class="spacer"></div><button class="btn primary" data-in="close">${
      esc(t("close"))}</button></div>`;
}

function errorView(tool, job) {
  const opts = tool.options, chosen = opts.find(o => o.index === inOption);
  const se = I18N[lang].setup_error, code = job.error_code;
  const why = !code ? job.error
    : code === "exit_code" ? se.exit_code(job.code)
    : code === "cmd_not_found" ? se.cmd_not_found(job.cmd0)
    : se[code];
  const copyCmd = (chosen || opts[0])?.copy;
  return `<strong>${esc(t("install_failed"))}</strong>
    <div class="err">${esc(why || "")}</div>${logBox(job)}
    ${copyCmd ? `<span class="hint">${esc(t("install_fallback"))}</span><pre class="cmd">${esc(copyCmd)}</pre>` : ""}
    <div class="row">${manualLink(tool)}<div class="spacer"></div>
      ${copyCmd ? `<button class="btn" data-copy="${esc(copyCmd)}">${esc(t("copy"))}</button>` : ""}
      ${opts.filter(o => o.available).length > 1
        ? `<button class="btn" data-in="choose">${esc(t("other_method"))}</button>` : ""}
      <button class="btn" data-in="close">${esc(t("close"))}</button>
      ${chosen ? `<button class="btn primary" data-in="run">${esc(t("retry"))}</button>` : ""}</div>`;
}

function chooseView(tool) {
  const opts = tool.options, chosen = opts.find(o => o.index === inOption), avail = opts.filter(o => o.available);
  let html = `<strong>${esc(t("install_title", tool.name))}</strong>
    <span class="hint">${esc(loc(tool.why))}</span>
    <span class="hint">${esc(t("detected_os", OS_LABEL[app.setup.os] || app.setup.os))}</span>`;
  if (avail.length) {
    if (avail.length > 1) {
      const options = avail.map(option => {
        const checked = option.index === inOption ? "checked" : "";
        return `<label class="check"><input type="radio" name="in-opt" value="${option.index}" ${checked}> `
          + `${esc(option.manager)}</label>`;
      }).join("");
      html += `<span class="hint">${esc(t("choose_method"))}</span><div class="opt-list">${options}</div>`;
    }
    html += `<span class="hint">${esc(t("will_run"))}</span><pre class="cmd">${esc(chosen.command)}</pre>
      ${chosen.note ? `<span class="hint">ℹ ${esc(loc(chosen.note))}</span>` : ""}
      <div class="row">${manualLink(tool)}<div class="spacer"></div>
        <button class="btn" data-copy="${esc(chosen.copy)}">${esc(t("copy"))}</button>
        <button class="btn" data-in="close">${esc(t("cancel"))}</button>
        <button class="btn primary" data-in="run">${esc(t("run_install"))}</button></div>`;
  } else {   // no package manager here: commands to copy, closest to available first
    html += `<span class="hint">${esc(t("no_manager"))}</span>
      ${[...opts].sort((a, b) => a.missing.length - b.missing.length).map(o =>
        `<div><span class="hint">${esc(o.manager)} · ${esc(t("missing_bins", o.missing.join(", ")))}</span>
        <div class="row" style="margin:4px 0 0"><pre class="cmd" style="flex:1">${esc(o.copy)}</pre>
        <button class="btn small" data-copy="${esc(o.copy)}">${esc(t("copy"))}</button></div></div>`).join("")}
      <div class="row">${manualLink(tool)}<div class="spacer"></div><button class="btn" data-in="close">${
        esc(t("close"))}</button></div>`;
  }
  return html;
}

// ── polling while the dialog is open ──
async function pollInstall() {
  clearTimeout(inPoll);
  if (!$("#installer").open) return;
  const wasRunning = currentTool()?.job?.status === "running";
  await refreshSetup();
  const job = currentTool()?.job;
  renderInstall();
  if (wasRunning && job?.status !== "running") refreshStatus();   // just finished: tools changed
  inPoll = setTimeout(pollInstall, job?.status === "running" ? 1000 : 4000);
}

async function startInstallation() {
  inChoose = false;
  try {
    await api("/api/setup/install", { tool: inTool, option: inOption });
    await refreshSetup();
    renderInstall();
    pollInstall();
  } catch (e) { toast(e.message, true); }
}

export function initInstaller() {
  onLangChange(() => { if ($("#installer").open) renderInstall(); });
  onClick("[data-install]", openInstall);   // banners and Settings › Dependencies
  onClick("[data-copy]", el => copyText(el.dataset.copy));
  $("#installer").addEventListener("close", () => clearTimeout(inPoll));
  $("#in-body").addEventListener("change", e => {
    if (e.target.name === "in-opt") {
      inOption = +e.target.value;
      renderInstall();
    }
  });
  $("#in-body").addEventListener("click", e => {
    const a = e.target.closest("[data-in]")?.dataset.in;
    if (a === "close") $("#installer").close();
    if (a === "run") startInstallation();
    if (a === "choose") {
      inChoose = true;
      renderInstall();
    }
  });
}
