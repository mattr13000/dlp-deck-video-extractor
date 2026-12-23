// Commit rules: devlog structure, protected branches and the opt-in Git hooks that run them.
// Only checks structure. Reviewing content and scope stays with the assistant and the user.
import fs from 'node:fs';
import path from 'node:path';

import { logEvent } from './events.mjs';
import { git, gitValue } from './git.mjs';
import { isRedirected, ROOT } from './project.mjs';

export const HOOKS_PATH = '.harness/git-hooks';
const HOOK_NAMES = ['commit-msg', 'pre-commit'];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A feat commit needs its ticket. A fix may skip it, so a quick prompt stays quick up to the commit.
// Whenever a Task line is present, the staged devlog entry must match it.
function checkCommitMessage(config, message) {
  const type = message.match(/^(feat|fix)(?:\([^)]+\))?!?:\s/)?.[1];
  if (!type) {
    return null;
  }
  const prefix = escapeRegExp(config.prefix);
  const taskLine = message.match(/^Task:.*$/m)?.[0];
  const task = taskLine?.match(new RegExp(`^Task:\\s*(${prefix}-[0-9]+)[ \\t]*$`))?.[1];
  if (taskLine && !task) {
    throw new Error(`Write the task line as Task: ${config.prefix}-<number>`);
  }
  if (!task) {
    if (type === 'fix') {
      return { type, ticket: null };
    }
    throw new Error(`Missing Task: ${config.prefix}-<number>`);
  }
  const diff = git(['diff', '--cached', '--no-color', '--unified=0', '--', 'production/devlog.md']);
  const added = diff.split(/\r?\n/)
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1))
    .join('\n');
  const headedByTask = new RegExp(`^${escapeRegExp(task)}\\b`);
  const hasEntry = added.split(/^## /m).some((entry) => headedByTask.test(entry) &&
    ['What', 'Why', 'Next'].every((label) => new RegExp(`^- ${label}: \\S`, 'm').test(entry)));
  if (!hasEntry) {
    throw new Error(`Stage a devlog entry headed "## ${task} (Title)" with What, Why and Next.`);
  }
  return { type, ticket: task };
}

export function commitCheck(config, message) {
  try {
    const result = checkCommitMessage(config, message);
    if (result) {
      logEvent('commit.checked', { type: result.type, ticket: result.ticket, ok: true });
    }
  } catch (error) {
    logEvent('commit.checked', { ok: false, reason: error.message });
    throw error;
  }
}

// The first commit of a new repository may land on main. Later commits go through dev or a feature branch.
export function branchCheck(config) {
  const protectedBranches = config.protected_branches ?? ['main'];
  if (!Array.isArray(protectedBranches) || !protectedBranches.every((name) => typeof name === 'string')) {
    throw new Error('protected_branches in .harness/project.json must be a list of branch names.');
  }
  const branch = gitValue(['symbolic-ref', '--short', 'HEAD']);
  const hasCommits = gitValue(['rev-parse', '--verify', '--quiet', 'HEAD']) !== null;
  if (branch && hasCommits && protectedBranches.includes(branch)) {
    logEvent('commit.refused', { reason: 'protected branch' });
    throw new Error(`Direct commits on ${branch} are not allowed. Commit on dev or a feature branch, then merge as authorized.`);
  }
}

// Hook files that Git would stop running once core.hooksPath points elsewhere.
function existingDefaultHooks() {
  const folder = path.resolve(ROOT, gitValue(['rev-parse', '--git-path', 'hooks']) ?? '.git/hooks');
  if (!fs.existsSync(folder)) {
    return [];
  }
  return fs.readdirSync(folder).filter((name) => !name.endsWith('.sample') &&
    fs.statSync(path.join(folder, name)).isFile());
}

function enableHooks(current) {
  if (current === HOOKS_PATH) {
    console.log('Harness hooks already enabled.');
    return;
  }
  if (current) {
    throw new Error(`core.hooksPath is already ${current}. Nothing changed. ` +
      'Call "node .harness/run.mjs commit-check $1" from its commit-msg hook ' +
      'and "node .harness/run.mjs branch-check" from its pre-commit hook instead.');
  }
  const existing = existingDefaultHooks();
  if (existing.length) {
    throw new Error(`Existing hooks would stop running: ${existing.join(', ')}. Nothing changed. ` +
      'Move them under .harness/git-hooks or call the harness commands from them.');
  }
  for (const name of HOOK_NAMES) {
    const file = path.join(ROOT, HOOKS_PATH, name);
    if (isRedirected(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Missing hook file: ${HOOKS_PATH}/${name}. Restore it with the installer.`);
    }
    fs.chmodSync(file, 0o755);
  }
  git(['config', '--local', 'core.hooksPath', HOOKS_PATH]);
  logEvent('hooks.enabled');
  console.log(`Harness hooks enabled: ${HOOK_NAMES.join(', ')}.`);
  if (process.platform !== 'win32') {
    console.log(`Other clones need the executable bit. Commit it with: git update-index --chmod=+x ${HOOKS_PATH}/*`);
  }
}

export function hooks({ enable, disable }) {
  if (enable && disable) {
    throw new Error('Choose either --enable or --disable.');
  }
  const top = gitValue(['rev-parse', '--show-toplevel']);
  if (!top) {
    throw new Error('Not a Git repository. Initialize Git first, with user approval.');
  }
  if (fs.realpathSync(top) !== ROOT) {
    throw new Error('Harness hooks need the project root to be the Git root.');
  }
  const current = gitValue(['config', '--get', 'core.hooksPath']);
  if (enable) {
    enableHooks(current);
  } else if (disable) {
    if (gitValue(['config', '--local', '--get', 'core.hooksPath']) !== HOOKS_PATH) {
      console.log('Harness hooks are not enabled. Nothing changed.');
      return;
    }
    git(['config', '--local', '--unset', 'core.hooksPath']);
    logEvent('hooks.disabled');
    console.log('Harness hooks disabled.');
  } else {
    console.log(current === HOOKS_PATH
      ? `Harness hooks enabled: ${HOOK_NAMES.join(', ')} from ${HOOKS_PATH}.`
      : `Harness hooks disabled. core.hooksPath: ${current ?? 'default'}.`);
  }
}
