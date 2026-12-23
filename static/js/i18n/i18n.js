// UI language: t() lookups, data-i18n attributes, and the EN/FR switch.
// Order of choice: saved choice > OS language (from the server) > browser language > English.
import { $$ } from "../core/dom.js";
import en from "./en.js";
import fr from "./fr.js";

export const I18N = { en, fr };
const LANG_KEY = "dlp-deck.lang";
export let lang = "en";
const listeners = [];

export function t(key, ...args) {
  const v = key.split(".").reduce((o, k) => o?.[k], I18N[lang])
    ?? key.split(".").reduce((o, k) => o?.[k], I18N.en) ?? key;
  return typeof v === "function" ? v(...args) : v;
}
// {en, fr} values coming from the server (installers.json)
export const loc = v => (v && typeof v === "object") ? (v[lang] ?? v.en ?? "") : (v ?? "");

export function storedLang() { try { return localStorage.getItem(LANG_KEY); } catch { return null; } }
export function pickLang(osLang) {
  const cand = [storedLang(), osLang, ...(navigator.languages || [navigator.language])];
  for (const c of cand) {
    const l = (c || "").slice(0, 2).toLowerCase();
    if (I18N[l]) return l;
  }
  return "en";
}

// fn() runs after every language change, to re-render what was built with t()
export function onLangChange(fn) { listeners.push(fn); }

export function setLang(l, persist = false) {
  lang = I18N[l] ? l : "en";
  if (persist) { try { localStorage.setItem(LANG_KEY, lang); } catch {} }
  document.documentElement.lang = lang;
  $$("[data-i18n]").forEach(el => el.textContent = t(el.dataset.i18n));
  $$("[data-i18n-placeholder]").forEach(el => el.placeholder = t(el.dataset.i18nPlaceholder));
  $$("[data-i18n-label]").forEach(el => el.setAttribute("aria-label", t(el.dataset.i18nLabel)));
  $$("[data-i18n-title]").forEach(el => el.title = t(el.dataset.i18nTitle));
  $$(".langs button").forEach(b => {
    const selected = b.dataset.lang === lang;
    b.classList.toggle("on", selected);
    b.setAttribute("aria-pressed", String(selected));
  });
  listeners.forEach(fn => fn());
}

export function initLangSwitch() {
  $$(".langs button").forEach(b => b.onclick = () => setLang(b.dataset.lang, true));
}
