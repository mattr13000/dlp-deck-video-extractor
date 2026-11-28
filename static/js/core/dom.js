// DOM shortcuts.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// Click on any element (present or rendered later) matching selector: fn(element, event).
export function onClick(selector, fn) {
  document.addEventListener("click", e => {
    const el = e.target.closest(selector);
    if (el) fn(el, e);
  });
}
