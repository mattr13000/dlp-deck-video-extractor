// Show the shared player inside the Library page: open it under a card, keep in place what the user
// looks at while the page changes around it, and lead back to the video when it is off screen.
import { $, $$ } from "../core/dom.js";
import { fmtTime } from "../core/format.js";
import { lang, onLangChange, t } from "../i18n/i18n.js";
import { arrangeCards } from "./library.js";

const UNWATCHED_SHARE = 0.15;   // with less of the video on screen, the user is looking at something else
const REVEAL_DURATION_MS = 400;
const SCROLL_KEYS = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"];

let media;
let item;
let view;                      // what was on screen at the last measure, to put it back when the page changes size
let controlInUse;              // the last element pressed or focused, when it is above the cards
let revealFrame;               // set while the page scrolls to the player
let revealAfterFullscreen = false;

export function inlineOpen() {
  return !$("#library-player").hidden;
}

export function playingPath() {
  return item?.path;
}

// ---- Placement and scroll rules, without the page ----

// The player follows the card of its file. When that card is hidden, it stays after the same neighbour.
export function countCardsBeforePlayer(paths, playing, neighbour) {
  const index = paths.indexOf(playing);
  return (index === -1 ? paths.indexOf(neighbour) : index) + 1;
}

export function isMostlyOffScreen({ top, bottom }, windowHeight) {
  const visible = Math.min(bottom, windowHeight) - Math.max(top, 0);
  return visible <= (bottom - top) * UNWATCHED_SHARE;
}

// A video goes to the top of the window. Music only needs to be visible, with its card above it.
export function distanceToReveal({ top, bottom }, windowHeight, audio) {
  if (!audio || top < 0) return top;
  return Math.min(top, Math.max(0, bottom - windowHeight));
}

// The part of the remaining distance to scroll now. Each frame measures that distance again, so the
// scroll ends on the player even when the page changes on the way.
export function shareOfDistance(previousProgress, progress) {
  return 1 - ((1 - progress) / (1 - previousProgress)) ** 3;
}

// ---- What the user is looking at ----

function watching() {
  if (!media) return false;
  return Boolean(document.fullscreenElement || revealFrame)
    || !isMostlyOffScreen($("#pl-media").getBoundingClientRect(), window.innerHeight);
}

function measure(element) {
  const { top, bottom } = element.getBoundingClientRect();
  return { element, top, bottom };
}

function isOnScreen({ top, bottom }) {
  return bottom > 0 && top < window.innerHeight;
}

// A resize handle does not take the focus, and a button can disappear with it: the last element used
// tells where the user is better than the focus.
function rememberUse({ target }) {
  const grid = $("#library-cards");
  const aboveCards = $(".page").contains(target) && !target.contains(grid) && !grid.contains(target);
  controlInUse = aboveCards ? target : undefined;
  updateView();
}

// The elements to keep in place, the most important first: the control in use, or the link field when
// that control is gone, the player when it is watched, the link field, the search controls, then the
// cards from the middle of the window outwards.
function findAnchors() {
  const watched = watching();
  // A page at the top stays there, so that a link preview or a banner appears in front of the user.
  if (window.scrollY < 1 && !watched) return [];
  const middle = window.innerHeight / 2;
  const distanceToMiddle = ({ top, bottom }) => Math.abs((top + bottom) / 2 - middle);
  const cards = $$(".library-card:not([hidden])").map(measure).filter(isOnScreen)
    .sort((a, b) => distanceToMiddle(a) - distanceToMiddle(b));
  const others = [
    ...(controlInUse ? [controlInUse, $("#urls")] : []), ...(watched ? [$("#library-player")] : []),
    $("#urls"), $(".library-controls"),
  ];
  return [...others.map(measure).filter(isOnScreen), ...cards];
}

