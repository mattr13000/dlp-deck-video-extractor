// Per-checkout checkpoint: the last verified result, next action and Git position of this worktree.
// Each worktree keeps its own file under .harness/local/. Tickets are shared separately.
import fs from 'node:fs';
import path from 'node:path';

import { logEvent } from './events.mjs';
import { gitPosition } from './git.mjs';
import { LOCAL, localTimestamp, writeFileAtomic } from './project.mjs';

export const CHECKPOINT = path.join(LOCAL, 'checkpoint.md');

function ticketIn(task) {
  return task.match(/\b[A-Z][A-Z0-9]*-[1-9][0-9]*\b/)?.[0] ?? 'none';
}

export function saveCheckpoint({ task, done, next, blocked }) {
  const ticket = ticketIn(task);
  const fields = { Saved: localTimestamp(), Ticket: ticket, ...gitPosition(), Done: done, Next: next, Blocked: blocked };
  const body = Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n');
  fs.mkdirSync(LOCAL, { recursive: true });
  writeFileAtomic(CHECKPOINT, `# ${task}\n\n${body}\n`);
  logEvent('checkpoint.saved', { ticket });
}

export function readCheckpoint() {
  return fs.existsSync(CHECKPOINT) ? fs.readFileSync(CHECKPOINT, 'utf8') : null;
}

// Differences between the Git position saved in a checkpoint and the current one.
export function checkpointDrift(text) {
  const saved = Object.fromEntries([...text.matchAll(/^(Branch|Commit): (.+)$/gm)]
    .map((match) => [match[1], match[2].trim()]));
  if (Object.keys(saved).length === 0) {
    return ['Checkpoint has no Git position. Compare it with the branch and diff manually.'];
  }
  const current = gitPosition();
  return ['Branch', 'Commit']
    .filter((key) => key in saved && saved[key] !== current[key])
    .map((key) => `${key} changed: checkpoint ${saved[key]}, now ${current[key]}.`);
}
