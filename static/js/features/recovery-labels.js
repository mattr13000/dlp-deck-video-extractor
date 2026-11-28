// How the automatic recovery is shown: fix names, what is being tried, error classes.
import { esc } from "../core/format.js";
import { t } from "../i18n/i18n.js";

const BROWSER_NAMES = { firefox: "Firefox", chrome: "Chrome", chromium: "Chromium", edge: "Edge", brave: "Brave",
  opera: "Opera", vivaldi: "Vivaldi", safari: "Safari", whale: "Whale" };
export const browserName = b => BROWSER_NAMES[b] || b;

// "impersonate", "cookies:firefox", "generic" -> readable label
function stepLabel(step) {
  const [name, arg] = step.split(":");
  return name === "cookies" ? t("step.cookies", browserName(arg)) : t("step." + name);
}
export const stepsText = steps => steps?.length ? steps.map(stepLabel).join(" + ") : t("plain");

// job.recovery (fix in progress) -> sentence
export function recoveryText(r) {
  if (r.action === "wait") return t(r.cls === "rate_limited" ? "recovery.rate_wait" : "recovery.wait", r.seconds);
  return r.action === "cookies" ? t("recovery.cookies", browserName(r.browser)) : t("recovery." + r.action);
}

export function errorClassHtml(cls, status, raw) {
  return `<div class="err">${esc(t("err_class." + cls))}${status ? ` (${esc(t("http", status))})` : ""}</div>`
    + (raw ? `<div class="err-detail">${esc(raw)}</div>` : "");
}