function putBack(anchors) {
  // A change can remove or hide the first choice.
  const anchor = anchors.find(({ element }) => element.isConnected && !element.closest("[hidden]"));
  if (!anchor) return;
  // The browser drops the fraction of a scroll: round it, or the page drifts after several changes.
  const shift = Math.round(anchor.element.getBoundingClientRect().top - anchor.top);
  if (shift) window.scrollBy({ top: shift, behavior: "instant" });
}

// Called after every scroll, resize, press, change of focus and change of full screen. The browser reports a
// new size once the page has already moved, so the anchors come from the last call. The height of the
// page is a part of the size: a preview above the tabs can appear just before any of these calls.
function updateView() {
  if (document.fullscreenElement) {
    if (view) view.size = "";   // the page can change out of sight: put it back when it returns
  } else if (media) {
    const size = [window.innerWidth, window.innerHeight, $(".page").offsetHeight].join("x");
    if (view && !revealFrame && view.size !== size) putBack(view.anchors);
    view = { size, anchors: findAnchors() };
  }
  updateBar();
}

// Change the page without moving what the user is looking at, or the given element if it is on screen.
export function holdView(change, element) {
  if (!media || document.fullscreenElement) return change();
  updateView();
  const preferred = element ? [measure(element)].filter(isOnScreen) : [];
  const anchors = [...preferred, ...view.anchors];
  change();
  putBack(anchors);
  view = undefined;   // the page is in place: only measure it again
  updateView();
}

// ---- Scroll to the player ----

function scrollToPlayer(share) {
  const box = $("#library-player").getBoundingClientRect();
  const distance = distanceToReveal(box, window.innerHeight, media.id === "pl-audio");
  window.scrollBy({ top: distance * share, behavior: "instant" });
}

function revealPlayer() {
  if (document.fullscreenElement) {
    revealAfterFullscreen = true;
    return;
  }
  stopReveal();
  if (document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    scrollToPlayer(1);
    updateView();
    return;
  }
  let start;
  let previous = 0;
  const scroll = now => {
    start ??= now;
    const progress = Math.min(1, (now - start) / REVEAL_DURATION_MS);
    scrollToPlayer(shareOfDistance(previous, progress));
    previous = progress;
    revealFrame = progress < 1 ? requestAnimationFrame(scroll) : undefined;
    if (!revealFrame) updateView();
  };
  revealFrame = requestAnimationFrame(scroll);
  updateBar();
}

function stopReveal() {
  if (!revealFrame) return;
  cancelAnimationFrame(revealFrame);
  revealFrame = undefined;
  updateView();
}

function backToPlayer() {
  revealPlayer();
  media.focus({ preventScroll: true });
}

// ---- Open, follow and close ----

// The dialog shows the title first and the messages under the passage controls. The page shows the
// media first, then the title and the messages on the line that fills the window with it.
function mount(card) {
  const section = $("#library-player");
  section.append($("#pl-body"));
  $("#pl-media").after($("#pl-heading"));
  $("#pl-description").append($("#pl-status"));
  card.after(section);
  section.hidden = false;
  $("#tab-library").classList.add("library-with-player");
}

function unmount() {
  $("#library-player").hidden = true;
  $("#player").append($("#pl-body"));
  $("#pl-media").before($("#pl-heading"));
  $("#pl-loop").after($("#pl-status"));
  $("#tab-library").classList.remove("library-with-player");
}

export function openInline(card, start) {
  if (!inlineOpen()) mount(card);
  holdView(() => {
    start();
    arrangeCards();
  }, card);
  revealPlayer();
}

// Start another file of the queue. The video stays in front of a user who watches it, and the page
// stays still for a user who has scrolled away. The buttons under the video can be on screen without
// it: a user who clicks one is with the player.
export function followInline(start, button) {
  const watched = watching() || Boolean(button && isOnScreen(measure(button)));
  holdView(() => {
    start();
    arrangeCards();
  }, watched ? $("#library-player") : undefined);
  if (watched) revealPlayer();
}

function findPlayButton(path) {
  return $$(".library-play").find(button => button.dataset.play === path && !button.closest("[hidden]"));
}

