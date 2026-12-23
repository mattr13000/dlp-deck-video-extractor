// Append-only event log shared by every worktree, for later local metrics.
// Software only: no model calls, no network. Logging never breaks the command that triggered it.
import fs from 'node:fs';
import path from 'node:path';

import { currentPlace, sharedDirectory } from './git.mjs';

export function eventLogPath() {
  const shared = sharedDirectory();
  return shared ? path.join(shared, 'events.jsonl') : null;
}

export function logEvent(event, details = {}) {
  try {
    const file = eventLogPath();
    if (!file) {
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const entry = { time: new Date().toISOString(), event, ...currentPlace(), ...details };
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', 'utf8');
  } catch (error) {
    console.error(`Warning: event not logged (${error.message}).`);
  }
}
