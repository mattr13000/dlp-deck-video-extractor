// Static HTML board of the tickets: one column per status, a card per ticket, the full plan in a dialog.
// The page embeds its data and needs no server or network. Regenerate it to refresh.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { logEvent } from './events.mjs';
import { LOCAL, writeFileAtomic } from './project.mjs';
import { loadAll, STATUSES } from './tickets.mjs';

export const BOARD = path.join(LOCAL, 'tickets.html');

const NOTE_LABELS = { reason: 'Reason', evidence: 'Evidence', accepted: 'Accepted', reopenWhen: 'Reopen when' };

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

// Status notes from the history, latest first, so the dialog shows why a ticket is where it is.
function notesOf(state) {
  return state.history.toReversed().flatMap((entry) => Object.entries(NOTE_LABELS)
    .filter(([key]) => entry[key])
    .map(([key, label]) => ({ time: entry.time, to: entry.to, label, text: entry[key] })));
}

export function boardHtml(config, tickets, generated = new Date()) {
  const data = tickets.map(({ state, text }) => ({
    id: state.id, title: state.title, status: state.status, updated: state.updated,
    holder: state.holder ? `${state.holder.branch} @ ${path.basename(state.holder.worktree)}` : null,
    notes: notesOf(state), text,
  }));
  // Escaping < keeps ticket text from closing the script element.
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const title = `${escapeHtml(config.name ?? 'Project')} tickets`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root { color-scheme: light dark; --bg: #f6f6f4; --card: #fff; --line: #ddd; --muted: #666; }
@media (prefers-color-scheme: dark) { :root { --bg: #1b1b1d; --card: #26262a; --line: #3a3a40; --muted: #9a9aa2; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 16px; font: 14px/1.45 system-ui, sans-serif; background: var(--bg); }
header { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; margin-bottom: 12px; }
h1 { font-size: 18px; margin: 0; }
.muted { color: var(--muted); font-size: 12px; }
.board { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; align-items: start; }
.column h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; margin: 0 0 8px; display: flex; gap: 6px; align-items: center; }
.dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
.card { display: block; width: 100%; text-align: left; font: inherit; color: inherit; background: var(--card);
  border: 1px solid var(--line); border-left: 4px solid var(--status); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; cursor: pointer; }
.card:hover, .card:focus-visible { border-color: var(--status); outline: none; }
.card .id { color: var(--muted); font-size: 12px; }
.card .holder { color: var(--muted); font-size: 11px; margin-top: 4px; }
[data-status="todo"] { --status: #8a8f98; } [data-status="in-progress"] { --status: #2f7fd8; }
[data-status="blocked"] { --status: #d0453a; } [data-status="verified"] { --status: #c58a10; }
[data-status="done"] { --status: #2f9a5a; } [data-status="dropped"] { --status: #8a6fb0; }
.dot, .badge { background: var(--status); }
.badge { color: #fff; border-radius: 10px; padding: 1px 8px; font-size: 12px; }
dialog { width: min(760px, 94vw); max-height: 88vh; border: 1px solid var(--line); border-radius: 8px; padding: 0; background: var(--card); color: inherit; }
dialog::backdrop { background: rgb(0 0 0 / .45); }
.sheet { padding: 16px 20px 20px; }
.sheet header { justify-content: space-between; flex-wrap: nowrap; }
.sheet h1 { font-size: 17px; }
.close { font: inherit; background: none; border: 1px solid var(--line); border-radius: 4px; color: inherit; cursor: pointer; padding: 2px 8px; }
.notes { margin: 0 0 12px; padding: 8px 12px; border-left: 3px solid var(--line); }
.notes p { margin: 2px 0; }
.plan h2 { font-size: 15px; margin: 16px 0 6px; } .plan h3 { font-size: 14px; margin: 12px 0 4px; }
.plan ul { padding-left: 20px; margin: 4px 0; } .plan li.box { list-style: none; margin-left: -18px; } .plan p { margin: 6px 0; }
.plan code { background: rgb(127 127 127 / .15); padding: 0 4px; border-radius: 3px; }
</style>
</head>
<body>
<header><h1>${title}</h1><span class="muted">Generated ${escapeHtml(generated.toLocaleString('en-GB'))}. Rerun "tickets board" to refresh.</span></header>
<main class="board" id="board"></main>
<dialog id="dialog"><div class="sheet" id="sheet"></div></dialog>
<script type="application/json" id="data">${json}</script>
<script>
const STATUSES = ${JSON.stringify(STATUSES)};
const tickets = JSON.parse(document.getElementById('data').textContent);
const escape = (text) => String(text).replace(/[&<>"']/g, (character) => '&#' + character.charCodeAt(0) + ';');
const inline = (text) => escape(text).replace(/\`([^\`]+)\`/g, '<code>$1</code>').replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');

// Headings, bullet lists and paragraphs: enough for ticket plans. Everything is escaped first.
function render(markdown) {
  const html = [];
  let list = false;
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) { html.push('<p>' + paragraph.map(inline).join(' ') + '</p>'); paragraph = []; }
    if (list) { html.push('</ul>'); list = false; }
  };
  for (const line of markdown.split(/\\r?\\n/)) {
    const heading = line.match(/^(#{1,4})\\s+(.*)$/);
    const bullet = line.match(/^\\s*[-*]\\s+(.*)$/);
    if (heading) {
      flush();
      const level = Math.min(heading[1].length + 1, 3);
      html.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>');
    } else if (bullet && (/^[^:]+:$/.test(bullet[1].trim()) || /^\\[[ xX]\\]$/.test(bullet[1].trim()))) {
      continue; // An unfilled template field such as "- Scope:" or an empty checklist box.
    } else if (bullet) {
      if (paragraph.length) flush();
      if (!list) { html.push('<ul>'); list = true; }
      const box = bullet[1].match(/^\\[([ xX])\\]\\s*(.*)$/);
      html.push(box
        ? '<li class="box">' + (box[1] === ' ' ? '&#9744; ' : '&#9745; ') + inline(box[2]) + '</li>'
        : '<li>' + inline(bullet[1]) + '</li>');
    } else if (line.trim()) {
      if (list) { html.push('</ul>'); list = false; }
      paragraph.push(line.trim());
    } else {
      flush();
    }
  }
  flush();
  return html.join('');
}

const board = document.getElementById('board');
for (const status of STATUSES) {
  const own = tickets.filter((ticket) => ticket.status === status);
  const column = document.createElement('section');
  column.className = 'column';
  column.innerHTML = '<h2 data-status="' + status + '"><span class="dot"></span>' + status + ' <span class="muted">' + own.length + '</span></h2>' +
    own.map((ticket) => '<button class="card" data-status="' + status + '" data-id="' + escape(ticket.id) + '">' +
      '<div class="id">' + escape(ticket.id) + '</div><div>' + escape(ticket.title) + '</div>' +
      (ticket.holder ? '<div class="holder">' + escape(ticket.holder) + '</div>' : '') + '</button>').join('');
  board.append(column);
}

const dialog = document.getElementById('dialog');
function open(id) {
  const ticket = tickets.find((candidate) => candidate.id === id);
  if (!ticket) return;
  const plan = ticket.text.replace(/^#\\s.*\\r?\\n/, '');
  const notes = ticket.notes.map((note) => '<p><strong>' + escape(note.label) + '</strong> (' + escape(note.to) + ', ' +
    escape(note.time.slice(0, 10)) + '): ' + inline(note.text) + '</p>').join('');
  document.getElementById('sheet').innerHTML =
    '<header><h1>' + escape(ticket.id) + ' ' + escape(ticket.title) + '</h1><button class="close" autofocus>Close</button></header>' +
    '<p><span class="badge" data-status="' + ticket.status + '">' + ticket.status + '</span> ' +
    '<span class="muted">Updated ' + escape(ticket.updated.slice(0, 10)) + (ticket.holder ? ' · held by ' + escape(ticket.holder) : '') + '</span></p>' +
    (notes ? '<div class="notes">' + notes + '</div>' : '') + '<div class="plan">' + render(plan) + '</div>';
  dialog.querySelector('.close').onclick = () => dialog.close();
  history.replaceState(null, '', '#' + id);
  dialog.showModal();
}
board.addEventListener('click', (event) => { const card = event.target.closest('.card'); if (card) open(card.dataset.id); });
dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => history.replaceState(null, '', location.pathname));
if (location.hash) open(decodeURIComponent(location.hash.slice(1)));
</script>
</body>
</html>
`;
}

export function writeBoard(config) {
  const tickets = loadAll(config);
  fs.mkdirSync(LOCAL, { recursive: true });
  writeFileAtomic(BOARD, boardHtml(config, tickets));
  logEvent('tickets.board', { count: tickets.length });
  return { file: BOARD, count: tickets.length };
}

// Open a file with the system's default application, without waiting for it.
export function openFile(file) {
  const [command, args] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c', 'start', '""', `"${file}"`]]
    : process.platform === 'darwin' ? ['open', [file]] : ['xdg-open', [file]];
  spawn(command, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: process.platform === 'win32' }).unref();
}
