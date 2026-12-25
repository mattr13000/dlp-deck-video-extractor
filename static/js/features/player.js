// Play media through the shared controls, in the Library or in the player dialog.
import { openDialog } from "../core/dialog.js";
import { $, onClick } from "../core/dom.js";
import { baseName, fileUrl, fmtTime, VIDEO_EXT } from "../core/format.js";
import { onLangChange, t } from "../i18n/i18n.js";
import {
  closeInline, focusPlayback, followInline, holdView, initInline, inlineOpen, openInline, showInlineFile,
} from "./inline-player.js";
import { initVideoControls, ownsPlaybackKey, seekBy } from "./player-controls.js";
import { visibleLibraryItems } from "./library.js";
import { passageTarget, PlayQueue, setPassagePoint } from "./play-queue.js";
import { playbackPrefs, REPEAT_MODES, savePrefs } from "./prefs.js";

let queue;
let source;
let direction;
let rows = [];
let currentRow;
let notice;
let queued;
let passage = {};
let videoControls;
let clickOrigin = null;
const mediaPrefs = { volume: 1, muted: false, playbackRate: 1 };

function announce(key, ...args) {
  notice = key ? { key, args } : null;
  renderNotice();
}

function renderNotice() {
  const status = $("#pl-status");
  status.textContent = notice ? t(notice.key, ...notice.args) : "";
  // The title already shows the current file: only screen readers need this message.
  status.classList.toggle("visually-hidden", notice?.key === "player_selected");
}

function repeatMode() {
  return playbackPrefs.repeat === "all" && queue.items.length < 2 ? "off" : playbackPrefs.repeat;
}

function updateLoopControls() {
  $("#pl-repeat").textContent = t("player_repeat_" + repeatMode());
  for (const point of ["a", "b"]) {
    const button = $("#pl-" + point);
    const time = passage[point];
    button.textContent = t("player_set_" + point) + (time === undefined ? "" : " · " + fmtTime(time));
    button.setAttribute("aria-pressed", String(time !== undefined));
  }
}

function updateControls() {
  updateLoopControls();
  const wrap = repeatMode() === "all";
  $("#pl-prev").setAttribute("aria-disabled", String(queue.adjacent(-1, wrap) === -1));
  $("#pl-next").setAttribute("aria-disabled", String(queue.adjacent(1, wrap) === -1));
  for (const id of ["#pl-prev", "#pl-next"]) {
    const button = $(id);
    const disabled = button.getAttribute("aria-disabled") === "true";
    if (disabled) videoControls.handOff(button);
    button.disabled = disabled;
  }
  if (queue.items.length < 2) videoControls.handOff($("#pl-navigation"));
  $("#pl-navigation").hidden = queue.items.length < 2;
  $("#pl-auto").setAttribute("aria-pressed", String(playbackPrefs.automatic));
  $("#pl-shuffle").setAttribute("aria-pressed", String(playbackPrefs.shuffle));
}

function renderFailures() {
  for (const index of queue.failed) markFailure(index);
}

function markFailure(index) {
  rows[index]?.querySelector("span").replaceChildren(t("player_failed_label"));
}

function renderOrder() {
  if (!rows.length) return;   // the Library shows its cards instead of this list
  $("#pl-list").replaceChildren(...queue.order.map(index => rows[index]));
}

function renderQueue() {
  rows = queue.items.map((item, index) => {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn small";
    button.dataset.index = index;
    button.textContent = item.name || baseName(item.path);
    button.append(document.createElement("span"));
    row.append(button);
    return row;
  });
  renderOrder();
}

function showCurrent() {
  currentRow?.removeAttribute("aria-current");
  const list = $("#pl-list");
  currentRow = rows[queue.index]?.firstElementChild;
  if (currentRow) {
    currentRow.setAttribute("aria-current", "true");
    const item = currentRow.closest("li").getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    const top = viewport.top + list.clientTop;
    const bottom = top + list.clientHeight;
    if (item.top < top || item.height > list.clientHeight) {
      list.scrollTop += item.top - top;
    } else if (item.bottom > bottom) {
      list.scrollTop += item.bottom - bottom;
    }
  }
  updateControls();
}

function rememberMedia() {
  if (!source) return;
  for (const key of Object.keys(mediaPrefs)) mediaPrefs[key] = source.media[key];
}

