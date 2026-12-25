// Show the shared player inside the Library page: open it under a card, keep in place what the user
// looks at while the page changes around it, and lead back to the video when it is off screen.
import { $, $$ } from "../core/dom.js";
import { fmtTime } from "../core/format.js";
import { lang, onLangChange, t } from "../i18n/i18n.js";
import { arrangeCards } from "./library.js";

const UNWATCHED_SHARE = 0.15;   // with less of the video on screen, the user is looking at something else
const REVEAL_DURATION_MS = 400;
const PAGE_KEYS = ["PageUp", "PageDown"];
const LINE_KEYS = ["ArrowUp", "ArrowDown", "Home", "End"];
// These elements use the line keys themselves, for the volume, the position in the file, the caret or the choice.
const LINE_KEY_USERS = "audio, textarea, input[type=text], input[type=range], select";
// All that the user can operate above the cards. The rest is background, even a title or a message.
const CONTROLS = "a, button, input, label, select, textarea";

let media;
let item;
let view;                      // what was on screen at the last measure, to put it back when the page changes size
let usedControl;               // the control above the cards that the user has used last, see rememberUse
let usedInThisFrame = false;   // the browser may still scroll to that control by itself
let focusAtWindowBlur;
let changing = false;          // the page is changing: it can move the focus too
let restingY = 0;              // where the page is when the user has not scrolled, unknown after a full screen
let revealFrame;               // set while the page scrolls to the player
let revealAfterFullscreen = false;

export function inlineOpen() {
  return !$("#library-player").hidden;
}

export function playingPath() {
  return item?.path;
}

// ---- What stays in place and when the page goes to the player: the one rule, without the page ----

// Every change of the page during playback follows this rule. "keep" lists what stays in place, the most
// important first: when the change removes the first choice, the next one stays.
// - asked: the user has pressed a card, Close, or Next or Previous under the video.
// - control: a control above the cards is in use, see rememberUse.
// - player: the user is watching.
// - view: what the user is looking at. A page at the very top does not move, so that a link preview or a
//   banner appears in front of the user.
// The page goes to the player of a new file when the user asked for it, or is watching with no control in use.
export function decideView({ asked, controlInUse, watching, atTop, newFile }) {
  const keep = [asked && "asked", controlInUse && "control", watching && "player", !atTop && "view"].filter(Boolean);
  return { keep, reveal: Boolean(newFile) && (keep[0] === "asked" || keep[0] === "player") };
}

// How far the user has scrolled from the place where the page was. The browser itself moves a page that has
// become too short.
export function measureUserScroll(restingY, scrollY, maximumY) {
  const shortened = scrollY < restingY && scrollY > maximumY - 1;
  return shortened ? 0 : scrollY - restingY;
}

// ---- Placement and scroll distances, without the page ----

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

function isRendered(element) {
  return element.getClientRects().length > 0;
}

function isAboveCards(element) {
  const grid = $("#library-cards");
  return $(".page").contains(element) && !element.contains(grid) && !grid.contains(element);
}

function isBackground(element) {
  return element.contains($("#library-cards")) || (isAboveCards(element) && !element.closest(CONTROLS));
}

// A control above the cards is in use once the user has pressed it, focused it or typed in it, until the
// user scrolls or goes elsewhere. The focus alone does not tell: a resize handle does not take it, and a
// field keeps it after a scroll.
function rememberUse({ type, target }) {
  const windowIsBack = type === "focusin" && target === focusAtWindowBlur;
  focusAtWindowBlur = undefined;
  // A press on the background, or a text selection that ends there, neither starts nor ends a use.
  if (changing || windowIsBack || isBackground(target)) return;
  settleView();   // a change before this use follows the previous one
  usedControl = isAboveCards(target) ? target : undefined;
  if (usedControl) {
    stopReveal();
    usedInThisFrame = true;
    requestAnimationFrame(() => { usedInThisFrame = false; });
  }
  measureView();
  updateBar();
}

// A button can disappear once pressed, such as Retry in the error box or Clear in the Library: the control
// that gets the focus, or else the link field, takes its place.
function findUsedControl() {
  if (usedControl && !isRendered(usedControl)) {
    usedControl = [document.activeElement, $("#urls")].find(element => isAboveCards(element) && isRendered(element));
  }
  return usedControl;
}

function measureSize() {
  return [window.innerWidth, window.innerHeight, $(".page").offsetHeight].join("x");
}

// Where the user is, and the elements of each choice of the rule. The link field and the search controls
// come before the cards, from the middle of the window outwards.
function measureView() {
  if (!media || document.fullscreenElement) return;
  const control = findUsedControl();
  const middle = window.innerHeight / 2;
  const distanceToMiddle = ({ top, bottom }) => Math.abs((top + bottom) / 2 - middle);
  const cards = $$(".library-card:not([hidden])").map(measure).filter(isOnScreen)
    .sort((a, b) => distanceToMiddle(a) - distanceToMiddle(b));
  view = {
    size: measureSize(),
    user: {
      controlInUse: Boolean(control) && isOnScreen(measure(control)),
      watching: watching(),
      atTop: window.scrollY < 1,
    },
    anchors: {
      control: control ? [control, $("#urls")].map(measure) : [],
      player: [measure($("#library-player"))],
      view: [...[$("#urls"), $(".library-controls")].map(measure).filter(isOnScreen), ...cards],
    },
  };
}

