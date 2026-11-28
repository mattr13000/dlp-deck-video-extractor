// Queue / History / Settings tabs.
import { $, $$ } from "../core/dom.js";
import { refreshHistory } from "./history.js";
import { refreshStatus } from "./status.js";

const TABS = ["queue", "history", "settings"];

export function showTab(name) {
  $$(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === name));
  for (const tab of TABS) $("#tab-" + tab).hidden = tab !== name;
  if (name === "history") refreshHistory();
  if (name === "settings") refreshStatus();
}

export function initTabs() {
  $$(".tabs button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
}
