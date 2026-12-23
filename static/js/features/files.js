// A downloaded file row (play, rename, save, show in folder), the player and the rename dialog.
import { openDialog } from "../core/dialog.js";
import { api } from "../core/api.js";
import { $, onClick } from "../core/dom.js";
import { AUDIO_EXT, VIDEO_EXT, baseName, esc, fileUrl } from "../core/format.js";
import { toast } from "../core/toast.js";
import { t } from "../i18n/i18n.js";

let renaming = null;
const renamedListeners = [];
export function onRenamed(fn) { renamedListeners.push(fn); }   // lists showing file names re-render

export function fileRow(p, exists = true) {
  const playable = AUDIO_EXT.test(p) || VIDEO_EXT.test(p);
  return `<div class="file"><span class="name" title="${esc(p)}">${esc(baseName(p))}</span>
    ${exists ? `${playable ? `<button class="btn small" data-play="${esc(p)}">${esc(t("play"))}</button>` : ""}
    ${fileActions(p)}`
    : `<span class="hint">${esc(t("deleted"))}</span>`}</div>`;
}

export function fileActions(p) {
  return `<button class="btn small" data-rename="${esc(p)}" data-i18n="rename">${esc(t("rename"))}</button>
    <a class="btn small" download href="${fileUrl(p, true)}" data-i18n="save_file">${esc(t("save_file"))}</a>
    <button class="btn small" data-reveal="${esc(p)}" data-i18n="show">${esc(t("show"))}</button>`;
}

function openFileDialog(id, opener, action, file) {
  const panel = opener.closest('[role="tabpanel"]');
  const card = opener.closest("[data-job]");
  openDialog($(id), opener, () => {
    const cards = panel.querySelectorAll("[data-job]");
    const scope = card ? [...cards].find(item => item.dataset.job === card.dataset.job) : panel;
    return [...(scope?.querySelectorAll(`[data-${action}]`) || [])]
      .find(button => button.dataset[action] === file());
  }, panel);
}

function play(opener) {
  const p = opener.dataset.play;
  $("#pl-title").textContent = baseName(p);
  $("#pl-body").innerHTML = VIDEO_EXT.test(p)
    ? `<video controls autoplay src="${fileUrl(p)}"></video>`
    : `<audio controls autoplay src="${fileUrl(p)}"></audio>`;
  openFileDialog("#player", opener, "play", () => p);
}

function openRename(opener) {
  const p = opener.dataset.rename;
  const file = { path: p };
  renaming = file;
  const name = baseName(p), dot = name.lastIndexOf(".");
  $("#rn-input").value = dot > 0 ? name.slice(0, dot) : name;
  $("#rn-ext").textContent = dot > 0 ? name.slice(dot) : "";
  openFileDialog("#renamer", opener, "rename", () => file.path);
  $("#rn-input").select();
}

async function submitRename(e) {
  e.preventDefault();
  try {
    const file = renaming;
    const result = await api("/api/rename", { path: file.path, name: $("#rn-input").value });
    file.path = result.path;
    await Promise.all(renamedListeners.map(fn => fn()));
    if (renaming === file) $("#renamer").close();
    toast(t("renamed"));
  } catch (err) { toast(err.message, true); }
}

export function initFiles() {
  onClick("[data-play]", play);
  onClick("[data-rename]", openRename);
  onClick("[data-reveal]", el => api("/api/open", { path: el.dataset.reveal }).catch(err => toast(err.message, true)));
  $("#pl-close").onclick = () => $("#player").close();
  $("#player").addEventListener("close", () => { $("#pl-body").innerHTML = ""; });
  $("#rename-form").onsubmit = submitRename;
  $("#rn-cancel").onclick = () => $("#renamer").close();
}
