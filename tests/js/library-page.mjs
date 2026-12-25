// A small page in memory for the Library tests: the real markup, a window that scrolls and a layout in
// one column. It knows only what the Library, player, file and tab modules use.
import { readFileSync } from "node:fs";

const VOID_TAGS = new Set(["br", "img", "input", "link", "meta", "path", "rect"]);
const GRID_TOP = 470;
const HEADER = { top: 28, height: 34 };
const LINK_PANEL = { top: 82, height: 260 };
const LINK_FIELD = { top: 101, height: 66 };
const LINK_OPTIONS = { top: 210, height: 60 };
const TABS = { top: 350, height: 34 };
const CONTROLS = { top: 400, height: 60 };
const STATUS_HEIGHT = 60;
const PLAYER_CONTROLS_HEIGHT = 250;
const MEDIA_HEIGHT = { "pl-video": 620, "pl-audio": 68 };
const PAGE_END = 60;

// The preview, or the error box, is between the link field and the options of the link. The answers are the replies
// of the server, by address.
export const page = {
  width: 1280, height: 720, scrollY: 0, bannerHeight: 0, previewHeight: 0, cardHeight: 330,
  files: [], answers: {}, detached: [],
};

const camel = name => name.replace(/-(.)/g, (_, letter) => letter.toUpperCase());
const kebab = name => name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());

class Events {
  listeners = [];

  addEventListener(type, listener, options) {
    const { signal, once, capture = options === true } = options ?? {};
    this.listeners.push({ type, listener, signal, once, capture });
  }

  dispatch(type, init = {}) {
    const event = {
      type, target: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; },
      ...init,
    };
    const path = [];
    for (let node = this; node; node = node.parentElement ?? (node === window ? null : node === document ? window : document)) path.push(node);
    for (const node of path.toReversed()) {
      node.notify(event, true);
      if (event.stopped) return;
    }
    for (const node of path) {
      node["on" + type]?.(event);
      node.notify(event, false);
    }
  }

  notify(event, capture) {
    for (const entry of [...this.listeners]) {
      if (entry.type !== event.type || entry.capture !== capture || entry.signal?.aborted) continue;
      if (entry.once) this.listeners.splice(this.listeners.indexOf(entry), 1);
      entry.listener(event);
    }
  }
}

class Element extends Events {
  attributes = new Map();
  nodes = [];
  parentElement = null;
  style = { setProperty() {} };

  constructor(tag) {
    super();
    this.tag = tag;
    this.dataset = new Proxy({}, {
      get: (_, name) => this.getAttribute("data-" + kebab(name)) ?? undefined,
      set: (_, name, value) => this.setAttribute("data-" + kebab(name), value) ?? true,
      ownKeys: () => [...this.attributes.keys()].filter(name => name.startsWith("data-")).map(name => camel(name.slice(5))),
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    });
    const names = () => (this.getAttribute("class") ?? "").split(" ").filter(Boolean);
    this.classList = {
      contains: name => names().includes(name),
      add: name => this.classList.toggle(name, true),
      remove: name => this.classList.toggle(name, false),
      toggle: (name, on = !names().includes(name)) => {
        this.setAttribute("class", [...names().filter(other => other !== name), ...(on ? [name] : [])].join(" "));
      },
    };
  }

  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  get id() { return this.getAttribute("id") ?? ""; }
  get className() { return this.getAttribute("class") ?? ""; }
  set className(value) { this.setAttribute("class", value); }
  get hidden() { return this.hasAttribute("hidden"); }
  set hidden(value) {
    if (value) {
      this.setAttribute("hidden", "");
    } else {
      this.removeAttribute("hidden");
    }
  }

  get children() { return this.nodes.filter(node => node instanceof Element); }
  get firstElementChild() { return this.children[0] ?? null; }
  get previousElementSibling() { return this.sibling(-1); }
  get nextElementSibling() { return this.sibling(1); }
  sibling(step) {
    const all = this.parentElement?.children ?? [];
    return all[all.indexOf(this) + step] ?? null;
  }

  get isConnected() { return document.contains(this); }
  contains(other) {
    for (let node = other; node; node = node.parentElement) if (node === this) return true;
    return false;
  }

