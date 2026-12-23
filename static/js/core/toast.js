// Short notifications at the bottom of the page, and copy to clipboard.
import { $ } from "./dom.js";
import { t } from "../i18n/i18n.js";

let announcementTimer;

// Screen readers ignore everything outside an open modal dialog, so the live region moves into it.
export function announce(text) {
  const region = $("#announcements");
  const host = $("dialog[open]") || document.body;
  if (region.parentElement !== host) host.append(region);
  region.textContent = "";
  clearTimeout(announcementTimer);
  announcementTimer = setTimeout(() => { region.textContent = text; }, 100);
}

export function toast(text, isErr = false) {
  const el = $("#toast");
  el.textContent = text;
  announce(text);
  el.className = "toast show" + (isErr ? " err" : "");
  clearTimeout(el._h);
  el._h = setTimeout(() => el.className = "toast", 3200);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {   // older browsers / no clipboard permission: classic fallback keeps the line breaks
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) return prompt("", text);
  }
  toast(t("copied"));
}
