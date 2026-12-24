// A downloaded file row (play, rename, save, show in folder), and the rename and delete dialogs.
import { openDialog } from "../core/dialog.js";
import { api } from "../core/api.js";
import { $, onClick } from "../core/dom.js";
import { AUDIO_EXT, VIDEO_EXT, baseName, esc, fileUrl } from "../core/format.js";
import { toast } from "../core/toast.js";
import { t } from "../i18n/i18n.js";

import { renameQueuedLibraryFile, stopLibraryPlayer } from "./player.js";

let renaming = null;
let deleting = null;
const changeListeners = [];
export function onFilesChanged(fn) { changeListeners.push(fn); }   // lists showing files re-render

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
      .find(button => button.dataset[action] === file())
      || [...panel.querySelectorAll("[data-file-menu]")].find(button => button.dataset.fileMenu === file());
  }, panel);
}

export function openRename(opener, p = opener.dataset.rename) {
  const file = { path: p };
  renaming = file;
  const name = baseName(p), dot = name.lastIndexOf(".");
  $("#rn-input").value = dot > 0 ? name.slice(0, dot) : name;
  $("#rn-ext").textContent = dot > 0 ? name.slice(dot) : "";
  openFileDialog("#renamer", opener, "rename", () => file.path);
  $("#rn-input").select();
}

async function changeFile(route, body, busyCode) {
  const released = stopLibraryPlayer(body.path);
  for (const delay of [0, 100, 250, 500]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    try {
      return await api(route, body);
    } catch (error) {
      // The server can still be unwinding its range response after media.load().
      if (!released || error.data?.code !== busyCode || delay === 500) throw error;
    }
  }
}

async function submitRename(e) {
  e.preventDefault();
  try {
    const file = renaming;
    const result = await changeFile("/api/rename", { path: file.path, name: $("#rn-input").value }, "rename_failed");
    renameQueuedLibraryFile(file.path, result.path);
    file.path = result.path;
    await Promise.all(changeListeners.map(fn => fn()));
    if (renaming === file) $("#renamer").close();
    toast(t(result.warning ? "playlist_rename_warning" : "renamed"), Boolean(result.warning));
  } catch (err) { toast(err.message, true); }
}

export function openDelete(opener, path) {
  deleting = { path };
  $("#deleter-text").textContent = t("delete_confirm", baseName(path));
  openFileDialog("#deleter", opener, "delete", () => path);
}

async function submitDelete(e) {
  e.preventDefault();
  if (!deleting) return;
  const { path } = deleting;
  deleting = null;   // one request, even on a double click
  try {
    const result = await changeFile("/api/delete", { path }, "trash_failed");
    await Promise.all(changeListeners.map(fn => fn()));
    toast(t(result.warning ? "delete_warning" : "file_trashed"), Boolean(result.warning));
  } catch (err) { toast(err.message, true); }
  $("#deleter").close();
}

export function reveal(opener, path = opener.dataset.reveal) {
  api("/api/open", { path }).catch(err => toast(err.message, true));
}

export function initFiles() {
  onClick("[data-rename]", opener => openRename(opener));
  onClick("[data-reveal]", opener => reveal(opener));
  $("#delete-form").onsubmit = submitDelete;
  $("#del-cancel").onclick = () => $("#deleter").close();
  $("#rename-form").onsubmit = submitRename;
  $("#rn-cancel").onclick = () => $("#renamer").close();
}
