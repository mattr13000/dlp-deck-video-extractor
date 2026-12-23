// Link with the local server.
// The page keeps an EventSource open: the server stops 1 s after its last page closes, and pushes
// its health (version, code changed, update available). A new "started" means a new server: reload.
import { api } from "../core/api.js";
import { $, onClick } from "../core/dom.js";
import { esc } from "../core/format.js";
import { app } from "../core/state.js";
import { onLangChange, t } from "../i18n/i18n.js";

let server = null, srvFails = 0, srvOld = false, restarting = false;

export function connectServer() {
  const es = new EventSource("/api/events");
  es.addEventListener("health", e => {
    const h = JSON.parse(e.data);
    if (server && h.started !== server.started) {
      app.leaving = true;
      location.reload();
      return;
    }
    server = h;
    srvFails = 0;
    srvOld = false;
    restarting = false;
    renderServer();
  });
  es.onerror = () => {
    es.close();
    srvFails++;
    if (srvFails === 2)                       // a short cut (F5, restart) is not worth a banner
      fetch("/api/health").then(r => r.status === 404, () => false)   // answers without /api/health: older server
        .then(old => {
          srvOld = old;
          renderServer();
        });
    setTimeout(connectServer, srvFails === 1 ? 200 : 2000);
  };
}

function renderServer() {
  const down = srvFails >= 2, b = [];
  if (restarting) {
    b.push(`<div class="banner"><span>${esc(t("srv_restarting"))}</span></div>`);
  } else if (down && srvOld) {
    b.push(`<div class="banner"><span>⚠ ${esc(t("srv_old"))}</span></div>`);
  } else if (down) {
    b.push(`<div class="banner"><span>⚠ ${esc(t("srv_down"))}</span></div>`);
  } else if (server?.code_changed) {
    b.push(`<div class="banner"><span>⚠ ${esc(t("srv_code_changed"))}</span>
    <button class="btn small" data-restart>${esc(t("srv_restart"))}</button></div>`);
  }
  if (!down && server?.update?.available) b.push(`<div class="banner"><span>${esc(t("srv_update"))}</span>
    ${server.update.url ? `<a class="btn small" href="${esc(server.update.url)}" target="_blank" rel="noopener">`
      + `${esc(t("srv_update_link"))} ↗</a>` : ""}</div>`);
  $("#server-banners").innerHTML = b.join("");
  $("#srv-version").textContent = server ? t("srv_version", server.version) : "";
}

async function restartServer() {
  const h = await api("/api/health").catch(() => server);
  if (h?.busy && !confirm(t("srv_restart_busy"))) return;
  restarting = true;
  renderServer();
  api("/api/restart", {}).catch(() => {});
}

export function initServerLink() {
  onLangChange(renderServer);
  onClick("[data-restart]", restartServer);   // banner button and Settings › Server
}
