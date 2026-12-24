// Place the shared player in the Library and provide a way back when it leaves view.
import { $, $$ } from "../core/dom.js";
import { fmtTime, VIDEO_EXT } from "../core/format.js";
import { lang, onLangChange, t } from "../i18n/i18n.js";

let placementPath;
let media;
let item;
let revealTarget;
let revealBlock;
let watching = false;
let viewportWidth;
let viewportHeight;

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
  $("#pl-media").after($("#pl-heading"));
  section.hidden = false;
  $("#tab-library").classList.add("library-with-player");
}

export function preserveLibraryView(change, anchor) {
  if (!inlineOpen()) return change();
  const section = $("#library-player");
  if (revealTarget !== undefined) {
    change();
    if (Math.abs(revealTarget - playerPageTop()) >= 1) revealPlayer(revealBlock);
    return;
  }
  anchor ??= media && inView(media) ? section : $$(".library-card:not([hidden])").find(inView);
  const top = anchor?.getBoundingClientRect().top;
  change();
  if (anchor?.isConnected && !anchor.hidden) {
    const delta = anchor.getBoundingClientRect().top - top;
    if (Math.abs(delta) >= 0.5) window.scrollBy({ top: delta, behavior: "instant" });
  }
}

function inView(element) {
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
}

function playerPageTop() {
  return $("#library-player").getBoundingClientRect().top + window.scrollY;
}

function revealPlayer(block = "start") {
  revealBlock = block;
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const section = $("#library-player");
  const rect = section.getBoundingClientRect();
  const top = block === "start" ? rect.top : Math.max(0, rect.bottom - window.innerHeight);
  revealTarget = smooth && Math.abs(top) >= 1 ? playerPageTop() : undefined;
  section.scrollIntoView({ block, behavior: smooth ? "smooth" : "instant" });
}

function backToPlayer() {
  revealPlayer();
  media?.focus({ preventScroll: true });
}

function placeUnder(card) {
  placementPath = $(".library-play", card).dataset.play;
  const section = $("#library-player");
  if (card.nextElementSibling === section) return;
  const focused = document.activeElement;
  card.after(section);
  if (section.contains(focused)) focused.focus({ preventScroll: true });
}

export function removeInlineMedia(reset) {
  revealTarget = undefined;
  preserveLibraryView(reset);
}

export function preserveLibraryControls(change, control) {
  preserveLibraryView(change, control);
}

export function transitionInline(path, play) {
  const fullscreen = Boolean(document.fullscreenElement);
  const wasWatching = media && inView(media);
  const card = cardButton(path)?.closest(".library-card");
  preserveLibraryView(() => {
    if (card && !fullscreen) placeUnder(card);
    play();
  });
  if (card && !fullscreen && wasWatching) {
    revealPlayer(media.id === "pl-audio" ? "nearest" : "start");
  }
}

export function placeInline(card, play) {
  revealTarget = undefined;
  preserveLibraryView(() => {
    placeUnder(card);
    play();
  }, card);
  if (VIDEO_EXT.test(placementPath)) {
    backToPlayer();
  } else if (!inView(media)) {
    revealPlayer("nearest");
  }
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
  $("#library-back").textContent = t(audio ? "player_back_audio" : "player_back");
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
  const hide = !media || Boolean(document.fullscreenElement) || inView(media);
  if (hide && bar.contains(document.activeElement)) media?.focus({ preventScroll: true });
  bar.hidden = hide;
  if (hide) return;
  $("#library-playing-time").textContent = fmtTime(media.currentTime);
  $("#library-pause").textContent = t(media.paused ? "play" : "player_pause");
}

export function closeInline(path, restore, reset) {
  const section = $("#library-player");
  const target = cardButton(path);
  const active = document.activeElement;
  const focusWasInPlayer = section.contains(active) || $("#library-playing").contains(active);
  removeInlineMedia(() => {
    reset();
    section.hidden = true;
    $("#player").append($("#pl-body"));
    $("#pl-media").before($("#pl-heading"));
    $("#tab-library").classList.remove("library-with-player");
  });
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
    const focus = target || $$(".library-play").find(button => !button.closest("[hidden]") && inView(button));
    (focus || $("#tab-library")).focus({ preventScroll: true });
  }
}

export function initInline(toggle, close) {
  $("#library-pause").onclick = toggle;
  $("#library-back").onclick = backToPlayer;
  $("#library-stop").onclick = close;
  $("#pl-cover").onerror = () => { $("#pl-cover").hidden = true; };
  window.addEventListener("scroll", () => {
    if (viewportWidth === window.innerWidth && viewportHeight === window.innerHeight) {
      watching = Boolean(media && inView(media));
    }
    updateBar();
  }, { passive: true });
  document.addEventListener("scrollend", () => { revealTarget = undefined; });
  viewportWidth = window.innerWidth;
  viewportHeight = window.innerHeight;
  window.addEventListener("resize", () => {
    viewportWidth = window.innerWidth;
    viewportHeight = window.innerHeight;
    if ((watching || revealTarget !== undefined) && media && !document.fullscreenElement) {
      $("#library-player").scrollIntoView({ block: "start", behavior: "instant" });
    }
    updateBar();
  });
  document.addEventListener("fullscreenchange", () => {
    if (media && !document.fullscreenElement) {
      const card = cardButton(item.path)?.closest(".library-card");
      if (card && item.path !== placementPath) {
        preserveLibraryView(() => placeUnder(card));
        revealPlayer();
      }
    }
    updateBar();
  });
  new ResizeObserver(updateBar).observe($("#library-cards"));
  onLangChange(() => {
    renderMetadata();
    $("#library-back").textContent = t(media?.id === "pl-audio" ? "player_back_audio" : "player_back");
    updateBar();
  });
}