function stopMedia() {
  if (!source) return;
  videoControls.release();
  rememberMedia();
  const { media, events } = source;
  source = null;
  events.abort();
  media.pause();
  media.removeAttribute("src");
  // Resetting the element also discards pending events from its old resource.
  media.load();
}

function showMedia(shown) {
  const audio = shown === $("#pl-audio");
  const controls = $("#pl-controls");
  const actions = $("#pl-video-actions");
  const navigation = $("#pl-navigation");
  const audioNavigation = $("#pl-audio-navigation");
  if (shown !== $("#pl-video")) videoControls.handOff(controls);
  if (!audio) videoControls.handOff(audioNavigation);
  $("#pl-video").hidden = shown !== $("#pl-video");
  $("#pl-audio").hidden = !audio;
  controls.hidden = shown !== $("#pl-video");
  audioNavigation.hidden = !audio;
  if (audio && navigation.parentElement !== audioNavigation) audioNavigation.append(navigation);
  if (!audio && navigation.parentElement !== actions) $("#pl-toggle").after(navigation);
}

function isCurrent(entry) {
  return source === entry && (inlineOpen() || $("#player").open);
}

function fail(entry) {
  if (!isCurrent(entry) || entry.failed) return;
  entry.failed = true;
  queue.fail();
  markFailure(queue.index);
  const repeat = repeatMode();
  if (repeat !== "one" && playbackPrefs.automatic && queued && queue.move(direction, repeat === "all")) {
    playCurrent(null, "player_skipped", entry.name);
  } else {
    holdView(() => {
      updateControls();
      announce(queued && queue.failed.size === queue.items.length
        ? "player_none_playable" : "player_failed", entry.name);
    });
  }
}

function attemptPlay(entry) {
  entry.media.play().catch(error => {
    if (!isCurrent(entry) || error.name === "AbortError") return;
    if (error.name === "NotAllowedError") {
      holdView(() => announce("player_paused", entry.name));
      return;
    }
    fail(entry);
  });
}

function loopPassage(entry, ended) {
  const { media } = entry;
  if (!isCurrent(entry) || entry.failed || media.ended !== ended) return false;
  const target = passageTarget(passage, media.currentTime, ended);
  if (target === undefined || target >= media.duration) return false;
  media.currentTime = target;
  if (ended) attemptPlay(entry);
  return true;
}

function changePassage(point) {
  if (!source || source.failed || source.media.readyState === 0) return;
  const updated = setPassagePoint(passage, point, source.media.currentTime);
  if (!updated) {
    announce(passage.a === undefined ? "player_choose_a" : "player_b_after_a");
    return;
  }
  passage = updated;
  updateLoopControls();
  announce("player_point_set", point.toUpperCase(), fmtTime(passage[point]));
}

function finishCurrent(entry) {
  const { media } = entry;
  if (!isCurrent(entry) || entry.failed || videoControls.dragging || !media.ended || loopPassage(entry, true)) return;
  const repeat = repeatMode();
  if (repeat !== "one") {
    if (!queued || !playbackPrefs.automatic || move(1) || repeat === "off") return;
  }
  media.currentTime = 0;
  videoControls.update();
  videoControls.reveal();
  attemptPlay(entry);
}

function startCurrent(message = "player_selected", ...args) {
  const focus = document.activeElement;
  const mediaFocused = source && (focus === source.media || focus === $("#pl-media"));
  const { path, name = baseName(path) } = queue.current;
  const media = $(VIDEO_EXT.test(path) ? "#pl-video" : "#pl-audio");
  stopMedia();
  passage = {};
  const entry = { media, name, events: new AbortController(), failed: false };
  source = entry;
  $("#pl-title").textContent = name;
  showCurrent();
  announce(message, ...args, name);
  showMedia(media);
  if (inlineOpen()) showInlineFile(entry, queue.current);
  // Music has nothing to show in the full screen of a video.
  if (document.fullscreenElement === $("#pl-media") && media.id === "pl-audio") document.exitFullscreen();
  if (mediaFocused) focusPlayback(source.media);
  Object.assign(media, mediaPrefs);
  const options = { signal: entry.events.signal };
  media.addEventListener("loadedmetadata", () => {
    if (!entry.pendingSeek) return;
    const time = seekBy(media.currentTime, media.duration, entry.pendingSeek);
    entry.pendingSeek = 0;
    if (time !== undefined) media.currentTime = time;
    videoControls.update();
  }, options);
  media.addEventListener("ended", () => finishCurrent(entry), options);
  media.addEventListener("timeupdate", () => loopPassage(entry, false), options);
  media.addEventListener("seeked", () => loopPassage(entry, false), options);
  media.addEventListener("error", () => {
    if (media.error) fail(entry);
  }, options);
  media.defaultPlaybackRate = mediaPrefs.playbackRate;
  media.src = fileUrl(path);
  videoControls.update();
  videoControls.reveal();
  attemptPlay(entry);
}

