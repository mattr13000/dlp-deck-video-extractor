// Manage playlists from the Library and hand a playable snapshot to the shared player.
import { api } from "../core/api.js";
import { openDialog } from "../core/dialog.js";
import { $, onClick } from "../core/dom.js";
import { baseName } from "../core/format.js";
import { toast } from "../core/toast.js";
import { onLangChange, t } from "../i18n/i18n.js";
import { onRenamed } from "./files.js";
import { openPlayer } from "./player.js";

const endpoint = "/api/playlists";
let playlists = [];
let selected = "";
let snapshot;
let loading;
let dragged;
let saving = false;
let editor;
let feedback;
let loadError;

export function playlistPlayback(entries, start) {
  const items = entries.filter(item => item.available);
  const path = start ?? items[0]?.path;
  return items.some(item => item.path === path) ? { items, path } : null;
}

function current() {
  return playlists.find(playlist => playlist.id === selected);
}

function say(key, ...args) {
  feedback = key && [key, ...args];
  const message = feedback ? t(...feedback) : "";
  if ($("#playlist-status").textContent !== message) $("#playlist-status").textContent = message;
}

function disabled(button, value) {
  button.setAttribute("aria-disabled", String(value));
}

function optionList(select, items, value) {
  select.replaceChildren(...items.map(([id, name]) => new Option(name, id)));
  select.value = value;
}

function findButton(path, action) {
  const row = [...$("#playlist-items").children].find(item => item.dataset.path === path);
  return row?.querySelector(`[data-action="${action}"]`);
}

function button(label, action, callback) {
  const control = document.createElement("button");
  control.type = "button";
  control.className = "btn small";
  control.textContent = label;
  control.dataset.action = action;
  control.onclick = () => {
    if (control.getAttribute("aria-disabled") !== "true") callback(control);
  };
  return control;
}

function play(opener, path) {
  const selection = playlistPlayback(current()?.items ?? [], path);
  if (!selection) return;
  openPlayer(opener, { ...selection, replacement: () => path && findButton(path, "play"),
    fallback: $("#playlists-toggle") });
}

function rowFor(item, index, entries) {
  const row = document.createElement("li");
  row.dataset.path = item.path;
  row.draggable = true;
  const title = button(baseName(item.path), "play", opener => play(opener, item.path));
  title.title = item.path;
  disabled(title, !item.available);
  row.append(title);
  if (!item.available) {
    const missing = document.createElement("span");
    missing.className = "hint";
    missing.textContent = t("playlist_missing");
    row.append(missing);
  }
  const actions = document.createElement("div");
  actions.className = "row top playlist-controls";
  const up = button(t("playlist_up"), "up", () => move(item.path, entries[index - 1].path, "up"));
  const down = button(t("playlist_down"), "down", () => move(item.path, entries[index + 1].path, "down"));
  disabled(up, index === 0);
  disabled(down, index === entries.length - 1);
  actions.append(up, down, button(t("playlist_remove"), "remove", () => remove(item.path, index)));
  row.append(actions);
  return row;
}

function render() {
  if (dragged) return;
  const list = $("#playlist-items");
  const focus = document.activeElement;
  const focusedRow = list.contains(focus) && focus.closest("li");
  const playlist = current();
  const entries = playlist?.items ?? [];
  const select = $("#playlist-select");
  optionList(select, playlists.map(p => [p.id, p.name]), selected);
  select.disabled = !playlists.length;
  disabled($("#playlist-create"), Boolean(loadError));
  disabled($("#playlist-rename"), !playlist || Boolean(loadError));
  disabled($("#playlist-delete"), !playlist || Boolean(loadError));
  disabled($("#playlist-play"), !playlistPlayback(entries));
  const empty = $("#playlist-empty");
  empty.hidden = Boolean(entries.length);
  empty.textContent = t(!playlist ? "playlist_none" : "playlist_empty");
  list.replaceChildren(...entries.map(rowFor));
  if (focusedRow) {
    (findButton(focusedRow.dataset.path, focus.dataset.action)
      || (playlists.length ? select : $("#playlist-create"))).focus({ preventScroll: true });
  }
}

function refresh() {
  if (dragged) return Promise.resolve();
  if (loading) return loading;
  loading = api(endpoint).then(data => {
    if (dragged) return;
    if (loadError && feedback?.[0] === loadError) say();
    loadError = null;
    const next = JSON.stringify(data);
    if (snapshot === next) return;
    snapshot = next;
    playlists = data;
    if (!current()) selected = data[0]?.id ?? "";
    render();
  }).catch(error => {
    if (dragged) return;
    loadError = error.data?.code || "playlist_load_error";
    snapshot = undefined;
    say(loadError);
    render();
  }).finally(() => { loading = null; });
  return loading;
}

async function change(request) {
  if (saving) return;
  saving = true;
  try {
    await loading;
    const result = await api(endpoint, request);
    if (request.action === "create" || request.action === "add") selected = result.id;
    snapshot = undefined;
    await refresh();
    say();
    return result;
  } catch (error) {
    say(error.data?.code || "playlist_save_error");
  } finally {
    saving = false;
  }
}