export function closeInline(path, restore, stop) {
  const button = findPlayButton(path);
  const card = button?.closest(".library-card");
  const active = document.activeElement;
  const hadFocus = $("#library-player").contains(active) || $("#library-playing").contains(active);
  stopReveal();
  holdView(() => {
    stop();
    unmount();
    media = item = view = undefined;
    revealAfterFullscreen = false;
    markPlayingCard();
  }, restore ? card : undefined);
  if (restore && card) {
    const { top, bottom } = card.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) card.scrollIntoView({ block: "center", behavior: "instant" });
  }
  // The panel takes the focus when the card is hidden: in the search field, Space would type.
  if (restore || hadFocus) (button || $("#tab-library")).focus({ preventScroll: true });
}

// ---- The file being played ----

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

export function showInlineFile(entry, selection) {
  media = entry.media;
  item = selection;
  const { signal } = entry.events;
  const audio = media.id === "pl-audio";
  $("#library-player").classList.toggle("library-audio-player", audio);
  $("#library-playing-title").textContent = entry.name;
  if (audio) loadCover(item.path, signal);
  for (const event of ["play", "pause", "ended", "timeupdate"]) {
    media.addEventListener(event, updateBar, { signal });
  }
  media.addEventListener("loadedmetadata", () => holdView(renderMetadata), { signal });
  renderMetadata();
}

export function markPlayingCard() {
  $(".library-play[aria-current]")?.removeAttribute("aria-current");
  findPlayButton(item?.path)?.setAttribute("aria-current", "true");
  pointToCard();
}

function pointToCard() {
  const section = $("#library-player");
  const card = $(".library-play[aria-current]")?.closest(".library-card");
  section.classList.toggle("pointing", Boolean(card));
  if (!card) return;
  const { left, width } = card.getBoundingClientRect();
  section.style.setProperty("--card-center", left + width / 2 - section.getBoundingClientRect().left + "px");
}

// Screen readers can announce a text again when it is only rewritten.
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function updateBar() {
  const bar = $("#library-playing");
  const hide = !media || watching();
  if (hide && bar.contains(document.activeElement)) media?.focus({ preventScroll: true });
  bar.hidden = hide;
  if (hide) return;
  const arrow = $("#pl-media").getBoundingClientRect().top < 0 ? "↑ " : "↓ ";
  setText($("#library-playing-time"), fmtTime(media.currentTime));
  setText($("#library-pause"), t(media.paused ? "play" : "player_pause"));
  setText($("#library-back"), arrow + t(media.id === "pl-audio" ? "player_back_audio" : "player_back"));
}

export function initInline(toggle, close) {
  $("#library-pause").onclick = toggle;
  $("#library-back").onclick = backToPlayer;
  $("#library-stop").onclick = close;
  $("#pl-cover").onerror = () => { $("#pl-cover").hidden = true; };
  window.addEventListener("scroll", updateView, { passive: true });
  window.addEventListener("resize", updateView);
  for (const event of ["pointerdown", "focusin"]) document.addEventListener(event, rememberUse);
  // A change elsewhere in the page, such as a banner above the tabs, must not move the view either.
  new ResizeObserver(() => {
    updateView();
    pointToCard();
  }).observe($(".page"));
  document.addEventListener("fullscreenchange", () => {
    updateView();
    if (document.fullscreenElement || !revealAfterFullscreen) return;
    revealAfterFullscreen = false;
    revealPlayer();
  });
  // The user takes over the scroll at once.
  for (const event of ["wheel", "touchmove"]) window.addEventListener(event, stopReveal, { passive: true });
  window.addEventListener("pointerdown", event => {
    if (event.target === document.documentElement) stopReveal();   // the scrollbar of the window
  });
  window.addEventListener("keydown", event => {
    if (SCROLL_KEYS.includes(event.key)) stopReveal();
  });
  onLangChange(() => {
    renderMetadata();
    updateBar();
  });
}
