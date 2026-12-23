// Download preferences (mode, quality, formats, cover), remembered in localStorage.
import { $, $$ } from "../core/dom.js";
import { app } from "../core/state.js";

const PREFS_KEY = "dlp-deck.prefs";
const FIELDS = ["quality", "container", "audio_format", "audio_quality"];

export function savePrefs() {
  const prefs = { mode: app.mode };
  for (const id of FIELDS) prefs[id] = $("#" + id).value;
  prefs.embed_thumbnail = $("#embed_thumbnail").checked;
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
}

export function loadPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}"); } catch {}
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
