// Reconcile Library cards by path and schedule previews for the displayed results.
import { api } from "../core/api.js";
import { $ } from "../core/dom.js";
import { esc, fmtTime } from "../core/format.js";
import { lang, onLangChange, t } from "../i18n/i18n.js";
import { onFilesChanged } from "./files.js";
import { countCardsBeforePlayer, holdView, inlineOpen, markPlayingCard, playingPath } from "./inline-player.js";
import { qualityLabel } from "./library-badges.js";
import { orderLibrary } from "./library-filter.js";
import { savePrefs } from "./prefs.js";

const cards = new Map();
const observed = new WeakMap();
const visible = new Set();
let observer;
let listRequest;
let loadingPreview = false;
let ordered = [];
let durationCursor = 0;
let previewTimer;
const PREVIEW_RETRY_MS = 1500;
let announceTimer;
let deferOrder = false;
let status = "library_loading";

function controls() {
  return {
    search: $("#library-search").value,
    sort: $("#library-sort").value,
    filter: $("#library-filter").value,
  };
}

export function visibleLibraryItems() {
  return ordered.map(path => cards.get(path).item);
}

function announce() {
  if (announceTimer) return;
  const region = $("#library-status");
  const key = status || (ordered.length ? "" : "library_no_match");
  const message = key ? t(key) : t("library_count", ordered.length);
  if (region.textContent !== message) region.textContent = message;
  region.classList.toggle("visually-hidden", !key);
}

function schedulePreview() {
  if (previewTimer || loadingPreview || $("#tab-library").hidden || document.hidden) return;
  previewTimer = setTimeout(() => {
    previewTimer = null;
    loadPreview();
  }, 0);
}

function nextPreview() {
  // The observer alone decides what is on screen: it reports a card touching the edge once, and stays
  // silent when that card then scrolls into view.
  for (const entry of visible) {
    visible.delete(entry);
    if (!entry.card.hidden && !entry.attempted && entry.card.isConnected) return entry;
  }
  const sort = $("#library-sort").value;
  if (sort !== "shortest" && sort !== "longest") return;
  while (durationCursor < ordered.length) {
    const entry = cards.get(ordered[durationCursor++]);
    if (!entry.attempted && !Number.isFinite(entry.item.duration)) return entry;
  }
}

async function loadPreview() {
  if ($("#tab-library").hidden || document.hidden) return;
  const entry = nextPreview();
  if (!entry) return;
  const { image } = entry;
  entry.attempted = true;
  observer.unobserve(entry.card);
  entry.loadingPreview = true;
  loadingPreview = true;
  let temporaryFailure = false;
  try {
    const response = await fetch("/api/library/thumbnail?path=" + encodeURIComponent(entry.item.path));
    temporaryFailure = response.status === 503;
    if (response.ok && image.isConnected) {
      const url = URL.createObjectURL(await response.blob());
      image.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
      image.addEventListener("error", () => URL.revokeObjectURL(url), { once: true });
      if (image.isConnected) {
        image.src = url;
        image.classList.add("ready");
      } else {
        URL.revokeObjectURL(url);
      }
    }
  } catch {
    temporaryFailure = true;   // server restarting or unreachable
  } finally {
    // Any other failure is final for this version of the file.
    if (temporaryFailure) setTimeout(() => retryPreview(entry), PREVIEW_RETRY_MS);
    entry.loadingPreview = false;
    loadingPreview = false;
    schedulePreview();
  }
}

function retryPreview(entry) {
  if (!entry.card.isConnected) return;
  entry.attempted = false;
  durationCursor = 0;
  observer.observe(entry.card);
  schedulePreview();
}

