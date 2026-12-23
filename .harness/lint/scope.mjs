// Which project files the harness lint scripts read: the files named on the command line, or every
// file Git knows (every file outside build and dependency folders without Git), kept only when they match the "lint" settings of .harness/project.json.
import fs from 'node:fs';
import path from 'node:path';

import { projectFiles } from '../lib/git.mjs';
import { loadConfig, ROOT, toPosix } from '../lib/project.mjs';

const DEFAULT_FILES = ['src/**'];
// Folders skipped when the project has no Git to list its files.
const SKIPPED_FOLDERS = new Set(['.git', '.harness', 'node_modules', 'dist', 'build', 'coverage']);

function walk(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      return SKIPPED_FOLDERS.has(entry.name) ? [] : walk(path.join(directory, entry.name), relative);
    }
    return entry.isFile() ? [relative] : [];
  });
}

// A glob with `**` for any folders, `*` within one name and `?` for one character.
export function globToRegExp(glob) {
  let pattern = '';
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index];
    if (glob.startsWith('**/', index)) {
      pattern += '(?:.*/)?';
      index += 2;
    } else if (glob.startsWith('**', index)) {
      pattern += '.*';
      index += 1;
    } else if (character === '*') {
      pattern += '[^/]*';
    } else if (character === '?') {
      pattern += '[^/]';
    } else {
      pattern += character.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${pattern}$`);
}

export function matchesAny(file, globs) {
  return globs.some((glob) => globToRegExp(glob).test(file));
}

export function lintSettings() {
  const settings = loadConfig().lint ?? {};
  return { ...settings, files: settings.files ?? DEFAULT_FILES, tokens: settings.tokens ?? [] };
}

// Project-relative POSIX paths to scan, with the given extensions, inside the configured scope.
export function filesToScan(args, extensions, scope) {
  const named = args.map((file) => toPosix(path.relative(ROOT, path.resolve(ROOT, file))));
  const candidates = named.length ? named : (projectFiles() ?? walk(ROOT));
  return candidates
    .filter((file) => extensions.includes(path.extname(file).toLowerCase()))
    .filter((file) => matchesAny(file, scope))
    .filter((file) => fs.statSync(path.join(ROOT, file), { throwIfNoEntry: false })?.isFile());
}

export function readProjectFile(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}
