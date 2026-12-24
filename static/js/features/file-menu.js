// One shared menu of file actions, opened by the options button of a Library card.
import { $, $$, onClick } from "../core/dom.js";
import { fileUrl } from "../core/format.js";
import { openDelete, openRename, reveal } from "./files.js";
import { openEditor } from "./playlists.js";

const MARGIN = 6;
let opener;
let openerTop;

export function itemForKey(index, count, key) {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowUp") return (index - 1 + count) % count;
}

// Beside the button, on the side of the window that has more room.
function place(menu) {
  const box = opener.getBoundingClientRect();
  openerTop = box.top;
  const below = box.top < innerHeight / 2;
  menu.style.top = below ? box.bottom + MARGIN + "px" : "auto";
  menu.style.bottom = below ? "auto" : innerHeight - box.top + MARGIN + "px";
  menu.style.right = Math.max(MARGIN, document.documentElement.clientWidth - box.right) + "px";
}

function run(event) {
  const command = event.target.closest("[data-command]")?.dataset.command;
  if (!command) return;
  const path = opener.dataset.fileMenu;
  $("#file-menu").hidePopover();
  // A refresh may have replaced the card while the menu was open.
  const button = opener.isConnected ? opener : $$("[data-file-menu]").find(el => el.dataset.fileMenu === path);
  if (!button || command === "save") return;
  const actions = { rename: openRename, reveal, delete: openDelete,
    playlist: (from, file) => openEditor(from, "add", file) };
  actions[command](button, path);
}

function navigate(event) {
  if (event.key === "Tab") {
    $("#file-menu").hidePopover();
    return;
  }
  const items = $$("#file-menu [role=menuitem]");
  const next = itemForKey(items.indexOf(document.activeElement), items.length, event.key);
  if (next === undefined) return;
  event.preventDefault();
  items[next].focus();
}

export function initFileMenu() {
  const menu = $("#file-menu");
  onClick("[data-file-menu]", button => { opener = button; });
  menu.addEventListener("beforetoggle", event => {
    if (event.newState !== "open") return;
    $("[data-command=save]", menu).href = fileUrl(opener.dataset.fileMenu, true);
    place(menu);
  });
  menu.addEventListener("toggle", event => {
    if (event.newState === "open") $("[role=menuitem]", menu).focus({ preventScroll: true });
  });
  menu.addEventListener("click", run);
  menu.addEventListener("keydown", navigate);
  addEventListener("resize", () => menu.hidePopover());
  addEventListener("scroll", () => {
    // During playback the page also scrolls to keep the cards in place. The menu is then still beside its button.
    if (opener && Math.abs(opener.getBoundingClientRect().top - openerTop) > 1) menu.hidePopover();
  });
}
