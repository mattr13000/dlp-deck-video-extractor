// Suggested file name field: only for a single analyzed link that is not a playlist.
import { $ } from "../core/dom.js";
import { app } from "../core/state.js";
import { urlsFromInput } from "./analysis.js";

function extFor() {
  if (app.mode === "video") return "." + $("#container").value;
  const f = $("#audio_format").value;
  return f === "best" ? ".(original)" : "." + f;
}

export function updateNameField() {
  const urls = urlsFromInput(), lp = app.lastProbe;
  const ok = lp && !lp.info.is_playlist && urls.length === 1 && urls[0] === lp.url && !$("#playlist").checked;
  $("#name-field").hidden = !ok;
  $("#ext-hint").textContent = extFor();
}

export function initFilename() {
  $("#playlist").onchange = updateNameField;
  $("#btn-reset-name").onclick = () => {
    if (app.lastProbe) $("#filename").value = app.lastProbe.info.suggested_name || "";
  };
}