function createCard(item) {
  const card = document.createElement("article");
  card.className = "job library-card";
  card.innerHTML = `<button class="library-play" data-play="${esc(item.path)}">
    <span class="library-cover" aria-hidden="true">
      <img alt="" data-path="${esc(item.path)}">
      <span class="library-badges"><span class="library-quality" hidden></span>
      <span class="library-duration" hidden></span></span>
    </span>
    <span class="library-title">${esc(item.name)}</span>
    <span class="library-badge-text visually-hidden"></span>
    </button>
    <div class="sub"><span class="library-kind" data-i18n="library_${item.kind}"></span>
    <span class="library-now" data-i18n="library_now_playing"></span>
    <time></time></div>
    <button type="button" class="btn small ghost library-menu" data-file-menu="${esc(item.path)}"
      popovertarget="file-menu" aria-haspopup="menu"><span aria-hidden="true">⋮</span></button>`;
  const image = card.querySelector("img");
  return { card, image, item };
}

function updateCard(entry, item) {
  const { card } = entry;
  entry.item = item;
  const date = new Date(item.modified * 1000);
  const time = card.querySelector("time");
  time.dateTime = date.toISOString();
  time.textContent = date.toLocaleDateString(lang);
  updateBadges(entry);
  card.querySelector(".library-menu").setAttribute("aria-label", t("file_options", item.name));
  for (const label of card.querySelectorAll("[data-i18n]")) label.textContent = t(label.dataset.i18n);
}

function updateBadges({ card, item }) {
  const duration = Number.isFinite(item.duration) ? fmtTime(item.duration) : "";
  const quality = item.kind === "video" ? qualityLabel(item.width, item.height) : "";
  for (const [name, label] of [["duration", duration], ["quality", quality]]) {
    const badge = card.querySelector(".library-" + name);
    badge.textContent = label;
    badge.hidden = !label;
  }
  card.querySelector(".library-badge-text").textContent = [duration, quality].filter(Boolean).join(", ");
}

function drop(entry) {
  observer.unobserve(entry.card);
  observed.delete(entry.card);
  visible.delete(entry);
  entry.card.remove();
}

function reconcile(items) {
  const paths = new Set(items.map(item => item.path));
  let changed = false;
  let structural = false;
  for (const [path, entry] of cards) {
    if (paths.has(path)) continue;
    drop(entry);
    cards.delete(path);
    structural = true;
  }
  for (const item of items) {
    const entry = cards.get(item.path);
    if (!entry || entry.item.version !== item.version) {
      const action = entry?.card.contains(document.activeElement) && document.activeElement;
      const replacement = createCard(item);
      if (entry?.card.isConnected) entry.card.before(replacement.card);
      if (entry) drop(entry);
      cards.set(item.path, replacement);
      observed.set(replacement.card, replacement);
      updateCard(replacement, item);
      if (action) {
        const attribute = Object.keys(action.dataset)[0]?.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
        replacement.card.querySelector(`[data-${attribute}]`)?.focus({ preventScroll: true });
      }
      structural = true;
    } else if (entry.item.duration !== item.duration
        || entry.item.width !== item.width || entry.item.height !== item.height) {
      changed ||= entry.item.duration !== item.duration;
      entry.item = item;
      updateBadges(entry);
    }
    if (item.preview_retry && entry?.attempted && !entry.loadingPreview) retryPreview(entry);
  }
  return { structural, changed };
}

function applyOrder() {
  const grid = $("#library-cards");
  const focused = document.activeElement;
  const hadFocus = grid.contains(focused);
  const items = Array.from(cards.values(), entry => entry.item);
  ordered = orderLibrary(items, controls(), lang).map(item => item.path);
  const included = new Set(ordered);
  for (const [path, entry] of cards) {
    const show = included.has(path);
    entry.card.hidden = !show;
    if (!show) visible.delete(entry);
  }
  arrangeCards();
  if (hadFocus && focused.closest("[hidden]")) $("#library-search").focus({ preventScroll: true });
  const clear = $("#library-clear");
  const { search, filter } = controls();
  const canClear = cards.size > 0 && !ordered.length && Boolean(search.trim() || filter !== "all");
  if (!canClear && document.activeElement === clear) $("#library-search").focus({ preventScroll: true });
  clear.hidden = !canClear;
  deferOrder = false;
  durationCursor = 0;
  schedulePreview();
  announce();
}

