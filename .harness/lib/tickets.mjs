// Local tickets shared by every worktree of a repository, stored in the Git common directory.
// ID.json holds progress state and changes only through these functions, so every change is logged.
// ID.md holds the plan (user view, dependencies, affected files, brief) and is edited freely by agents.
import fs from 'node:fs';
import path from 'node:path';

import { logEvent } from './events.mjs';
import { currentPlace, git, isLiveWorktree, samePath, sharedDirectory } from './git.mjs';
import { orchestrationSettings } from './orchestration.mjs';
import { ROOT, writeFileAtomic } from './project.mjs';

export const STATUSES = ['todo', 'in-progress', 'blocked', 'verified', 'done', 'dropped'];
const CLOSED = new Set(['done', 'dropped']);
const HELD = new Set(['in-progress', 'blocked']);
const READY_DEPENDENCY = new Set(['verified', 'done']);
const REQUIRED_NOTES = {
  blocked: ['reason'],
  verified: ['evidence'],
  done: ['accepted'],
  dropped: ['accepted', 'reason', 'reopenWhen'],
};
const NOTE_FLAGS = { reason: '--reason', evidence: '--evidence', accepted: '--accepted', reopenWhen: '--reopen-when' };
const LOCK_STALE_MS = 30000;
const LOCK_WAIT_MS = 5000;

