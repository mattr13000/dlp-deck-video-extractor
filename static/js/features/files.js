// A downloaded file row (play, rename, save, show in folder), the player and the rename dialog.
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
    <button class="btn small" data-rename="${esc(p)}">${esc(t("rename"))}</button>
    <a class="btn small" download href="${fileUrl(p, true)}">${esc(t("save_file"))}</a>
    <button class="btn small" data-reveal="${esc(p)}">${esc(t("show"))}</button>`
    : `<span class="hint">${esc(t("deleted"))}</span>`}</div>`;
}

function play(p) {
  $("#pl-title").textContent = baseName(p);
  $("#pl-body").innerHTML = VIDEO_EXT.test(p)
    ? `<video controls autoplay src="${fileUrl(p)}"></video>`
    : `<audio controls autoplay src="${fileUrl(p)}"></audio>`;
  $("#player").showModal();
}

function openRename(p) {
  renaming = p;
  const name = baseName(p), dot = name.lastIndexOf(".");
  $("#rn-input").value = dot > 0 ? name.slice(0, dot) : name;
  $("#rn-ext").textContent = dot > 0 ? name.slice(dot) : "";
  $("#renamer").showModal();
  $("#rn-input").select();
}

async function submitRename(e) {
  e.preventDefault();
  try {
    await api("/api/rename", { path: renaming, name: $("#rn-input").value });
    $("#renamer").close();
    toast(t("renamed"));
    renamedListeners.forEach(fn => fn());
  } catch (err) { toast(err.message, true); }
}

export function initFiles() {
  onClick("[data-play]", el => play(el.dataset.play));
  onClick("[data-rename]", el => openRename(el.dataset.rename));
  onClick("[data-reveal]", el => api("/api/open", { path: el.dataset.reveal }).catch(err => toast(err.message, true)));
  $("#pl-close").onclick = () => $("#player").close();
  $("#player").addEventListener("close", () => { $("#pl-body").innerHTML = ""; });
  $("#rename-form").onsubmit = submitRename;
  $("#rn-cancel").onclick = () => $("#renamer").close();
}
