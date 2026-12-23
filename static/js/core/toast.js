// Short notifications at the bottom of the page, and copy to clipboard.
import { $ } from "./dom.js";
import { t } from "../i18n/i18n.js";

let announcementFrame;

export function announce(text) {
  const region = $("#announcements");
  region.textContent = "";
  cancelAnimationFrame(announcementFrame);
  announcementFrame = requestAnimationFrame(() => { region.textContent = text; });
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