function putBack(anchors, userShift = 0) {
  const anchor = anchors.find(({ element }) => isRendered(element));
  if (anchor) {
    // The browser drops the fraction of a scroll: round it, or the page drifts after several changes.
    const shift = Math.round(anchor.element.getBoundingClientRect().top - anchor.top + userShift);
    if (shift) window.scrollBy({ top: shift, behavior: "instant" });
  }
  restingY = window.scrollY;
}

// The browser reports a new size once the page has already moved, so the anchors come from the last measure.
// The height of the page is a part of the size: a preview above the tabs can appear just before any call.
function settleView() {
  if (!media) return;
  if (document.fullscreenElement) {
    if (view) view.size = "";   // the page can change out of sight: put it back when it returns
    restingY = undefined;
    return;
  }
  const { scrollY } = window;
  const maximumY = document.documentElement.scrollHeight - window.innerHeight;
  const userShift = usedInThisFrame ? 0 : measureUserScroll(restingY ?? scrollY, scrollY, maximumY);
  if (userShift) {
    usedControl = undefined;
    if (view) view.user.controlInUse = false;
  }
  restingY = scrollY;
  if (view && !revealFrame && view.size !== measureSize()) {
    putBack(decideView(view.user).keep.flatMap(choice => view.anchors[choice]), userShift);
  }
}

// Called after every scroll, resize, use of a control and change of full screen.
function updateView() {
  settleView();
  measureView();
  updateBar();
}

// Change the page by the rule. "asked" is the element that the user has asked for.
export function holdView(change, { asked, newFile } = {}) {
  updateView();
  const holds = Boolean(media) && !document.fullscreenElement;
  const { keep, reveal } = decideView({
    asked: Boolean(asked), newFile, ...(holds ? view.user : { watching: watching() }),
  });
  const choices = { ...view?.anchors, asked: asked ? [measure(asked)].filter(isOnScreen) : [] };
  const anchors = holds ? keep.flatMap(choice => choices[choice]) : [];
  const focus = document.activeElement;
  const hadPlayerFocus = $("#library-player").contains(focus);
  const outerChange = changing;
  changing = true;
  try {
    change();
  } finally {
    changing = outerChange;
  }
  if (hadPlayerFocus && media && document.activeElement === document.body) focusPlayback(media);
  putBack(anchors);
  if (holds) view = undefined;   // the page is in place: only measure it again
  updateView();
  if (reveal) revealPlayer();
}

// ---- Scroll to the player ----

function scrollToPlayer(share) {
  const box = $("#library-player").getBoundingClientRect();
  const distance = distanceToReveal(box, window.innerHeight, media.id === "pl-audio");
  window.scrollBy({ top: distance * share, behavior: "instant" });
  restingY = window.scrollY;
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

function scrollsPage({ key, shiftKey, target, defaultPrevented }) {
  if (shiftKey || defaultPrevented) return false;
  return PAGE_KEYS.includes(key) || (LINE_KEYS.includes(key) && !target.closest(LINE_KEY_USERS));
}

function stopReveal() {
  if (!revealFrame) return;
  cancelAnimationFrame(revealFrame);
  revealFrame = undefined;
  updateView();
}

function backToPlayer() {
  revealPlayer();
  focusPlayback(media);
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
  }, { asked: card, newFile: true });
}

// Start another file of the queue. The buttons under the video can be on screen without it: a user who
// presses one is with the player.
export function followInline(start, button) {
  const pressed = Boolean(button) && isOnScreen(measure(button));
  holdView(() => {
    start();
    arrangeCards();
  }, { asked: pressed ? $("#library-player") : undefined, newFile: true });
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
  }, { asked: restore ? card : undefined });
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

// Leave the audio controls free to handle their own arrow keys when the user tabs into them.
export function focusPlayback(element) {
  const target = element.id === "pl-audio" ? $("#pl-media") : element;
  target.focus({ preventScroll: true });
}

function updateBar() {
  const bar = $("#library-playing");
  const hide = !media || watching();
  if (hide && media && bar.contains(document.activeElement)) focusPlayback(media);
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
  // Before the listeners of the control itself, so that they find it in use.
  for (const event of ["pointerdown", "focusin", "input", "click"]) document.addEventListener(event, rememberUse, true);
  window.addEventListener("blur", () => { focusAtWindowBlur = document.activeElement; });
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
    if (scrollsPage(event)) stopReveal();
  });
  onLangChange(() => {
    renderMetadata();
    updateBar();
  });
}
