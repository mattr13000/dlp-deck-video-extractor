// Activate application tabs with the pointer or keyboard.
import { $, $$ } from "../core/dom.js";
import { refreshHistory } from "./history.js";
import { refreshLibrary } from "./library.js";
import { refreshPlaylists } from "./playlists.js";
import { stopLibraryPlayer } from "./player.js";
import { refreshStatus } from "./status.js";

const TABS = ["queue", "history", "library", "playlists", "settings"];

export function tabForKey(name, key) {
  const index = TABS.indexOf(name);
  if (key === "Home") return TABS[0];
  if (key === "End") return TABS.at(-1);
  if (key === "ArrowLeft") return TABS[(index - 1 + TABS.length) % TABS.length];
  if (key === "ArrowRight") return TABS[(index + 1) % TABS.length];
}

export function showTab(name) {
  if (!TABS.includes(name)) return;
  const focusInTabs = $(".tabs").contains(document.activeElement);
  $$(".tabs button").forEach(b => {
    const selected = b.dataset.tab === name;
    b.classList.toggle("on", selected);
    b.setAttribute("aria-selected", String(selected));
    b.tabIndex = selected ? 0 : -1;
  });
  if (name !== "library") stopLibraryPlayer();
  for (const tab of TABS) $("#tab-" + tab).hidden = tab !== name;
  if (focusInTabs) $("#select-" + name).focus();
  if (name === "history") refreshHistory();
  if (name === "library") refreshLibrary();
  if (name === "playlists") refreshPlaylists();
  if (name === "settings") refreshStatus();
}

export function initTabs() {
  $$(".tabs button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $(".tabs").addEventListener("keydown", event => {
    const next = tabForKey(event.target.dataset.tab, event.key);
    if (!next || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    showTab(next);
  });
}
