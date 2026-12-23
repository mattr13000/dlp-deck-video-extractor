// Download and Library preferences remembered in localStorage.
import { $, $$ } from "../core/dom.js";
import { app } from "../core/state.js";
import { LIBRARY_FILTERS, LIBRARY_SORTS } from "./library-filter.js";

export function libraryPrefs(stored) {
  const sort = stored?.library_sort;
  const filter = stored?.library_filter;
  return {
    sort: LIBRARY_SORTS.includes(sort) ? sort : "newest",
    filter: LIBRARY_FILTERS.includes(filter) ? filter : "all",
  };
}

export const REPEAT_MODES = ["off", "all", "one"];
export const playbackPrefs = { automatic: true, shuffle: false, repeat: "off" };

const PREFS_KEY = "dlp-deck.prefs";
const FIELDS = ["quality", "container", "audio_format", "audio_quality"];

export function savePrefs() {
  const prefs = { mode: app.mode };
  for (const id of FIELDS) prefs[id] = $("#" + id).value;
  prefs.library_sort = $("#library-sort").value;
  prefs.library_filter = $("#library-filter").value;
  prefs.player_auto = playbackPrefs.automatic;
  prefs.player_shuffle = playbackPrefs.shuffle;
  prefs.player_repeat = playbackPrefs.repeat;
  prefs.embed_thumbnail = $("#embed_thumbnail").checked;
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
}

export function loadPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}"); } catch {}
  p ??= {};
  playbackPrefs.automatic = typeof p.player_auto === "boolean" ? p.player_auto : true;
  playbackPrefs.shuffle = typeof p.player_shuffle === "boolean" ? p.player_shuffle : false;
  playbackPrefs.repeat = REPEAT_MODES.includes(p.player_repeat) ? p.player_repeat : "off";
  const library = libraryPrefs(p);
  $("#library-sort").value = library.sort;
  $("#library-filter").value = library.filter;
  for (const id of FIELDS) if (p[id]) $("#" + id).value = p[id];
  if (typeof p.embed_thumbnail === "boolean") $("#embed_thumbnail").checked = p.embed_thumbnail;
  setMode(p.mode || "video");
}

// Video / Audio switch: shows the matching option fields
export function setMode(m) {
  app.mode = m;
  $$("#mode button").forEach(b => {
    const selected = b.dataset.v === m;
    b.classList.toggle("on", selected);
    b.setAttribute("aria-pressed", String(selected));
  });
  $$(".vid").forEach(e => e.hidden = m !== "video");
  $$(".aud").forEach(e => e.hidden = m !== "audio");
}

// Settings saved before the rename (extracteur.*) are carried over once
export function migrateOldSettings() {
  try {
    for (const k of ["lang", "prefs"]) {
      const old = localStorage.getItem("extracteur." + k);
      if (old !== null && localStorage.getItem("dlp-deck." + k) === null) localStorage.setItem("dlp-deck." + k, old);
    }
  } catch {}
}