function playCurrent(button, ...notice) {
  if (inlineOpen()) {
    followInline(() => startCurrent(...notice), button);
  } else {
    startCurrent(...notice);
  }
}

// The queue is a snapshot: tell it when the user renames a file that comes later.
export function renameQueuedFile(path, newPath) {
  if (!queue) return;
  for (const item of queue.items) {
    if (item.path !== path) continue;
    item.path = newPath;
    item.name = baseName(newPath);
  }
}

function move(step, button) {
  if (!queue?.move(step, repeatMode() === "all")) return false;
  direction = step;
  playCurrent(button);
  return true;
}

export function openPlayer(opener, selection) {
  const dialog = $("#player");
  if (dialog.open) return;
  const path = selection?.path ?? opener.dataset.play;
  const library = opener.classList.contains("library-play");
  if (library && inlineOpen() && queue.current.path === path) {
    closePlayer();
    return;
  }
  if (inlineOpen() && !library) closePlayer(false);
  queued = library || Boolean(selection);
  const items = selection?.items ?? (library ? visibleLibraryItems() : [{ path }]);
  queue = new PlayQueue(items, path);
  if (!queue.current) return;
  direction = 1;
  queue.setShuffle(queued && playbackPrefs.shuffle);
  $("#pl-queue").hidden = !queued;
  $("#pl-list").hidden = library;
  rows = [];
  if (queued && !library) renderQueue();
  if (library) {
    openInline(opener.closest(".library-card"), startCurrent);
    focusPlayback(source.media);
    return;
  }
  const panel = opener.closest('[role="tabpanel"]');
  const job = opener.closest("[data-job]")?.dataset.job;
  openDialog(dialog, opener, selection?.replacement ?? (() => [...panel.querySelectorAll("[data-play]")].find(button =>
    button.dataset.play === path && button.closest("[data-job]")?.dataset.job === job
    && !button.closest("[hidden]"))), selection?.fallback ?? panel);
  startCurrent();
  focusPlayback(source.media);
}

function resetPlayer() {
  if (document.fullscreenElement === $("#pl-media")) document.exitFullscreen();
  stopMedia();
  showMedia();
  queue = null;
  passage = {};
  rows = [];
  currentRow = null;
  $("#pl-list").replaceChildren();
  $("#pl-title").textContent = "";
  announce();
}

function closePlayer(restore = true) {
  const path = queue?.current?.path;
  if (inlineOpen()) {
    closeInline(path, restore, resetPlayer);
  } else {
    resetPlayer();
    $("#player").close();
  }
}

export function stopLibraryPlayer(path) {
  if (!inlineOpen() || (path !== undefined && queue.current.path !== path)) return false;
  closePlayer(false);
  return true;
}

function togglePlayback() {
  if (!source) return;
  if (source.media.paused) {
    attemptPlay(source);
  } else {
    source.media.pause();
  }
}

