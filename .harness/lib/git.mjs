// Read-only Git queries for the harness: position, worktrees and the shared directory.
// Results that cannot change during one command are cached for that process.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, toPosix } from './project.mjs';

const cache = new Map();

function cached(key, compute) {
  if (!cache.has(key)) {
    cache.set(key, compute());
  }
  return cache.get(key);
}

export function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// Trimmed Git output, or null outside a repository, without Git or on failure.
export function gitValue(args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    return null;
  }
  return result.stdout.trim() || null;
}

export function isInsideGit() {
  return cached('inside', () => gitValue(['rev-parse', '--is-inside-work-tree']) === 'true');
}

export function gitPosition() {
  return cached('position', () => {
    if (!isInsideGit()) {
      return { Branch: 'none (no Git)', Commit: 'none' };
    }
    return {
      Branch: gitValue(['symbolic-ref', '--short', 'HEAD']) ?? 'detached',
      Commit: gitValue(['rev-parse', '--short', 'HEAD']) ?? 'none',
    };
  });
}

// The harness folder inside the Git common directory, shared by every worktree. Null outside Git.
export function sharedDirectory() {
  return cached('shared', () => {
    if (!isInsideGit()) {
      return null;
    }
    const common = gitValue(['rev-parse', '--path-format=absolute', '--git-common-dir']) ??
      gitValue(['rev-parse', '--git-common-dir']);
    return path.join(path.resolve(ROOT, common), 'harness');
  });
}

export function samePath(first, second) {
  const normalize = (value) => {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(first) === normalize(second);
}

export function worktreePaths() {
  return cached('worktrees', () => (gitValue(['worktree', 'list', '--porcelain']) ?? '')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => path.resolve(line.slice('worktree '.length))));
}

// A worktree is live when Git still lists it and its folder still exists.
export function isLiveWorktree(folder) {
  return fs.existsSync(folder) && worktreePaths().some((candidate) => samePath(candidate, folder));
}

// Where this command runs, as recorded in ticket history and events.
export function currentPlace() {
  return { worktree: toPosix(ROOT), branch: gitPosition().Branch };
}

// Folders the harness installs. Their files are never part of a project change to lint.
const KIT_FOLDERS = ['.harness/', '.agents/', '.claude/'];

function nulSeparated(args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    return null;
  }
  return result.stdout.split('\0').filter(Boolean);
}

// Files changed in this checkout, relative to the project root: committed since the branch left dev,
// staged, unstaged and untracked. On dev or without a dev branch, only uncommitted changes count.
export function changedFiles() {
  return cached('changed', () => {
    if (!isInsideGit()) {
      throw new Error('The {changed} placeholder needs a Git repository.');
    }
    const onDev = gitPosition().Branch === 'dev';
    const devExists = gitValue(['rev-parse', '--verify', '--quiet', 'dev']) !== null;
    const base = !onDev && devExists ? gitValue(['merge-base', 'HEAD', 'dev']) : null;
    const hasCommits = gitValue(['rev-parse', '--verify', '--quiet', 'HEAD']) !== null;
    const tracked = hasCommits
      ? nulSeparated(['diff', '--name-only', '--relative', '--diff-filter=d', '-z', base ?? 'HEAD'])
      : nulSeparated(['ls-files', '--cached', '-z']);
    const untracked = nulSeparated(['ls-files', '--others', '--exclude-standard', '-z']);
    if (tracked === null || untracked === null) {
      throw new Error('Cannot list changed files with Git.');
    }
    return [...new Set([...tracked, ...untracked])]
      .filter((file) => !KIT_FOLDERS.some((folder) => file.startsWith(folder)))
      .filter((file) => fs.existsSync(path.join(ROOT, file)))
      .sort();
  });
}

// Every file Git knows in this checkout, tracked or untracked and not ignored, relative to the project root.
export function projectFiles() {
  if (!isInsideGit()) {
    return null;
  }
  return nulSeparated(['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    ?.filter((file) => fs.existsSync(path.join(ROOT, file)));
}
