// Reconcile Library cards by path and request previews only while visible.
import { api } from "../core/api.js";
import { $ } from "../core/dom.js";
import { esc, fmtTime } from "../core/format.js";
import { lang, onLangChange, t } from "../i18n/i18n.js";
import { fileActions, onRenamed } from "./files.js";

const cards = new Map();
const visible = new Set();
let observer;
let listRequest;
let loadingPreview = false;
let status = "library_loading";

function announce(key) {
  status = key;
  const region = $("#library-status");
  const message = key ? t(key) : t("library_count", cards.size);
  if (region.textContent !== message) region.textContent = message;
  region.classList.toggle("visually-hidden", !key);
}

async function loadPreview() {
  if (loadingPreview || $("#tab-library").hidden || !visible.size) return;
  const image = visible.values().next().value;
  visible.delete(image);
  const bounds = image.getBoundingClientRect();
  if (bounds.bottom <= 0 || bounds.top >= window.innerHeight || !image.isConnected) {
    queueMicrotask(loadPreview);
    return;
  }
  loadingPreview = true;
  let retry = false;
  try {
    const response = await fetch("/api/library/thumbnail?path=" + encodeURIComponent(image.dataset.path));
    retry = response.status === 503;
    if (response.ok && image.isConnected) {
      const url = URL.createObjectURL(await response.blob());
      image.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
      image.addEventListener("error", () => URL.revokeObjectURL(url), { once: true });
      image.src = url;
      image.classList.add("ready");
    }
  } catch {
    retry = true;
  } finally {
    observer.unobserve(image);
    loadingPreview = false;
    if (retry && image.isConnected) setTimeout(() => observer.observe(image), 1500);
    loadPreview();
  }
}

function createCard(item) {
  const card = document.createElement("article");
  card.className = "job library-card";
  card.innerHTML = `<button class="library-play" data-play="${esc(item.path)}">
    <span class="library-cover" aria-hidden="true"><img alt="" data-path="${esc(item.path)}"></span>
    <span class="library-title">${esc(item.name)}</span>
    </button>
    <div class="sub"><span data-i18n="library_${item.kind}"></span>
    <span class="library-duration"></span><time></time></div>
    <div class="library-actions">${fileActions(item.path)}</div>`;
  const image = card.querySelector("img");
  observer.observe(image);
  return { card, image, item };
}

function updateCard(entry, item) {
  const { card } = entry;
  entry.item = item;
  const date = new Date(item.modified * 1000);
  const time = card.querySelector("time");
  time.dateTime = date.toISOString();
  time.textContent = date.toLocaleDateString(lang);
  card.querySelector(".library-duration").textContent = fmtTime(item.duration);
  for (const label of card.querySelectorAll("[data-i18n]")) label.textContent = t(label.dataset.i18n);
}

function drop(entry) {
  observer.unobserve(entry.image);
  visible.delete(entry.image);
  entry.card.remove();
}

function render(items) {
  const grid = $("#library-cards");
  const focused = document.activeElement;
  const focusInGrid = grid.contains(focused);
  const paths = new Set(items.map(item => item.path));
  for (const [path, entry] of cards) {
    if (paths.has(path)) continue;
    drop(entry);
    cards.delete(path);
  }
  let cursor = grid.firstElementChild;
  for (const item of items) {
    let entry = cards.get(item.path);
    if (!entry || entry.item.version !== item.version) {
      const action = focused.closest(".library-card") === entry?.card && focused;
      if (entry?.card === cursor) cursor = cursor.nextElementSibling;
      if (entry) drop(entry);
      entry = createCard(item);
      cards.set(item.path, entry);
      updateCard(entry, item);
      grid.insertBefore(entry.card, cursor);
      if (action) entry.card.querySelector(action.tagName === "A" ? "a" :
        `[data-${Object.keys(action.dataset)[0]}]`)?.focus({ preventScroll: true });
      continue;
    }
    if (entry.item.duration !== item.duration) updateCard(entry, item);
    if (entry.card !== cursor) grid.insertBefore(entry.card, cursor);
    cursor = entry.card.nextElementSibling;
  }
  if (focusInGrid && document.activeElement === document.body) {
    (focused.isConnected ? focused : $("#tab-library")).focus({ preventScroll: true });
  }
}

export function refreshLibrary() {
  if ($("#tab-library").hidden) return;
  if (!listRequest) {
    listRequest = api("/api/library").then(items => {
      render(items);
      announce(items.length ? "" : "library_empty");
    }).catch(error => {
      const unavailable = error.data?.code === "library_unavailable";
      if (unavailable) render([]);   // keep the cards during a short server cut
      announce(unavailable ? "library_unavailable" : "library_error");
    }).finally(() => { listRequest = null; });
  }
  return listRequest;
}

export function initLibrary() {
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        visible.add(entry.target);
      } else {
        visible.delete(entry.target);
      }
    }
    loadPreview();
  });
  setInterval(() => { if (!document.hidden) refreshLibrary(); }, 2500);
  onRenamed(async () => {
    await listRequest;
    await refreshLibrary();
  });
  onLangChange(() => {
    announce(status);
    for (const entry of cards.values()) updateCard(entry, entry.item);
  });
}