  get textContent() { return this.nodes.map(node => node.textContent ?? node).join(""); }
  set textContent(value) { this.replaceChildren(String(value)); }
  set innerHTML(html) { this.replaceChildren(...parse(html)); }

  remove() {
    if (!this.parentElement) return;
    page.detached.push(this);
    if (this.contains(document.activeElement)) document.activeElement = document.body;
    const { nodes } = this.parentElement;
    nodes.splice(nodes.indexOf(this), 1);
    this.parentElement = null;
  }

  insertBefore(node, reference) {
    if (node instanceof Element) node.remove();
    const index = reference ? this.nodes.indexOf(reference) : this.nodes.length;
    this.nodes.splice(index, 0, node instanceof Element ? node : String(node));
    if (node instanceof Element) node.parentElement = this;
  }

  append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
  before(node) { this.parentElement.insertBefore(node, this); }
  after(node) { this.parentElement.insertBefore(node, this.nextElementSibling === node ? node.nextElementSibling : this.nextElementSibling); }
  replaceChildren(...nodes) {
    for (const child of this.children) child.remove();
    this.nodes = [];
    this.append(...nodes);
  }

  matches(selector) { return parseSelector(selector).some(path => matchesPath(this, path)); }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  focus() {
    if (!this.isConnected || this.closest("[hidden]") || document.activeElement === this) return;
    document.activeElement = this;
    this.dispatch("focusin");
  }
  select() {}
  click() { this.dispatch("click"); }
  get offsetHeight() { return place(this).height; }
  get scrollHeight() { return pageHeight(); }
  getClientRects() { return !this.isConnected || this.closest("[hidden]") ? [] : [this.getBoundingClientRect()]; }
  getBoundingClientRect() {
    const { top, height } = place(this);
    return { top: top - page.scrollY, bottom: top - page.scrollY + height, left: 0, width: page.width, height };
  }
  scrollIntoView({ block = "start" } = {}) {
    const { top, bottom, height } = this.getBoundingClientRect();
    if (block === "center") {
      window.scrollBy({ top: top - (page.height - height) / 2 });
    } else if (block === "start" || top < 0) {
      window.scrollBy({ top });
    } else if (bottom > page.height) {
      window.scrollBy({ top: bottom - page.height });
    }
  }

  // Dialogs and the menu
  get open() { return this.hasAttribute("open"); }
  showModal() { this.setAttribute("open", ""); }
  close() {
    if (!this.open) return;
    this.removeAttribute("open");
    this.dispatch("close");
  }
  popoverOpen = false;
  showPopover() { this.togglePopover("open"); }
  hidePopover() { if (this.popoverOpen) this.togglePopover("closed"); }
  togglePopover(newState) {
    this.dispatch("beforetoggle", { newState });
    this.popoverOpen = newState === "open";
    this.dispatch("toggle", { newState });
  }

  // Media elements
  get src() { return this.getAttribute("src") ?? ""; }
  set src(value) { this.setAttribute("src", value); }
  paused = true;
  currentTime = 0;
  duration = NaN;
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() { this.paused = true; }
  load() {}
}

// A selector is a list of paths, a path is a list of tests from the ancestor to the element.
const selectors = new Map();
function parseSelector(selector) {
  if (!selectors.has(selector)) {
    selectors.set(selector, selector.split(",").map(path => path.trim().split(/\s+/).map(parseCompound)));
  }
  return selectors.get(selector);
}

