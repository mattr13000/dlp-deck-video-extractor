// History tab: finished downloads, with their files (or "deleted" when gone from disk).
import { api } from "../core/api.js";
import { $, onClick } from "../core/dom.js";
import { esc } from "../core/format.js";
import { lang, onLangChange, t } from "../i18n/i18n.js";
import { probe } from "./analysis.js";
import { fileRow, onFilesChanged } from "./files.js";

let lastHistJson = "";

export async function refreshHistory(force = false) {
  if (force) lastHistJson = "";
  try {
    const hist = await api("/api/history");
    const json = JSON.stringify(hist);
    if (json !== lastHistJson) {
      lastHistJson = json;
      renderHistory(hist);
    }
  } catch {}
}

function renderHistory(hist) {
  $("#c-history").textContent = hist.length ? " " + hist.length : "";
  if (!hist.length) {
    $("#history").innerHTML = `<div class="empty">${esc(t("empty_history"))}</div>`;
    return;
  }
  $("#history").innerHTML = hist.map(h => {
    const date = new Date(h.date * 1000).toLocaleString(lang, { dateStyle: "short", timeStyle: "short" });
    return `<div class="job">
    <div class="head"><span class="badge">${esc(h.mode === "audio" ? t("audio") : t("video"))}</span>
      <span class="title" title="${esc(h.url)}">${esc(h.title)}</span>
      <span class="hint">${date}</span>
      <button class="btn small ghost" data-reuse="${esc(h.url)}">${esc(t("paste_again"))}</button></div>
    <div class="files">${(h.files || []).map((f, i) => fileRow(f, h.exists?.[i] !== false)).join("")}</div>
  </div>`;
  }).join("");
}

export function initHistory() {
  onLangChange(() => refreshHistory(true));
  onFilesChanged(() => refreshHistory(true));
  // "Paste again": back to the link box, analyzed at once
  onClick("[data-reuse]", el => {
    $("#urls").value = el.dataset.reuse;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
    probe();
  });
  $("#btn-hclear").onclick = async () => {
    if (!confirm(t("clear_history_confirm"))) return;
    await api("/api/history/clear", {});
    refreshHistory();
  };
}
