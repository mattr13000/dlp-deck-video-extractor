// Run the checks configured in .harness/project.json as argument arrays, never through a shell string.
// Resolves {node}, {python} and {changed}, and runs Windows .cmd tools such as npm through cmd.exe.
// Success prints one line. A failure prints the end of its output and keeps the rest in .harness/local/checks/.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { logEvent } from './events.mjs';
import { changedFiles } from './git.mjs';
import { LOCAL, ROOT, toPosix } from './project.mjs';

const FAILURE_TAIL_LINES = 40;
const OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024;

// Output of a run that passed without running a single test.
const NO_TESTS_RAN = [
  /^Ran 0 tests\b/m, // Python unittest
  /^\s*(?:ℹ|#)\s*tests 0\s*$/m, // node --test, spec and TAP reporters
  /\bno tests ran\b/i, // pytest
  /\bNo test files found\b/i, // vitest
  /\bNo tests found\b/i, // jest
];

// Output of npx or a shell that could not find the tool.
const MISSING_TOOL = /npx canceled due to missing packages|could not determine executable to run|is not recognized as an internal or external command|command not found/i;

function findOnPath(command) {
  if (command.includes('/') || command.includes('\\')) {
    return fs.existsSync(command) ? command : null;
  }
  // On Windows only PATHEXT files run. A bare `npm` beside `npm.cmd` is a shell script for Git Bash.
  const windowsExtensions = (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean);
  const hasWindowsExtension = windowsExtensions.includes(path.extname(command).toLowerCase());
  const extensions = process.platform !== 'win32' || hasWindowsExtension ? [''] : windowsExtensions;
  for (const directory of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = path.join(directory, command + extension);
      if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

// HARNESS_PYTHON wins, then the project's .venv, then python3 or python on PATH.
function pythonInterpreter() {
  if (process.env.HARNESS_PYTHON) {
    return process.env.HARNESS_PYTHON;
  }
  const venv = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
  if (fs.existsSync(path.join(ROOT, venv))) {
    return path.join(ROOT, venv);
  }
  const names = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  return names.map(findOnPath).find(Boolean) ?? names[0];
}

// cmd.exe reads one command line. Quote every argument that is not a plain word.
function quoteForCmd(value) {
  return /^[\w\-.:\\/=@+,]+$/.test(value) ? value : `"${value.replace(/"/g, '""')}"`;
}

// Windows refuses to spawn .cmd and .bat files directly, so they go through cmd.exe.
function runCommand([command, ...args], options) {
  const resolved = findOnPath(command) ?? command;
  if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(resolved)) {
    const line = [resolved, ...args].map(quoteForCmd).join(' ');
    return spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`],
      { ...options, windowsVerbatimArguments: true });
  }
  return spawnSync(resolved, args, options);
}

// {changed} or {changed:.ts,.css} becomes the changed files, filtered by extension. Null means nothing to check.
function expandChanged(part) {
  const match = /^\{changed(?::([^}]*))?\}$/.exec(part);
  if (!match) {
    return [part];
  }
  const extensions = match[1] ? match[1].split(',').map((extension) => extension.trim().toLowerCase()) : null;
  const files = changedFiles().filter((file) => !extensions || extensions.includes(path.extname(file).toLowerCase()));
  return files.length ? files : null;
}

// The argument array to run, or null when a {changed} placeholder found no file.
function resolveCommand(argv) {
  const command = [];
  for (const part of argv) {
    if (part === '{node}') {
      command.push(process.execPath);
    } else if (part === '{python}') {
      command.push(pythonInterpreter());
    } else {
      const expanded = expandChanged(part);
      if (!expanded) {
        return null;
      }
      command.push(...expanded);
    }
  }
  return command;
}

function isArgumentArray(value) {
  return Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === 'string');
}

// A check is one argument array or a list of them, run in order.
function commandsOf(checks, key) {
  const value = Object.hasOwn(checks, key) ? checks[key] : null;
  if (isArgumentArray(value)) {
    return [value];
  }
  if (Array.isArray(value) && value.length > 0 && value.every(isArgumentArray)) {
    return value;
  }
  throw new Error(`Unknown or invalid check: ${key}`);
}

function lastLines(text, count) {
  const lines = text.replace(/\s+$/, '').split(/\r?\n/);
  return lines.slice(-count).join('\n');
}

function saveLog(key, transcript) {
  const folder = path.join(LOCAL, 'checks');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${key.replace(/[^\w.-]/g, '_')}.log`);
  fs.writeFileSync(file, transcript, 'utf8');
  return toPosix(path.relative(ROOT, file));
}

// Why this run counts as a failure, or null when it passed.
function failureReason(result, output) {
  if (result.error) {
    return `cannot run: ${result.error.message}`;
  }
  if (result.status !== 0) {
    const hint = MISSING_TOOL.test(output)
      ? ' A tool is not installed. Ask the user before adding it as a dev dependency.'
      : '';
    return `failed with exit code ${result.status ?? result.signal}.${hint}`;
  }
  if (NO_TESTS_RAN.some((pattern) => pattern.test(output))) {
    return 'ran no tests. Check the test command and file pattern before claiming coverage.';
  }
  return null;
}

function runCheck(key, commands) {
  const startedAt = Date.now();
  const transcript = [];
  let ran = 0;
  for (const argv of commands) {
    const command = resolveCommand(argv);
    if (!command) {
      continue;
    }
    ran += 1;
    // stdin is closed so test runners such as vitest run once instead of watching.
    const result = runCommand(command, {
      cwd: ROOT, encoding: 'utf8', maxBuffer: OUTPUT_LIMIT_BYTES, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    transcript.push(`$ ${JSON.stringify(command)}\n${output}`);
    const reason = failureReason(result, output);
    if (reason) {
      const log = saveLog(key, transcript.join('\n'));
      logEvent('check', { name: key, ok: false, exitCode: result.error ? null : result.status,
        durationMs: Date.now() - startedAt, reason });
      console.error(lastLines(output, FAILURE_TAIL_LINES));
      throw new Error(`Check ${key} ${reason}\nFull output: ${log}`);
    }
  }
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (ran === 0) {
    logEvent('check', { name: key, ok: true, skipped: true, durationMs: Date.now() - startedAt });
    console.log(`${key} skipped: no changed files to check.`);
    return;
  }
  const log = saveLog(key, transcript.join('\n'));
  logEvent('check', { name: key, ok: true, exitCode: 0, durationMs: Date.now() - startedAt });
  console.log(`${key} passed in ${seconds}s (output: ${log}).`);
}

export function runChecks(config, names) {
  const checks = config.checks ?? {};
  const selected = names.length ? names : (config.default_checks ?? []);
  if (selected.length === 0) {
    throw new Error('Configure checks and default_checks in .harness/project.json first.');
  }
  const plan = selected.map((key) => [key, commandsOf(checks, key)]);
  for (const [key, commands] of plan) {
    runCheck(key, commands);
  }
}