function shortcut(event) {
  const { target, key } = event;
  if (!source || event.defaultPrevented || event.isComposing
      || event.ctrlKey || event.altKey || event.metaKey
      || ownsPlaybackKey(target, key)) return;
  videoControls.reveal();
  if (!event.shiftKey && (key === "ArrowLeft" || key === "ArrowRight")) {
    const offset = key === "ArrowLeft" ? -5 : 5;
    const { media } = source;
    if (!media.readyState && !source.failed) {
      source.pendingSeek = Math.max(0, (source.pendingSeek ?? 0) + offset);
      event.preventDefault();
      return;
    }
    const time = seekBy(media.currentTime, media.duration, offset);
    if (time === undefined) return;
    event.preventDefault();
    source.media.currentTime = time;
    videoControls.update();
    return;
  }
  if (event.repeat) return;
  const letter = key.toLowerCase();
  if (!event.shiftKey && letter === "m" && !target.closest("audio")) {
    event.preventDefault();
    source.media.muted = !source.media.muted;
    return;
  }
  if (!event.shiftKey && letter === "f" && source.media.id === "pl-video") {
    event.preventDefault();
    videoControls.toggleFullscreen();
    return;
  }
  if (event.shiftKey && queued && (letter === "n" || letter === "p")) {
    event.preventDefault();
    move(letter === "n" ? 1 : -1);
  } else if (!event.shiftKey && (letter === "k" || (key === " " && !target.closest("button, a, audio")))) {
    event.preventDefault();
    togglePlayback();
  }
}

// The page moves after a click on a card, Previous or Next. The rest of a double click then lands on
// something else in the player, often the video, and must not act on it.
function isStrayClick({ detail, target }) {
  if (detail < 2 || !clickOrigin || !target.closest("#pl-body")) return false;
  return clickOrigin.matches(".library-play") || !target.closest("#pl-navigation button");
}

export function initPlayer() {
  const dialog = $("#player");
  videoControls = initVideoControls(togglePlayback, isStrayClick);
  document.addEventListener("mousedown", event => {
    if (isStrayClick(event)) event.preventDefault();
  }, true);
  document.addEventListener("click", event => {
    if (event.detail < 2) clickOrigin = event.target.closest(".library-play, #pl-navigation button");
    if (isStrayClick(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  onClick("[data-play]", (opener, event) => {
    if (event.detail > 1 && opener.classList.contains("library-play")) return;
    openPlayer(opener);
  });
  $("#pl-close").onclick = () => closePlayer();
  initInline(togglePlayback, () => closePlayer(false));
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    if (!document.fullscreenElement) closePlayer();
  });
  dialog.addEventListener("close", () => { if (!dialog.open && !inlineOpen()) resetPlayer(); });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || document.fullscreenElement !== $("#pl-media")) return;
    event.preventDefault();
    videoControls.toggleFullscreen();
  }, true);
  dialog.addEventListener("keydown", shortcut);
  document.addEventListener("keydown", event => {
    if (!inlineOpen() || document.querySelector("dialog[open], [popover]:popover-open")
        || ownsPlaybackKey(event.target, event.key)) return;
    if (event.key === "Escape" && !document.fullscreenElement && !event.defaultPrevented) {
      event.preventDefault();
      closePlayer();
    } else {
      shortcut(event);
    }
  });
  $("#pl-prev").onclick = () => move(-1, $("#pl-prev"));
  $("#pl-next").onclick = () => move(1, $("#pl-next"));
  $("#pl-repeat").onclick = () => {
    const modes = queue.items.length > 1 ? REPEAT_MODES : ["off", "one"];
    playbackPrefs.repeat = modes[(modes.indexOf(repeatMode()) + 1) % modes.length];
    savePrefs();
    updateControls();
    announce("player_repeat_" + repeatMode());
  };
  $("#pl-a").onclick = () => changePassage("a");
  $("#pl-b").onclick = () => changePassage("b");
  $("#pl-clear").onclick = () => {
    passage = {};
    updateLoopControls();
    announce("player_passage_cleared");
  };
  $("#pl-auto").onclick = () => {
    playbackPrefs.automatic = !playbackPrefs.automatic;
    savePrefs();
    updateControls();
  };
  $("#pl-shuffle").onclick = () => {
    playbackPrefs.shuffle = !playbackPrefs.shuffle;
    savePrefs();
    queue.setShuffle(playbackPrefs.shuffle);
    renderOrder();
    showCurrent();
  };
  $("#pl-list").onclick = event => {
    const button = event.target.closest("button[data-index]");
    if (!button) return;
    queue.select(Number(button.dataset.index));
    queue.failed.delete(queue.index);
    button.querySelector("span").textContent = "";
    direction = 1;
    startCurrent();
  };
  onLangChange(() => {
    renderNotice();
    if (queue) {
      renderFailures();
      updateLoopControls();
    }
  });
}
