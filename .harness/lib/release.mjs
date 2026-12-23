// Read-only release proposal: the start checks and version choice of web-release steps 1 and 2.
// Never writes, tags, merges, fetches or pushes. Reports every stop condition at once.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { git, gitPosition, gitValue, isInsideGit } from './git.mjs';
import { ROOT } from './project.mjs';
import { loadAll } from './tickets.mjs';

const INTEGRATION_BRANCH = 'dev';
const RELEASE_BRANCH = 'main';
const DEVLOG = 'production/devlog.md';
const RELEASE_SHEET = 'production/release.md';
const FIRST_VERSION = '0.1.0';
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const FIELD_SEPARATOR = '\x1f';
const RECORD_SEPARATOR = '\x1e';

function parseVersion(text) {
  const match = SEMVER.exec(text);
  return match ? match.slice(1, 4).map(Number) : null;
}

function compareVersions(first, second) {
  return first.map((part, index) => part - second[index]).find((difference) => difference !== 0) ?? 0;
}

function isAncestor(older, newer) {
  return spawnSync('git', ['merge-base', '--is-ancestor', older, newer], { cwd: ROOT }).status === 0;
}

function refExists(ref) {
  return gitValue(['rev-parse', '--verify', '--quiet', ref]) !== null;
}

// The newest vX.Y.Z tag reachable from the integration branch, or null before the first release.
function lastReleaseTag() {
  const tags = (gitValue(['tag', '--merged', INTEGRATION_BRANCH, '--list', 'v*', '--sort=-v:refname']) ?? '')
    .split(/\r?\n/)
    .filter((tag) => parseVersion(tag.slice(1)));
  return tags[0] ?? null;
}

// Non-merge commits since the tag, oldest first, as { hash, subject, type, breaking, tasks }.
function commitsSince(tag) {
  const range = tag ? `${tag}..${INTEGRATION_BRANCH}` : INTEGRATION_BRANCH;
  const format = ['%h', '%s', '%b'].join('%x1f') + '%x1e';
  return git(['log', '--no-merges', '--reverse', `--format=${format}`, range])
    .split(RECORD_SEPARATOR)
    .map((record) => record.replace(/^\s+/, ''))
    .filter(Boolean)
    .map((record) => {
      const [hash, subject, body = ''] = record.split(FIELD_SEPARATOR);
      const header = subject.match(/^(\w+)(?:\([^)]*\))?(!)?:\s/);
      return {
        hash, subject, type: header?.[1] ?? null,
        breaking: Boolean(header?.[2]) || /^BREAKING[ -]CHANGE:/m.test(body),
        tasks: [...body.matchAll(/^Task:\s*([A-Z][A-Z0-9]*-\d+)\s*$/gm)].map((match) => match[1]),
      };
    });
}

// A feat since the last tag bumps the middle digit, anything else the last one.
// A new major and 1.0.0 are always the user's call, so they are never proposed.
function proposeVersion(tag, commits) {
  if (!tag) {
    return { version: FIRST_VERSION, reason: 'first release' };
  }
  const [major, minor, patch] = parseVersion(tag.slice(1));
  const features = commits.filter((commit) => commit.type === 'feat').length;
  if (features) {
    return { version: `${major}.${minor + 1}.0`, reason: `minor: ${features} feat commit(s)` };
  }
  return { version: `${major}.${minor}.${patch + 1}`, reason: 'patch: no feat commit' };
}

// Lines the integration branch added to the devlog since the tag: the entries of this release.
function devlogEntriesSince(tag) {
  if (!refExists(`${INTEGRATION_BRANCH}:${DEVLOG}`)) {
    return [];
  }
  if (!tag) {
    return git(['show', `${INTEGRATION_BRANCH}:${DEVLOG}`]).split(/\r?\n/).filter((line) => /^(##|-) /.test(line));
  }
  return git(['diff', '--no-color', '--unified=0', tag, INTEGRATION_BRANCH, '--', DEVLOG])
    .split(/\r?\n/)
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1))
    .filter((line) => line.trim() !== '');
}

