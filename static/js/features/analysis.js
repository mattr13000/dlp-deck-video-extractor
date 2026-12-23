// Link analysis: when the box holds a single link (pasted or typed), ask the server what is behind it
// and show a preview (title, thumbnail, duration…) or why it failed. Retry forces it again.
import { api } from "../core/api.js";
import { $, onClick } from "../core/dom.js";
import { esc, fmtTime } from "../core/format.js";
import { app } from "../core/state.js";
import { announce, copyText, toast } from "../core/toast.js";
import { onLangChange, t } from "../i18n/i18n.js";
import { copyLogsBtn, errorReport } from "./error-report.js";
import { updateNameField } from "./filename.js";
import { errorClassHtml, stepsText } from "./recovery-labels.js";

let probedUrl = null, probeTimer = null, pasted = false, probeError = null;

export function urlsFromInput() {
  return $("#urls").value.split(/\s+/).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
}

function showProbe(info) {
  $("#preview").classList.add("show");
  $("#pv-img").src = info.thumbnail || "";
  $("#pv-img").hidden = !info.thumbnail;
  $("#pv-title").textContent = info.title;
  const bits = [info.site, info.uploader];
  if (info.is_playlist) bits.push(t("playlist_items", info.count));
  if (info.duration) bits.push(fmtTime(info.duration));
  if (info.heights?.length) bits.push(t("max_res", info.heights[0]));
  $("#pv-sub").textContent = bits.filter(Boolean).join(" · ");
  if (info.recovery?.length) $("#pv-sub").insertAdjacentHTML("beforeend",
    `<div class="fixed">${esc(t("recovered_with", stepsText(info.recovery)))}</div>`);
}

function showProbeError(e) {
  const d = e.data || {}, box = $("#probe-err");
  if (!d.error_class) {
    box.hidden = true;
    return toast(e.message, true);
  }
  const tried = (d.attempts || []).map(a => stepsText(a.steps));
  probeError = { url: $("#urls").value.trim(), error: d.error, error_class: d.error_class,
                 error_status: d.status, attempts: d.attempts };
  box.innerHTML = `<div class="head"><div>${errorClassHtml(d.error_class, d.status, d.error)}</div>
    <button class="btn small" data-reprobe>${esc(t("retry"))}</button>${copyLogsBtn("data-copy-probe")}</div>`
    + (tried.length > 1 ? `<div class="hint">${esc(t("tried", tried.join(" → ")))}</div>` : "");
  box.hidden = false;
  announce(t("analysis_failed") + ": " + box.querySelector(".head > div").textContent.trim());
}

// Empties the preview (after a download starts, or when the link changes)
export function clearPreview() {
  $("#preview").classList.remove("show");
  app.lastProbe = null;
}

function autoProbe(delay) {
  clearTimeout(probeTimer);
  probeTimer = setTimeout(() => {
    const urls = urlsFromInput();
    if (urls.length === 1 && (urls[0] !== probedUrl || (!app.lastProbe && $("#probe-err").hidden))) probe();
  }, delay);
}

export async function probe() {
  const [url] = urlsFromInput();
  if (!url) return toast(t("paste_first"), true);
  probedUrl = url;
  const st = $("#probe-status");
  st.textContent = "· " + t("analyzing");
  $("#probe-err").hidden = true;
  announce(t("analyzing"));
  const slow = setTimeout(() => { st.textContent = "· " + t("analyzing_long"); }, 6000);
  try {
    const info = await api("/api/info", { url });
    if (urlsFromInput()[0] !== url) return;   // the link changed meanwhile: this result is stale
    app.lastProbe = { url, info };
    showProbe(info);
    announce(t("analysis_complete") + ": " + info.title);
    if (info.is_playlist) $("#playlist").checked = true;
    $("#filename").value = info.suggested_name || "";
    updateNameField();
  } catch (e) {
    if (urlsFromInput()[0] === url) {
      $("#preview").classList.remove("show");
      showProbeError(e);
    }
  } finally {
    clearTimeout(slow);
    if (probedUrl === url) st.textContent = "";
  }
}

export function initAnalysis() {
  onLangChange(() => { if (app.lastProbe) showProbe(app.lastProbe.info); });
  $("#urls").addEventListener("paste", () => { pasted = true; });
  $("#urls").addEventListener("input", () => {
    autoProbe(pasted ? 30 : 600);
    pasted = false;
    const [u] = urlsFromInput();
    if (app.lastProbe && u !== app.lastProbe.url) clearPreview();
    if (!u) $("#probe-err").hidden = true;
    updateNameField();
  });
  onClick("[data-reprobe]", probe);
  onClick("[data-copy-probe]", () => { if (probeError) copyText(errorReport(probeError)); });
}