// Put the shown cards in order. Moving the player would interrupt the video and leave full screen, so
// the player stays where it is and the cards are arranged around it.
export function arrangeCards() {
  const grid = $("#library-cards");
  const focused = document.activeElement;
  const hadFocus = grid.contains(focused);
  const player = inlineOpen() ? $("#library-player") : null;
  const count = player ? countCardsBeforePlayer(ordered, playingPath(), findNeighbourPath(player)) : ordered.length;
  orderCards(grid, ordered.slice(count), null);
  orderCards(grid, ordered.slice(0, count), player);
  // A card loses the focus when it moves.
  if (hadFocus && document.activeElement !== focused) focused.focus({ preventScroll: true });
  markPlayingCard();
}

function findNeighbourPath(player) {
  let card = player.previousElementSibling;
  while (card?.hidden) card = card.previousElementSibling;
  return card?.querySelector(".library-play").dataset.play;
}

function orderCards(grid, paths, before) {
  let cursor = before;
  for (const path of paths.toReversed()) {
    const entry = cards.get(path);
    if (entry.card.parentElement !== grid || entry.card.nextElementSibling !== cursor) {
      grid.insertBefore(entry.card, cursor);
    }
    if (!entry.observing) {
      observer.observe(entry.card);
      entry.observing = true;
    }
    cursor = entry.card;
  }
}

function applyDeferredOrder() {
  const grid = $("#library-cards");
  if (deferOrder && !grid.matches(":hover") && !grid.contains(document.activeElement)) holdView(applyOrder);
}

function updateResults(items) {
  const grid = $("#library-cards");
  const focused = document.activeElement;
  const hadFocus = grid.contains(focused);
  const { structural, changed } = reconcile(items);
  status = items.length ? "" : "library_empty";
  const { sort } = controls();
  if (changed && (sort === "shortest" || sort === "longest")) deferOrder = true;
  if (structural) {
    applyOrder();
  } else {
    applyDeferredOrder();
  }
  if (hadFocus && !focused.isConnected && document.activeElement === document.body) {
    $("#library-search").focus({ preventScroll: true });
  }
  announce();
  schedulePreview();
}

export function refreshLibrary() {
  if ($("#tab-library").hidden) return;
  announce();
  if (!listRequest) {
    listRequest = api("/api/library").then(items => {
      holdView(() => updateResults(items));
    }).catch(error => {
      const unavailable = error.data?.code === "library_unavailable";
      holdView(() => {
        if (unavailable) updateResults([]);
        status = unavailable ? "library_unavailable" : "library_error";
        announce();
      });
    }).finally(() => { listRequest = null; });
  }
  return listRequest;
}

export function initLibrary() {
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const card = observed.get(entry.target);
      if (!card) continue;
      if (entry.isIntersecting && !card.card.hidden && !card.attempted) {
        visible.add(card);
      } else {
        visible.delete(card);
      }
    }
    schedulePreview();
  });
  const search = $("#library-search");
  search.addEventListener("input", () => {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      announceTimer = null;
      holdView(announce);
    }, 300);
    holdView(applyOrder);
  });
  for (const id of ["library-sort", "library-filter"]) {
    $("#" + id).addEventListener("change", () => {
      savePrefs();
      holdView(applyOrder);
    });
  }
  $("#library-clear").addEventListener("click", () => {
    search.value = "";
    $("#library-filter").value = "all";
    savePrefs();
    holdView(applyOrder);
  });
  $("#library-cards").addEventListener("pointerleave", applyDeferredOrder);
  $("#library-cards").addEventListener("focusout", () => queueMicrotask(applyDeferredOrder));
  setInterval(() => { if (!document.hidden) refreshLibrary(); }, 2500);
  onFilesChanged(async () => {
    await listRequest;
    await refreshLibrary();
  });
  onLangChange(() => {
    for (const entry of cards.values()) updateCard(entry, entry.item);
    holdView(applyOrder);
  });
}