function parseCompound(compound) {
  const pieces = compound.match(/:not\(.+?\)|:[\w-]+|#[\w-]+|\.[\w-]+|\[[^\]]+\]|^[\w-]+/g).map(parsePiece);
  return element => pieces.every(isMatch => isMatch(element));
}

function parsePiece(piece) {
  if (piece.startsWith(":not(")) {
    const excluded = parseCompound(piece.slice(5, -1));
    return element => !excluded(element);
  }
  if (piece === ":popover-open") return element => element.popoverOpen;
  if (piece === ":focus") return element => document.activeElement === element;
  if (piece.startsWith(":")) return () => false;   // :hover
  if (piece.startsWith("#")) return element => element.id === piece.slice(1);
  if (piece.startsWith(".")) return element => element.classList.contains(piece.slice(1));
  if (!piece.startsWith("[")) return element => element.tag === piece;
  const [, name, value] = piece.match(/^\[([\w-]+)(?:="?([^"]*)"?)?\]$/);
  return element => (value === undefined ? element.hasAttribute(name) : element.getAttribute(name) === value);
}

function matchesPath(element, path) {
  if (!path.at(-1)(element)) return false;
  if (path.length === 1) return true;
  for (let node = element.parentElement; node; node = node.parentElement) if (matchesPath(node, path.slice(0, -1))) return true;
  return false;
}

function parse(html) {
  const root = new Element("root");
  let parent = root;
  for (const [, closing, tag, attributes, text] of html.matchAll(/<(\/?)([a-z][\w-]*)([^>]*)>|([^<]+)/gi)) {
    if (text) {
      parent.nodes.push(text);
    } else if (closing) {
      parent = parent.parentElement;
    } else {
      const element = new Element(tag.toLowerCase());
      for (const [, name, value = ""] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) element.setAttribute(name, value);
      parent.append(element);
      if (!VOID_TAGS.has(element.tag) && !attributes.endsWith("/")) parent = element;
    }
  }
  return root.nodes.map(node => {
    if (node instanceof Element) node.parentElement = null;
    return node;
  });
}

// ---- Layout: the link field, the controls, then each card and the player on a row of its own ----

function mediaHeight() {
  return Object.entries(MEDIA_HEIGHT).find(([id]) => !document.querySelector("#" + id).hidden)?.[1] ?? 0;
}

function rowHeight(row) {
  if (row.hidden) return 0;
  return row.id === "library-player" ? mediaHeight() + PLAYER_CONTROLS_HEIGHT : page.cardHeight;
}

const heightAboveTabs = () => page.bannerHeight + page.previewHeight;

// The message about the list takes no place when it is only for screen readers.
function gridTop() {
  const shown = libraryStatus.textContent && !libraryStatus.classList.contains("visually-hidden");
  return heightAboveTabs() + GRID_TOP + (shown ? STATUS_HEIGHT : 0);
}

function placeAboveCards(element) {
  if (element.closest("header")) return HEADER;
  if (element.closest(".banner")) return { top: HEADER.top + HEADER.height, height: page.bannerHeight };
  if (element.closest(".tabs")) return { ...TABS, top: heightAboveTabs() + TABS.top };
  if (element.id === "urls") return { ...LINK_FIELD, top: page.bannerHeight + LINK_FIELD.top };
  if (element.closest("#preview, #probe-err")) {
    return { top: page.bannerHeight + LINK_FIELD.top + LINK_FIELD.height, height: page.previewHeight };
  }
  if (element.matches(".panel")) {
    return { top: page.bannerHeight + LINK_PANEL.top, height: page.previewHeight + LINK_PANEL.height };
  }
  if (element.closest(".panel")) return { ...LINK_OPTIONS, top: heightAboveTabs() + LINK_OPTIONS.top };
  return { top: 0, height: 0 };
}

function place(element) {
  if (!element.isConnected || element.closest("[hidden]")) return { top: 0, height: 0 };
  if (element.matches(".page")) return { top: 0, height: pageHeight() };
  if (element.closest(".library-controls") || element.id === "library-clear") {
    return { top: heightAboveTabs() + CONTROLS.top, height: CONTROLS.height };
  }
  const row = element.closest(".library-card, #library-player");
  if (!row) return placeAboveCards(element);
  let top = gridTop();
  for (const other of row.parentElement.children) {
    if (other === row) break;
    top += rowHeight(other);
  }
  return { top, height: element.id === "pl-media" || element.tag === "video" || element.tag === "audio" ? mediaHeight() : rowHeight(row) };
}

function pageHeight() {
  const rows = document.querySelector("#library-cards").children;
  return gridTop() + rows.reduce((sum, row) => sum + rowHeight(row), 0) + PAGE_END;
}

function scrollTo(top) {
  page.scrollY = Math.min(Math.max(0, top), Math.max(0, pageHeight() - page.height));
}

// ---- The browser around the page ----

const markup = readFileSync(new URL("../../static/index.html", import.meta.url), "utf8");
globalThis.window = new class extends Events {
  get innerWidth() { return page.width; }
  get innerHeight() { return page.height; }
  get scrollY() { return page.scrollY; }
  scrollBy({ top }) { scrollTo(page.scrollY + top); }
  matchMedia() { return { matches: true }; }   // reduced motion: every scroll ends at once
}();
globalThis.addEventListener = (...listener) => window.addEventListener(...listener);
Object.defineProperty(globalThis, "innerHeight", { get: () => page.height });
globalThis.document = Object.assign(new Element("document"), {
  hidden: false, fullscreenElement: null, createElement: tag => new Element(tag),
  exitFullscreen: () => leaveFullscreen(),
});
document.append(...parse(markup.slice(markup.indexOf("<body>"), markup.indexOf("</body>")) + "</body>"));
const libraryStatus = document.querySelector("#library-status");
document.body = document.querySelector("body");
document.documentElement = document.body;
document.activeElement = document.body;
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
};
const resizeListeners = [];
globalThis.ResizeObserver = class {
  constructor(listener) { this.listener = listener; }
  observe() { resizeListeners.push(this.listener); }
};
globalThis.setInterval = () => 0;
globalThis.fetch = async (url, { body } = {}) => {
  if (!page.answers[url]) return { ok: url === "/api/library", status: 404, json: async () => page.files };
  const { status = 200, ...answer } = page.answers[url](body && JSON.parse(body));
  return { ok: status === 200, status, json: async () => answer };
};
const FRAME_MS = 16;
let frameCount = 0;
let frameCallbacks = [];
globalThis.requestAnimationFrame = callback => {
  frameCallbacks.push(callback);
  return callback;
};
globalThis.cancelAnimationFrame = callback => { frameCallbacks = frameCallbacks.filter(other => other !== callback); };

// ---- What a test does ----

export const find = selector => document.querySelector(selector);
export const player = () => find("#library-player");
export const card = path => find(`.library-play[data-play="${path}"]`).closest(".library-card");
export const topOf = element => element.getBoundingClientRect().top;
export const pathAbovePlayer = () => {
  let row = player().previousElementSibling;
  while (row?.hidden) row = row.previousElementSibling;
  return row?.querySelector(".library-play").dataset.play;
};

// The browser reports a scroll in the next frame, before the callbacks of that frame.
export function nextFrame() {
  window.dispatch("scroll");
  frameCount++;
  for (const callback of frameCallbacks.splice(0)) callback(frameCount * FRAME_MS);
}

// The user scrolls, in a frame of its own.
export function scrollPage(top) {
  nextFrame();
  scrollTo(top);
  nextFrame();
}

export function center(path) {
  const { top, bottom } = card(path).getBoundingClientRect();
  scrollPage(page.scrollY + (top + bottom - page.height) / 2);
}

export function choose(id, value) {
  const field = find("#" + id);
  field.value = value;
  field.dispatch("input");
  if (field.tag === "select") field.dispatch("change");
}

// A press with the pointer. click() alone is a press with the keyboard.
export function tap(element) {
  element.dispatch("pointerdown");
  element.focus();
  element.click();
}

export function resize(width, cardHeight) {
  Object.assign(page, { width, cardHeight });
  window.dispatch("resize");
}

function changeHeight(name, height) {
  page[name] = height;
  for (const listener of resizeListeners) listener();
}

export const showBanner = height => changeHeight("bannerHeight", height);
export const showPreview = height => changeHeight("previewHeight", height);

export const press = (element, key, shiftKey = false) => element.dispatch("keydown", { key, shiftKey });

export function openMenu(path) {
  card(path).querySelector(".library-menu").click();
  find("#file-menu").showPopover();
}

export function enterFullscreen() {
  document.fullscreenElement = find("#pl-media");
  document.dispatch("fullscreenchange");
}

export function leaveFullscreen() {
  document.fullscreenElement = null;
  window.dispatch("resize");
  document.dispatch("fullscreenchange");
}

// The file being played ends, or cannot be read.
export function finishFile(error = null) {
  const media = ["#pl-video", "#pl-audio"].map(find).find(element => !element.hidden);
  Object.assign(media, { ended: !error, error });
  media.dispatch(error ? "error" : "ended");
  Object.assign(media, { ended: false, error: null });
}
