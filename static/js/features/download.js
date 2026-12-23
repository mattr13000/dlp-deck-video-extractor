// Download button: sends the links and the chosen options, then switches to the queue.
import { api } from "../core/api.js";
import { $, $$ } from "../core/dom.js";
import { app } from "../core/state.js";
import { toast } from "../core/toast.js";
import { t } from "../i18n/i18n.js";
import { clearPreview, urlsFromInput } from "./analysis.js";
import { updateNameField } from "./filename.js";
import { savePrefs, setMode } from "./prefs.js";
import { pollJobs } from "./queue.js";
import { showTab } from "./tabs.js";

async function download() {
  const urls = urlsFromInput();
  if (!urls.length) return toast(t("no_valid_link"), true);
  const body = {
    urls, mode: app.mode, playlist: $("#playlist").checked, embed_thumbnail: $("#embed_thumbnail").checked,
    quality: $("#quality").value, container: $("#container").value,
    audio_format: $("#audio_format").value, audio_quality: $("#audio_quality").value,
  };
  if (urls.length === 1 && app.lastProbe?.url === urls[0]) body.title = app.lastProbe.info.title;
  if (!$("#name-field").hidden && $("#filename").value.trim()) body.filename = $("#filename").value.trim();
  try {
    const { jobs, skipped } = await api("/api/download", body);
    toast(t("started", jobs.length) + (skipped ? t("dupes", skipped) : ""));
    $("#urls").value = "";
    $("#probe-err").hidden = true;
    $("#playlist").checked = false;
    clearPreview();
    updateNameField();
    showTab("queue");
    pollJobs();
  } catch (e) { toast(e.message, true); }
}

export function initDownload() {
  $$("#mode button").forEach(b => b.onclick = () => {
    setMode(b.dataset.v);
    savePrefs();
    updateNameField();
  });
  $$("#quality, #container, #audio_format, #audio_quality, #embed_thumbnail").forEach(e =>
    e.onchange = () => {
      savePrefs();
      updateNameField();
    });
  $("#btn-dl").onclick = download;
  $("#urls").addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      download();
    }
  });
  $("#filename").addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.preventDefault();
      download();
    }
  });
}
