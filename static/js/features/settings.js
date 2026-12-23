// Settings tab: output folder, dependencies, automatic recovery, yt-dlp update.
import { api } from "../core/api.js";
import { $ } from "../core/dom.js";
import { esc } from "../core/format.js";
import { app } from "../core/state.js";
import { toast } from "../core/toast.js";
import { loc, onLangChange, t } from "../i18n/i18n.js";
import { browserName } from "./recovery-labels.js";
import { onStatus, refreshStatus, setStatus } from "./status.js";

function renderDeps() {
  const setup = app.setup, status = app.status;
  if (!setup) return;
  $("#deps").innerHTML = setup.tools.map(tool => `<div class="dep">
    <strong>${esc(tool.name)}</strong>
    <span class="st">${tool.installed
      ? `<span class="ok">✓ ${esc(t("installed"))}</span> · ${esc(tool.installed)}`
      : `<span class="ko">✗ ${esc(t("not_installed"))}</span> · ${esc(loc(tool.why))}`}</span>
    ${tool.installed ? "" : `<button class="btn small" data-install="${esc(tool.id)}">${esc(t("install"))}</button>`}
  </div>`).join("") + (status.impersonate === undefined ? ""
    : `<div class="dep"><strong>${esc(t("impersonate_dep"))}</strong>
    <span class="st">${status.impersonate ? `<span class="ok">✓ ${esc(t("installed"))}</span> · curl_cffi`
      : `<span class="ko">✗ ${esc(t("not_installed"))}</span> · ${esc(t("impersonate_why"))}`}</span></div>`);
}

function renderRecovery() {
  const status = app.status, r = status.recovery;
  if (!r) return;
  const sel = $("#cookies_browser");
  if (document.activeElement !== sel) {
    sel.innerHTML = [`<option value="auto">${esc(t("browser_auto"))}</option>`,
      ...(status.browsers || []).map(b => `<option value="${esc(b)}">${esc(browserName(b))}</option>`)].join("");
    sel.value = r.cookies_browser;
  }
  $("#auto_update").checked = r.auto_update;
  $("#auto_cookies").checked = r.auto_cookies;
  sel.disabled = !r.auto_cookies;
  $("#sites-known").textContent = t("sites_known", status.sites || 0);
  $("#btn-forget-sites").hidden = !status.sites;
}

async function saveRecovery(changes) {
  try {
    setStatus(await api("/api/config", changes));
    toast(t("saved"));
  }
  catch (e) { toast(e.message, true); }
}

async function updateYtdlp() {
  const btn = $("#btn-update");
  btn.disabled = true;
  btn.textContent = t("updating");
  $("#update-out").textContent = "";
  try {
    const r = await api("/api/update", {});
    const note = r.reloaded ? t("update_reloaded")
      : r.restart ? t("update_restart")
      : r.ok && !r.changed ? t("update_same") : "";
    $("#update-out").textContent = r.output + (note ? "\n\n" + note : "");
    refreshStatus();
  } catch (e) { $("#update-out").textContent = e.message; } finally {
    btn.disabled = false;
    btn.textContent = t("update_ytdlp");
  }
}

export function initSettings() {
  onStatus(renderDeps);
  onStatus(renderRecovery);
  onLangChange(renderDeps);
  onLangChange(renderRecovery);

  $("#btn-save-dir").onclick = async () => {
    try {
      await api("/api/config", { output_dir: $("#outdir").value });
      await refreshStatus();
      toast(t("folder_saved"));
    }
    catch (e) { toast(e.message, true); }
  };
  $("#btn-open-dir").onclick = () => api("/api/open", {}).catch(e => toast(e.message, true));
  $("#btn-update").onclick = updateYtdlp;
  $("#auto_update").onchange = e => saveRecovery({ auto_update: e.target.checked });
  $("#auto_cookies").onchange = e => saveRecovery({ auto_cookies: e.target.checked });
  $("#cookies_browser").onchange = e => saveRecovery({ cookies_browser: e.target.value });
  $("#btn-forget-sites").onclick = async () => {
    await api("/api/sites/clear", {}).catch(() => {});
    refreshStatus();
  };
}