function ticketsDirectory() {
  const shared = sharedDirectory();
  if (!shared) {
    throw new Error('Tickets need Git. Initialize Git first, with user approval.');
  }
  const directory = path.join(shared, 'tickets');
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

function ticketPrefix(config) {
  if (typeof config.prefix !== 'string' || !/^[A-Z][A-Z0-9]*$/.test(config.prefix)) {
    throw new Error('Set an uppercase ticket prefix in .harness/project.json, for example "APP".');
  }
  return config.prefix;
}

function normalizeId(config, value) {
  const prefix = ticketPrefix(config);
  const id = String(value).toUpperCase();
  if (!new RegExp(`^${prefix}-[1-9][0-9]*$`).test(id)) {
    throw new Error(`Expected a ticket ID like ${prefix}-12, got ${value}.`);
  }
  return id;
}

function ticketFiles(directory, id) {
  return { json: path.join(directory, `${id}.json`), markdown: path.join(directory, `${id}.md`) };
}

function readState(directory, id) {
  const { json } = ticketFiles(directory, id);
  if (!fs.existsSync(json)) {
    throw new Error(`Unknown ticket: ${id}`);
  }
  return JSON.parse(fs.readFileSync(json, 'utf8'));
}

function writeState(directory, state) {
  writeFileAtomic(ticketFiles(directory, state.id).json, JSON.stringify(state, null, 2) + '\n');
}

function sleep(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

// A directory is created atomically, so it serves as a short lock between processes and worktrees.
function withLock(directory, id, action) {
  const lock = path.join(directory, `${id}.lock`);
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
      const ageInMilliseconds = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (ageInMilliseconds > LOCK_STALE_MS) {
        fs.rmSync(lock, { recursive: true, force: true });
      } else if (Date.now() > deadline) {
        throw new Error(`Ticket ${id} is locked by another command. Retry in a moment.`);
      } else {
        sleep(50);
      }
    }
  }
  try {
    return action();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

function markdownTemplate(id, title, dependsOn) {
  return `# ${id} ${title}

Depends on: ${dependsOn.join(', ') || 'none'}

## User view

- Outcome:
- Scope:
- Exclusions:
- Impact:

## Acceptance checklist

One box per requirement, from the user's point of view. Tick a box only once its evidence exists, and name it: \`- [x] Rejects an empty title. Evidence: tests/form.test.mjs\`. The \`verified\` status needs every box ticked.

- [ ]

## Open decisions

Product choices the user has not settled. For each, note the options, the one you recommend and, once given, the user's answer.

## Technical brief

Prepare this part when the ticket is selected. Keep the "Depends on:" line and the "Affected files" list in their current form: the ticket commands read them.

## Affected files

One path or folder per line, for example \`- src/search/\`.

## Risks, boundaries and checks

## Evidence
`;
}

// A planned path as a comparable prefix. Globs are cut at their first wildcard. An empty string means the whole project.
function normalizeScope(entry) {
  return entry.replace(/\\/g, '/').replace(/^\.\//, '').split(/[*?[]/)[0].replace(/\/+$/, '');
}

function scopesOverlap(first, second) {
  return first === '' || second === '' || first === second ||
    second.startsWith(`${first}/`) || first.startsWith(`${second}/`);
}

// The body of a "## Heading" section up to the next heading, or null when the plan has no such section.
function sectionText(text, heading) {
  return text.match(new RegExp(`^## ${heading}[ \\t]*\\r?\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm'))?.[1] ?? null;
}

// The boxes of the Acceptance checklist section, or null when the plan has no such section.
export function readChecklist(text) {
  const section = sectionText(text, 'Acceptance checklist');
  if (section === null) return null;
  return section.split(/\r?\n/)
    .map((line) => line.match(/^\s*[-*]\s+\[([ xX])\](.*)$/))
    .filter(Boolean)
    .map(([, mark, item]) => ({ checked: mark !== ' ', text: item.trim() }));
}

// A ticket becomes verified only when every requirement of its checklist is ticked and names its evidence.
function checklistProblem(id, markdown, text) {
  const boxes = readChecklist(text);
  if (!boxes?.length) {
    return `${id} has no acceptance checklist. Add a "## Acceptance checklist" section with one "- [ ] requirement" line per requirement to ${markdown}.`;
  }
  const open = boxes.filter(({ checked, text: item }) => !checked || !item);
  const unproven = boxes.filter(({ checked, text: item }) => checked && item && !/\bEvidence:\s*\S/i.test(item));
  if (!open.length && !unproven.length) return null;
  return [
    `${id} cannot be verified yet. Update the acceptance checklist in ${markdown}.`,
    ...open.map(({ text: item }) => `  Unchecked: ${item || '(empty box)'}`),
    ...unproven.map(({ text: item }) => `  No evidence: ${item}. Write it as "- [x] Requirement. Evidence: ..."`),
  ].join('\n');
}

// Planning data read from the Markdown file: the Depends on line and the Affected files list.
export function readPlan(text, prefix) {
  const dependsLine = text.match(/^Depends on:(.*)$/m)?.[1] ?? '';
  const dependsOn = [...new Set(dependsLine.toUpperCase().match(new RegExp(`\\b${prefix}-[1-9][0-9]*\\b`, 'g')) ?? [])];
  const section = sectionText(text, 'Affected files') ?? '';
  const affectedFiles = section.split(/\r?\n/)
    .filter((line) => /^\s*[-*]\s+\S/.test(line))
    .map((line) => line.replace(/^\s*[-*]\s+/, '').replace(/`/g, '').trim().split(/\s/)[0]);
  return { dependsOn, affectedFiles };
}

function loadTicket(directory, id, prefix) {
  const state = readState(directory, id);
  const { markdown } = ticketFiles(directory, id);
  const text = fs.existsSync(markdown) ? fs.readFileSync(markdown, 'utf8') : '';
  return { state, markdown, text, plan: readPlan(text, prefix) };
}

// Every ticket in ID order, each with its state, plan file path, plan text and parsed plan.
export function loadAll(config) {
  const prefix = ticketPrefix(config);
  const directory = ticketsDirectory();
  const pattern = new RegExp(`^(${prefix}-([1-9][0-9]*))\\.json$`);
  return fs.readdirSync(directory)
    .map((name) => name.match(pattern))
    .filter(Boolean)
    .sort((first, second) => Number(first[2]) - Number(second[2]))
    .map((match) => loadTicket(directory, match[1], prefix));
}

function nextNumber(directory, prefix) {
  const pattern = new RegExp(`^${prefix}-([1-9][0-9]*)\\.json$`);
  const numbers = fs.readdirSync(directory).map((name) => Number(name.match(pattern)?.[1] ?? 0));
  return Math.max(0, ...numbers) + 1;
}

export function createTicket(config, title, dependsOn = []) {
  const prefix = ticketPrefix(config);
  const cleanTitle = title.trim();
  if (!cleanTitle) {
    throw new Error('Give the ticket a title.');
  }
  const dependencies = [...new Set(dependsOn.map((id) => normalizeId(config, id)))];
  const directory = ticketsDirectory();
  dependencies.forEach((id) => readState(directory, id));
  const now = new Date().toISOString();
  // Creating ID.json exclusively reserves the number, so concurrent creators never share an ID.
  for (let number = nextNumber(directory, prefix); ; number += 1) {
    const id = `${prefix}-${number}`;
    const state = {
      id, title: cleanTitle, status: 'todo', created: now, updated: now, holder: null, issue: null,
      history: [{ time: now, to: 'todo', ...currentPlace() }],
    };
    try {
      fs.writeFileSync(ticketFiles(directory, id).json, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
    } catch (error) {
      if (error.code === 'EEXIST') {
        continue;
      }
      throw error;
    }
    fs.writeFileSync(ticketFiles(directory, id).markdown, markdownTemplate(id, cleanTitle, dependencies), { flag: 'wx' });
    logEvent('ticket.created', { ticket: id });
    return { state, markdown: ticketFiles(directory, id).markdown };
  }
}

function unmetDependencies(config, plan) {
  const directory = ticketsDirectory();
  return plan.dependsOn.flatMap((id) => {
    if (!fs.existsSync(ticketFiles(directory, id).json)) {
      return [`${id} does not exist.`];
    }
    const { status } = readState(directory, id);
    return READY_DEPENDENCY.has(status) ? [] : [`${id} is ${status}.`];
  });
}

function describeHolder(holder) {
  return `${holder.worktree} on ${holder.branch}`;
}

export function startTicket(config, value, { takeOver = false } = {}) {
  const id = normalizeId(config, value);
  const directory = ticketsDirectory();
  return withLock(directory, id, () => {
    const { state, plan } = loadTicket(directory, id, ticketPrefix(config));
    if (CLOSED.has(state.status)) {
      throw new Error(`${id} is ${state.status}. Set it back to todo with user approval before starting it.`);
    }
    const previousHolder = state.holder;
    const heldElsewhere = previousHolder && !samePath(previousHolder.worktree, ROOT);
    if (heldElsewhere && !takeOver) {
      throw new Error(isLiveWorktree(previousHolder.worktree)
        ? `${id} is held by ${describeHolder(previousHolder)}. Add --take-over only with user approval.`
        : `${id} is held by ${describeHolder(previousHolder)}, which no longer exists. ` +
          `Run "ticket release ${id}" or add --take-over, with user approval.`);
    }
    const now = new Date().toISOString();
    const place = currentPlace();
    const from = state.status;
    state.status = 'in-progress';
    state.holder = { ...place, since: now };
    state.updated = now;
    state.history.push({ time: now, from, to: 'in-progress', ...place,
      ...(heldElsewhere ? { takenOverFrom: previousHolder.worktree } : {}) });
    writeState(directory, state);
    logEvent('ticket.status', { ticket: id, from, to: 'in-progress', takeOver: Boolean(heldElsewhere) });
    return { state, warnings: unmetDependencies(config, plan) };
  });
}

export function setTicketStatus(config, value, status, notes = {}) {
  if (!STATUSES.includes(status)) {
    throw new Error(`Unknown status ${status}. Use ${STATUSES.join(', ')}.`);
  }
  if (status === 'in-progress') {
    throw new Error('Use "ticket start ID" to work on a ticket. It records the worktree.');
  }
  const missing = (REQUIRED_NOTES[status] ?? []).filter((key) => !notes[key]?.trim());
  if (missing.length) {
    throw new Error(`Status ${status} needs ${missing.map((key) => NOTE_FLAGS[key]).join(', ')}.`);
  }
  const id = normalizeId(config, value);
  const directory = ticketsDirectory();
  return withLock(directory, id, () => {
    const state = readState(directory, id);
    if (status === 'verified') {
      const { markdown, text } = loadTicket(directory, id, ticketPrefix(config));
      const problem = checklistProblem(id, markdown, text);
      if (problem) throw new Error(problem);
    }
    const now = new Date().toISOString();
    const from = state.status;
    const recordedNotes = Object.fromEntries(Object.entries(notes).filter(([, text]) => text?.trim()));
    state.status = status;
    state.updated = now;
    if (!HELD.has(status)) {
      state.holder = null;
    }
    state.history.push({ time: now, from, to: status, ...currentPlace(), ...recordedNotes });
    writeState(directory, state);
    logEvent('ticket.status', { ticket: id, from, to: status });
    return state;
  });
}

export function releaseTicket(config, value) {
  const id = normalizeId(config, value);
  const directory = ticketsDirectory();
  return withLock(directory, id, () => {
    const state = readState(directory, id);
    if (!state.holder) {
      throw new Error(`${id} is not held by any worktree.`);
    }
    const now = new Date().toISOString();
    const from = state.status;
    const releasedFrom = state.holder.worktree;
    state.holder = null;
    state.status = from === 'in-progress' ? 'todo' : from;
    state.updated = now;
    state.history.push({ time: now, from, to: state.status, ...currentPlace(), releasedFrom });
    writeState(directory, state);
    logEvent('ticket.released', { ticket: id, from, to: state.status, releasedFrom });
    return state;
  });
}

export function showTicket(config, value) {
  const id = normalizeId(config, value);
  const { state, markdown, text, plan } = loadTicket(ticketsDirectory(), id, ticketPrefix(config));
  const boxes = readChecklist(text);
  const last = state.history.at(-1);
  const lastNotes = Object.entries(last)
    .filter(([key]) => !['time', 'from', 'to', 'worktree', 'branch'].includes(key))
    .map(([key, text]) => `${key}: ${text}`);
  return [
    `${state.id} ${state.title}`,
    `Status: ${state.status}`,
    `Held by: ${state.holder ? describeHolder(state.holder) : 'nobody'}`,
    `Depends on: ${plan.dependsOn.join(', ') || 'none'}`,
    `Affected files: ${plan.affectedFiles.join(', ') || 'not listed yet'}`,
    `Acceptance: ${boxes ? `${boxes.filter(({ checked }) => checked).length} of ${boxes.length} boxes ticked` : 'no checklist'}`,
    `Last change: ${last.time} ${last.from ?? 'new'} -> ${last.to}${lastNotes.length ? ` (${lastNotes.join('; ')})` : ''}`,
    `Plan: ${markdown}`,
  ].join('\n');
}

function ticketLine({ state }) {
  const holder = state.holder ? `  [${state.holder.branch} @ ${path.basename(state.holder.worktree)}]` : '';
  return `${state.id.padEnd(9)} ${state.status.padEnd(11)} ${state.title}${holder}`;
}

export function listTickets(config, { all = false } = {}) {
  const tickets = loadAll(config).filter(({ state }) => all || !CLOSED.has(state.status));
  return tickets.length ? tickets.map(ticketLine).join('\n') : 'No open tickets.';
}

// Startable tickets, what the others wait for, and planned files shared with other work.
export function parallelPlan(config) {
  const tickets = loadAll(config);
  const byId = new Map(tickets.map((ticket) => [ticket.state.id, ticket]));
  const ready = [];
  const waiting = [];
  for (const ticket of tickets.filter(({ state }) => state.status === 'todo')) {
    const blockers = ticket.plan.dependsOn.filter((id) => !READY_DEPENDENCY.has(byId.get(id)?.state.status));
    (blockers.length ? waiting : ready).push({ ticket, blockers });
  }
  const active = tickets.filter(({ state }) => state.status === 'in-progress');
  const overlaps = [];
  const others = [...ready.map(({ ticket }) => ticket), ...active];
  ready.forEach(({ ticket }, index) => {
    for (const other of others.slice(index + 1)) {
      const shared = ticket.plan.affectedFiles.filter((file) => other.plan.affectedFiles
        .some((candidate) => scopesOverlap(normalizeScope(file), normalizeScope(candidate))));
      if (shared.length) {
        overlaps.push({ first: ticket.state.id, second: other.state.id, files: shared, secondActive: active.includes(other) });
      }
    }
  });
  return { ready, waiting, overlaps, ...batchesOf(ready.map(({ ticket }) => ticket), active, orchestrationSettings(config)) };
}

function filesOverlap(first, second) {
  return first.plan.affectedFiles.some((file) => second.plan.affectedFiles
    .some((candidate) => scopesOverlap(normalizeScope(file), normalizeScope(candidate))));
}

// Startable tickets grouped so no two tickets of a batch share files, at most maxParallel per batch.
// A worker needs affected files and an acceptance checklist; a ticket sharing files with work in progress waits.
function batchesOf(ready, active, { maxParallel }) {
  const needsBrief = [];
  const afterActive = [];
  const batches = [];
  for (const ticket of ready) {
    const missing = [
      ...(ticket.plan.affectedFiles.length ? [] : ['affected files']),
      ...(readChecklist(ticket.text)?.some((box) => box.text) ? [] : ['acceptance checklist']),
    ];
    const busy = active.filter((other) => filesOverlap(ticket, other)).map((other) => other.state.id);
    if (missing.length) {
      needsBrief.push({ ticket, missing });
    } else if (busy.length) {
      afterActive.push({ ticket, busy });
    } else {
      const batch = batches.find((members) => members.length < maxParallel &&
        members.every((member) => !filesOverlap(ticket, member)));
      batch ? batch.push(ticket) : batches.push([ticket]);
    }
  }
  return { batches, needsBrief, afterActive, maxParallel };
}

export function formatParallelPlan(plan) {
  const lines = ['Startable now:'];
  if (plan.ready.length === 0) {
    lines.push('  none');
  }
  for (const { ticket } of plan.ready) {
    const files = ticket.plan.affectedFiles.join(', ') || 'no affected files listed: overlap unknown';
    lines.push(`  ${ticket.state.id} ${ticket.state.title} (${files})`);
  }
  if (plan.overlaps.length) {
    lines.push('Overlapping files:');
    for (const overlap of plan.overlaps) {
      const label = overlap.secondActive ? `${overlap.second} (in progress)` : overlap.second;
      lines.push(`  ${overlap.first} and ${label}: ${overlap.files.join(', ')}`);
    }
  }
  plan.batches.forEach((batch, index) => {
    if (index === 0) {
      lines.push(`Batches for workers (no shared files, at most ${plan.maxParallel} each):`);
    }
    lines.push(`  ${index + 1}. ${batch.map((ticket) => ticket.state.id).join(', ')}`);
  });
  if (plan.needsBrief.length) {
    lines.push('Brief first:');
    for (const { ticket, missing } of plan.needsBrief) {
      lines.push(`  ${ticket.state.id} needs ${missing.join(' and ')}`);
    }
  }
  if (plan.afterActive.length) {
    lines.push('After work in progress:');
    for (const { ticket, busy } of plan.afterActive) {
      lines.push(`  ${ticket.state.id} shares files with ${busy.join(', ')}`);
    }
  }
  if (plan.waiting.length) {
    lines.push('Waiting:');
    for (const { ticket, blockers } of plan.waiting) {
      lines.push(`  ${ticket.state.id} waits for ${blockers.join(', ')}`);
    }
  }
  return lines.join('\n');
}

// Files a branch changed since it left dev, compared with the ticket's affected files.
// The devlog is expected: a feat commit stages its entry there.
const ALWAYS_IN_SCOPE = ['production/devlog.md'];

export function ticketScope(config, value, branch, base = 'dev') {
  const id = normalizeId(config, value);
  const { plan, text } = loadTicket(ticketsDirectory(), id, ticketPrefix(config));
  const commits = git(['log', '--oneline', '--no-merges', `${base}..${branch}`]).trim().split(/\r?\n/).filter(Boolean);
  const changed = git(['diff', '--name-only', `${base}...${branch}`]).trim().split(/\r?\n/).filter(Boolean);
  const scopes = plan.affectedFiles.map(normalizeScope);
  const outside = changed.filter((file) => !ALWAYS_IN_SCOPE.includes(file) &&
    !scopes.some((scope) => scopesOverlap(scope, file)));
  const boxes = readChecklist(text) ?? [];
  const lines = [
    `${id} on ${branch} since ${base}: ${commits.length} commit(s), ${changed.length} changed file(s)`,
    ...commits.map((commit) => `  ${commit}`),
    `Acceptance: ${boxes.filter((box) => box.checked).length} of ${boxes.length} boxes ticked`,
  ];
  if (!plan.affectedFiles.length) {
    lines.push('The ticket lists no affected files: review every changed file.');
  } else if (outside.length) {
    lines.push('Outside the ticket scope:', ...outside.map((file) => `  ${file}`));
  } else {
    lines.push('Every changed file is inside the ticket scope.');
  }
  return { text: lines.join('\n'), outside };
}

// One Markdown file with every ticket. Each state is embedded as JSON in an HTML comment so it can be restored.
export function exportTickets(config, file) {
  const tickets = loadAll(config);
  const sections = tickets.map(({ state, text }) => {
    const embedded = JSON.stringify(state).replace(/>/g, '\\u003e');
    return `<!-- harness-ticket ${embedded} -->\n\n${text.trim()}\n`;
  });
  const header = `# Ticket export\n\nExported ${new Date().toISOString()} from ${currentPlace().worktree}. ${tickets.length} tickets.\n`;
  fs.writeFileSync(file, [header, ...sections].join('\n---\n\n'), { encoding: 'utf8', flag: 'wx' });
  logEvent('tickets.exported', { count: tickets.length });
  return tickets.length;
}

// Tickets that need attention at handoff, seen from this worktree.
export function handoffSummary(config) {
  if (!sharedDirectory()) {
    return [];
  }
  const tickets = loadAll(config);
  const lines = [];
  const section = (title, entries, describe) => {
    if (entries.length) {
      lines.push(title, ...entries.map((ticket) => `  ${describe(ticket)}`));
    }
  };
  const holderOf = ({ state }) => state.holder;
  section('Held here:', tickets.filter((ticket) => holderOf(ticket) && samePath(holderOf(ticket).worktree, ROOT)),
    ({ state }) => `${state.id} ${state.status} ${state.title}`);
  section('Awaiting user acceptance:', tickets.filter(({ state }) => state.status === 'verified'),
    ({ state }) => `${state.id} ${state.title}`);
  section('Held by a removed worktree (release or take over with user approval):',
    tickets.filter((ticket) => holderOf(ticket) && !isLiveWorktree(holderOf(ticket).worktree)),
    ({ state }) => `${state.id} ${state.title} [${describeHolder(state.holder)}]`);
  return lines;
}
