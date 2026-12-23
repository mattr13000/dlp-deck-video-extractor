// Project root, settings and file safety helpers shared by the harness commands.
// Knows nothing about Git or tickets.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// HARNESS_ROOT lets an entry point outside the project, such as the kit's own harness.mjs, choose the root.
// It is removed at once so commands started from here, such as checks, never inherit it.
const rootOverride = process.env.HARNESS_ROOT;
delete process.env.HARNESS_ROOT;

export const ROOT = fs.realpathSync(rootOverride || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'));
export const LOCAL = path.join(ROOT, '.harness/local');

export function loadConfig() {
  const file = path.join(ROOT, '.harness/project.json');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('Missing .harness/project.json. Restore it or rerun the installer preview.');
    }
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid .harness/project.json: ${error.message}`);
  }
}

// True when any existing component between the project root and the target is a link or junction.
export function isRedirected(target) {
  const relative = path.relative(ROOT, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return true;
  }
  let current = ROOT;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stats = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stats) {
      return false;
    }
    if (stats.isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

export function toPosix(file) {
  return file.split(path.sep).join('/');
}

// Write through a temporary file so readers never see a half-written file.
export function writeFileAtomic(file, text) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, text, 'utf8');
  fs.renameSync(temporary, file);
}

// ISO 8601 local time with its UTC offset, for example 2026-12-21T10:30:00+01:00.
export function localTimestamp(date = new Date()) {
  const offsetInMinutes = -date.getTimezoneOffset();
  const local = new Date(date.getTime() + offsetInMinutes * 60000).toISOString().slice(0, 19);
  const sign = offsetInMinutes >= 0 ? '+' : '-';
  const pad = (value) => String(Math.floor(Math.abs(value))).padStart(2, '0');
  return `${local}${sign}${pad(offsetInMinutes / 60)}:${pad(offsetInMinutes % 60)}`;
}
