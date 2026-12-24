// Place the shared player in the Library and provide a way back when it leaves view.
import { $, $$ } from "../core/dom.js";
import { fmtTime, VIDEO_EXT } from "../core/format.js";
import { lang, onLangChange, t } from "../i18n/i18n.js";

let placementPath;
let media;
let item;

export function inlineOpen() {
  return !$("#library-player").hidden;
}

export function libraryAnchorPath() {
  return placementPath;
}

function cardButton(path) {
  return $$(".library-play").find(button => button.dataset.play === path && !button.closest("[hidden]"));
}

export function mountInline() {
  const section = $("#library-player");
  if (inlineOpen()) return;
  $("#library-cards").append(section);
  section.append($("#pl-body"));
  section.hidden = false;
  $("#tab-library").classList.add("library-with-player");
}

export function preserveLibraryView(change, anchor) {
  if (!inlineOpen()) return change();
  const section = $("#library-player");
  anchor ??= inView(section) ? section : $$(".library-card:not([hidden])").find(inView);
  const top = anchor?.getBoundingClientRect().top;
  change();
  if (anchor?.isConnected && !anchor.hidden) {
    const delta = anchor.getBoundingClientRect().top - top;
    if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: "instant" });
  }
}

function inView(element) {
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
}

function backToPlayer() {
  $("#library-player").scrollIntoView({ block: "start", behavior: "instant" });
  media?.focus({ preventScroll: true });
}

export function placeInline(card, play) {
  placementPath = $(".library-play", card).dataset.play;
  preserveLibraryView(() => {
    card.after($("#library-player"));
    play();
  }, card);
  if (VIDEO_EXT.test(placementPath)) backToPlayer();
}

function renderMetadata() {
  if (!item) return;
  const kind = t("library_" + item.kind);
  const seconds = item.duration ?? media.duration;
  const duration = Number.isFinite(seconds) ? fmtTime(seconds) : "";
  const date = new Date(item.modified * 1000).toLocaleDateString(lang);
  $("#pl-meta").textContent = [kind, duration, date].filter(Boolean).join(" · ");
}

async function loadCover(path, signal) {
  const cover = $("#pl-cover");
  const url = "/api/library/thumbnail?path=" + encodeURIComponent(path);
  try {
    let response = await fetch(url, { signal });
    while (response.status === 503 && !signal.aborted) {
      await new Promise(resolve => setTimeout(resolve, 750));
      response = await fetch(url, { signal });
    }
    if (!response.ok) return;
    const blob = await response.blob();
    if (signal.aborted) return;
    const image = URL.createObjectURL(blob);
    cover.src = image;
    cover.hidden = false;
    signal.addEventListener("abort", () => {
      cover.hidden = true;
      cover.removeAttribute("src");
      URL.revokeObjectURL(image);
    }, { once: true });
  } catch {
    // The cover is optional. Playback still works if no preview is available.
  }
}

export function updateInlineMedia(entry, selection) {
  media = entry.media;
  item = selection;
  $("#library-playing-title").textContent = entry.name;
  const audio = media.id === "pl-audio";
  if (audio) loadCover(item.path, entry.events.signal);
  $("#library-player").classList.toggle("library-audio-player", audio);
  for (const event of ["play", "pause", "ended", "timeupdate", "loadedmetadata"]) {
    media.addEventListener(event, updateBar, { signal: entry.events.signal });
  }
  media.addEventListener("loadedmetadata", renderMetadata, { signal: entry.events.signal });
  renderMetadata();
  updateBar();
  markPlayingCard();
}

export function markPlayingCard() {
  $(".library-play[aria-current]")?.removeAttribute("aria-current");
  cardButton(item?.path)?.setAttribute("aria-current", "true");
}

function updateBar() {
  const bar = $("#library-playing");
  const hide = !media || Boolean(document.fullscreenElement) || inView($("#library-player"));
  if (hide && bar.contains(document.activeElement)) media?.focus({ preventScroll: true });
  bar.hidden = hide;
  if (hide) return;
  $("#library-playing-time").textContent = fmtTime(media.currentTime);
  $("#library-pause").textContent = t(media.paused ? "play" : "player_pause");
}

export function closeInline(path, restore) {
  const section = $("#library-player");
  const target = cardButton(path);
  const active = document.activeElement;
  const focusWasInPlayer = section.contains(active) || $("#library-playing").contains(active);
  preserveLibraryView(() => {
    section.hidden = true;
    $("#player").append($("#pl-body"));
    $("#tab-library").classList.remove("library-with-player");
  }, restore ? target?.closest(".library-card") : undefined);
  $("#pl-cover").hidden = true;
  $("#pl-cover").removeAttribute("src");
  placementPath = media = item = undefined;
  markPlayingCard();
  updateBar();
  if (restore) {
    const focus = target || $("#library-search");
    focus.scrollIntoView({ block: "nearest", behavior: "instant" });
    focus.focus({ preventScroll: true });
  } else if (focusWasInPlayer) {
    (target && inView(target) ? target : $("#library-search")).focus({ preventScroll: true });
  }
}

export function initInline(toggle, close) {
  $("#library-pause").onclick = toggle;
  $("#library-back").onclick = backToPlayer;
  $("#library-stop").onclick = close;
  $("#pl-cover").onerror = () => { $("#pl-cover").hidden = true; };
  window.addEventListener("scroll", updateBar, { passive: true });
  window.addEventListener("resize", updateBar);
  document.addEventListener("fullscreenchange", updateBar);
  new ResizeObserver(updateBar).observe($("#library-cards"));
  onLangChange(() => {
    renderMetadata();
    updateBar();
  });
}