async function move(path, target, action) {
  if (!await change({ action: "move", id: selected, path, target })) return;
  const index = current()?.items.findIndex(item => item.path === path);
  if (index >= 0) say("playlist_position", index + 1, current().items.length);
  findButton(path, action)?.focus({ preventScroll: true });
}

async function remove(path, index) {
  if (!await change({ action: "remove", id: selected, path })) return;
  const entries = current()?.items ?? [];
  const next = entries[Math.min(index, entries.length - 1)];
  (next ? findButton(next.path, "remove") : $("#playlist-select")).focus({ preventScroll: true });
  say("playlist_removed");
}

function updateEditor() {
  const { action, path, playlist } = editor;
  const destination = $("#playlist-destination");
  const creating = action === "create" || (action === "add" && !destination.value);
  const key = { create: "playlist_create", add: "playlist_add", rename: "rename", delete: "playlist_delete" }[action];
  $("#playlist-dialog-title").textContent = t(key);
  $("#playlist-submit").textContent = t(action === "add" ? "playlist_add_confirm" : key);
  $("#playlist-name-field").hidden = !creating && action !== "rename";
  $("#playlist-destination-field").hidden = action !== "add";
  $("#playlist-dialog-detail").hidden = action !== "delete" && action !== "add";
  $("#playlist-dialog-detail").textContent = action === "delete" ? t("playlist_confirm", playlist.name) : path || "";
}

async function openEditor(opener, action, path) {
  const dialog = $("#playlist-dialog");
  if (editor || opener.getAttribute("aria-disabled") === "true") return;
  if (action === "add") await refresh();
  if (editor) return;
  const playlist = current();
  editor = { action, path, playlist };
  say(loadError);
  const input = $("#playlist-name");
  input.value = action === "rename" ? playlist.name : "";
  optionList($("#playlist-destination"),
    [...playlists.map(p => [p.id, p.name]), ["", t("playlist_create")]], selected);
  updateEditor();
  const region = $("#playlist-status");
  $("#playlist-dialog-feedback").append(region);
  dialog.addEventListener("close", () => {
    $("#playlist-feedback").append(region);
    editor = null;
  }, { once: true });
  openDialog(dialog, opener, () => path && [...document.querySelectorAll("[data-playlist-add]")]
    .find(el => el.dataset.playlistAdd === path && !el.closest("[hidden]")), $("#playlists-toggle"));
  if (action === "delete") {
    $("#playlist-cancel").focus();
  } else if (!$("#playlist-name-field").hidden) {
    input.focus();
  } else {
    $("#playlist-destination").focus();
  }
}

async function submitEditor(event) {
  event.preventDefault();
  if (!editor || saving) return;
  const { action, path, playlist } = editor;
  const destination = $("#playlist-destination").value;
  const request = { action: action === "add" && !destination ? "create" : action };
  if (action === "add") request.path = path;
  if (request.action === "add") request.id = destination;
  if (action === "rename" || action === "delete") request.id = playlist.id;
  if (request.action === "create" || action === "rename") request.name = $("#playlist-name").value;
  const active = editor;
  const result = await change(request);
  if (!result) return;
  if (active === editor) $("#playlist-dialog").close();
  if (action === "add") {
    toast(result.duplicate ? t("playlist_duplicate") : t("playlist_added", current()?.name ?? ""));
  }
}

function initDrag() {
  const list = $("#playlist-items");
  list.addEventListener("dragstart", event => {
    dragged = event.target.closest("li")?.dataset.path;
    if (!dragged) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragged);
  });
  list.addEventListener("dragover", event => {
    if (dragged && event.target.closest("li")) event.preventDefault();
  });
  list.addEventListener("drop", event => {
    const target = event.target.closest("li")?.dataset.path;
    if (!dragged || !target) return;
    event.preventDefault();
    const path = dragged;
    dragged = null;
    if (path !== target) move(path, target, "play");
  });
  list.addEventListener("dragend", () => {
    if (!dragged) return;
    dragged = null;
    refresh();
  });
}

export function initPlaylists() {
  $("#playlists-toggle").onclick = event => {
    const panel = $("#playlists-panel");
    panel.hidden = !panel.hidden;
    event.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) refresh();
  };
  $("#playlist-select").onchange = event => {
    selected = event.target.value;
    say();
    render();
  };
  for (const action of ["create", "rename", "delete"]) {
    $(`#playlist-${action}`).onclick = event => openEditor(event.currentTarget, action);
  }
  onClick("[data-playlist-add]", opener => openEditor(opener, "add", opener.dataset.playlistAdd));
  $("#playlist-play").onclick = event => play(event.currentTarget);
  $("#playlist-destination").onchange = updateEditor;
  $("#playlist-form").onsubmit = submitEditor;
  $("#playlist-cancel").onclick = () => $("#playlist-dialog").close();
  initDrag();
  onRenamed(() => { if (!$("#playlists-panel").hidden) return refresh(); });
  onLangChange(() => {
    render();
    if (editor) {
      $("#playlist-destination").options[playlists.length]?.replaceChildren(t("playlist_create"));
      updateEditor();
    }
    if (feedback) say(...feedback);
  });
  setInterval(() => {
    if (!document.hidden && !$("#tab-library").hidden && !$("#playlists-panel").hidden && !saving) refresh();
  }, 2500);
}