function packageVersion() {
  const file = path.join(ROOT, 'package.json');
  if (!fs.existsSync(file)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

function startChecks() {
  const stops = [];
  if (gitPosition().Branch !== INTEGRATION_BRANCH) {
    stops.push(`Switch to ${INTEGRATION_BRANCH}: releases start there (now on ${gitPosition().Branch}).`);
  }
  if (gitValue(['status', '--porcelain']) !== null) {
    stops.push('The working tree is not clean. Uncommitted work belongs to the user: report it, do not stash it.');
  }
  const upstream = gitValue(['rev-parse', '--abbrev-ref', `${INTEGRATION_BRANCH}@{upstream}`]);
  if (upstream) {
    const [ahead, behind] = (gitValue(['rev-list', '--left-right', '--count', `${INTEGRATION_BRANCH}...${upstream}`]) ?? '0 0')
      .split(/\s+/).map(Number);
    if (behind) {
      stops.push(`${INTEGRATION_BRANCH} is behind ${upstream} by ${behind} commit(s)${ahead ? ' and has diverged' : ''}.`);
    }
  }
  if (refExists(RELEASE_BRANCH) && !isAncestor(RELEASE_BRANCH, INTEGRATION_BRANCH)) {
    stops.push(`${RELEASE_BRANCH} has commits that are not on ${INTEGRATION_BRANCH}: it cannot move by fast-forward. The user decides how to reconcile them.`);
  }
  return stops;
}

function ticketNotes(config, commits) {
  const shipped = new Set(commits.flatMap((commit) => commit.tasks));
  return loadAll(config)
    .filter(({ state }) => shipped.has(state.id) || state.status === 'verified')
    .map(({ state }) => ({ id: state.id, title: state.title, status: state.status, shipped: shipped.has(state.id) }));
}

// Everything web-release needs for steps 1 and 2, or an error listing every stop condition.
export function releaseProposal(config, { version: requested } = {}) {
  if (!isInsideGit() || !refExists(INTEGRATION_BRANCH)) {
    throw new Error(`A release needs a Git repository with a ${INTEGRATION_BRANCH} branch.`);
  }
  const stops = startChecks();
  const tag = lastReleaseTag();
  const commits = commitsSince(tag);
  if (!commits.length) {
    stops.push(`Nothing new since ${tag}.`);
  }
  const proposal = proposeVersion(tag, commits);
  if (requested) {
    const parsed = parseVersion(requested);
    if (!parsed) {
      stops.push(`${requested} is not a version of the form X.Y.Z.`);
    } else if (tag && compareVersions(parsed, parseVersion(tag.slice(1))) <= 0) {
      stops.push(`${requested} is not newer than ${tag}.`);
    }
    proposal.version = requested;
    proposal.reason = 'named by the user';
  }
  if (refExists(`refs/tags/v${proposal.version}`)) {
    stops.push(`The tag v${proposal.version} already exists.`);
  }
  if (stops.length) {
    throw new Error(['Release stopped:', ...stops.map((stop) => `- ${stop}`)].join('\n'));
  }
  const warnings = [];
  if (commits.some((commit) => commit.breaking)) {
    warnings.push('Breaking changes found. A new major (or 1.0.0) is the user\'s decision: ask before choosing it.');
  }
  const current = packageVersion();
  if (current && tag && current !== tag.slice(1)) {
    warnings.push(`package.json says ${current}, the last tag is ${tag}.`);
  }
  const sheet = path.join(ROOT, RELEASE_SHEET);
  if (!fs.existsSync(sheet) || /:\s*not set\s*$/im.test(fs.readFileSync(sheet, 'utf8'))) {
    warnings.push(`${RELEASE_SHEET} is not filled in. Fill it in with the user before step 3.`);
  }
  return { tag, commits, proposal, devlog: devlogEntriesSince(tag), tickets: ticketNotes(config, commits), warnings };
}

export function formatProposal({ tag, commits, proposal, devlog, tickets, warnings }) {
  const lines = [
    `Last release: ${tag ?? 'none'}`,
    `Proposed version: ${proposal.version} (${proposal.reason})`,
    '',
    `Commits since ${tag ?? 'the start'}: ${commits.length}`,
    ...commits.map((commit) => `  ${commit.hash} ${commit.subject}${commit.tasks.length ? ` (${commit.tasks.join(', ')})` : ''}`),
    '',
    `Devlog entries since ${tag ?? 'the start'}:`,
    ...(devlog.length ? devlog.map((line) => `  ${line}`) : ['  none']),
  ];
  if (tickets.length) {
    lines.push('', 'Tickets:');
    for (const ticket of tickets) {
      const note = ticket.status === 'verified' ? ', awaiting user acceptance' : '';
      lines.push(`  ${ticket.id} ${ticket.status}${note}${ticket.shipped ? '' : ', not in this release'}: ${ticket.title}`);
    }
  }
  if (warnings.length) {
    lines.push('', 'Warnings:', ...warnings.map((warning) => `  ${warning}`));
  }
  lines.push('', 'Next: write the changelog from the devlog entries and get it approved (web-release step 3).');
  return lines.join('\n');
}
