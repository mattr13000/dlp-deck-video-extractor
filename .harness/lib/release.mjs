// Proposes releases and builds configured filtered releases without checking out main.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { git, gitPosition, gitValue, isInsideGit } from './git.mjs';
import { ROOT } from './project.mjs';
import { loadAll } from './tickets.mjs';

const INTEGRATION_BRANCH = 'dev';
const RELEASE_BRANCH = 'main';
const MAIN_REF = 'refs/heads/main';
const DEV_REF = 'refs/heads/dev';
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

function tagsOn(branch) {
  return git(['tag', '--merged', branch, '--list', 'v*', '--sort=-v:refname'])
    .split(/\r?\n/)
    .filter((tag) => parseVersion(tag.slice(1)));
}

// A filtered release holds none of the excluded paths. Tags made before exclusions still hold them.
function isFilteredRelease(tag, paths) {
  return paths.length > 0 && refExists(`${tag}^2`) &&
    paths.every((entry) => !refExists(`${tag}:${entry.replace(/\/$/, '')}`));
}

// The newest release tag, and the dev commit it was built from.
function lastRelease(paths) {
  const branch = paths.length && refExists(MAIN_REF) ? MAIN_REF : DEV_REF;
  const tag = tagsOn(branch)[0] ?? null;
  if (!tag || (isAncestor(tag, DEV_REF) && !isFilteredRelease(tag, paths))) {
    return { tag, base: tag };
  }
  const base = gitValue(['rev-parse', '--verify', '--quiet', `${tag}^2`]);
  if (!base || !isAncestor(base, DEV_REF)) {
    throw new Error(`Cannot find the development commit for release ${tag}.`);
  }
  return { tag, base };
}

function exclusions(config) {
  const paths = config.release?.exclude ?? [];
  if (!Array.isArray(paths) || paths.some((entry) => typeof entry !== 'string' ||
      /[\\:\x00-\x1f]/.test(entry) || entry.replace(/\/$/, '').split('/')
        .some((part) => !part || part === '.' || part === '..'))) {
    throw new Error('release.exclude must list literal paths relative to the repository root.');
  }
  return paths;
}

const RECONCILE = 'Follow "Reconcile work made on main" in the web-release skill.';

// True when the release merge only removed files from its dev parent, so main holds no work of its own.
function onlyRemovesFiles(source, release) {
  return git(['diff', '--name-only', '--diff-filter=d', source, release]).trim() === '';
}

function filteredStops(paths, main, dev) {
  const stops = [];
  if (!main) {
    stops.push('A filtered release needs an existing local main branch. Run "git branch main origin/main".');
  }
  if (main && git(['rev-list', '--no-merges', main, `^${dev}`]).trim()) {
    stops.push('main contains non-merge commits missing from dev. ' + RECONCILE);
  } else if (main && !isAncestor(main, dev)) {
    const source = gitValue(['rev-parse', '--verify', '--quiet', `${main}^2`]);
    const releaseTag = git(['tag', '--points-at', main, '--list', 'v*'])
      .split(/\r?\n/).some((tag) => parseVersion(tag.slice(1)));
    if (!releaseTag || !source || !isAncestor(source, dev) || !onlyRemovesFiles(source, main)) {
      stops.push(`main has merge work missing from dev and is not at a tagged filtered release. ${RECONCILE}`);
    }
  }
  const upstreams = new Set([
    gitValue(['rev-parse', '--symbolic-full-name', 'main@{upstream}']),
    refExists('refs/remotes/origin/main') ? 'refs/remotes/origin/main' : null,
  ]);
  for (const upstream of upstreams) {
    if (upstream && (!main || !isAncestor(upstream, main))) {
      stops.push(`main is behind or has diverged from ${upstream}. If it is only behind, stay on dev and run "git fetch origin main:main".`);
    }
  }
  if (git(['worktree', 'list', '--porcelain', '-z']).split('\0').includes(`branch ${MAIN_REF}`)) {
    stops.push('main is checked out in a worktree. Switch that worktree to another branch first.');
  }
  for (const entry of paths) {
    const object = `${dev}:${entry.replace(/\/$/, '')}`;
    const type = gitValue(['cat-file', '-t', object]);
    if (!type || (entry.endsWith('/') && type !== 'tree')) {
      stops.push(`Excluded path ${entry} is missing from dev. Restore it before releasing.`);
    }
  }
  return stops;
}

// Non-merge commits since the base, oldest first, as { hash, subject, type, breaking, tasks }.
// With `released`, commits already on that branch are left out too.
function commitsSince(base, released) {
  const range = [INTEGRATION_BRANCH, ...(base ? [`^${base}`] : []), ...(released ? [`^${released}`] : [])];
  const format = ['%h', '%s', '%b'].join('%x1f') + '%x1e';
  return git(['log', '--no-merges', '--reverse', `--format=${format}`, ...range])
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

function startChecks(paths, main, dev) {
  const stops = [];
  if (gitPosition().Branch !== INTEGRATION_BRANCH) {
    stops.push(`Switch to ${INTEGRATION_BRANCH}: releases start there (now on ${gitPosition().Branch}).`);
  }
  if (gitValue(['--no-optional-locks', 'status', '--porcelain']) !== null) {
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
  if (paths.length) {
    stops.push(...filteredStops(paths, main, dev));
  } else if (main && !isAncestor(main, dev)) {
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
  const paths = exclusions(config);
  const main = gitValue(['rev-parse', '--verify', '--quiet', MAIN_REF]);
  const dev = git(['rev-parse', DEV_REF]).trim();
  const stops = startChecks(paths, main, dev);
  let previous;
  try {
    previous = lastRelease(paths);
  } catch (error) {
    stops.push(error.message);
    throw new Error(['Release stopped:', ...stops.map((stop) => `- ${stop}`)].join('\n'));
  }
  const { tag, base } = previous;
  const commits = commitsSince(base, paths.length && tag ? main : null);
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
  return { tag, commits, proposal, devlog: devlogEntriesSince(base), tickets: ticketNotes(config, commits), warnings, main, dev };
}

export function applyRelease(config, { version } = {}) {
  const paths = exclusions(config);
  if (!paths.length || !version) {
    throw new Error('The --apply option requires release.exclude and an explicit --version X.Y.Z.');
  }
  const { main, dev, warnings } = releaseProposal(config, { version });
  if (main === dev) {
    throw new Error('Commit the release preparation on dev before applying the filtered release.');
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-release-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(directory, 'index') };
  const gitWithInput = (args, input) => execFileSync('git', args, {
    cwd: ROOT, env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();

  try {
    gitWithInput(['read-tree', dev]);
    gitWithInput(['--literal-pathspecs', 'rm', '-r', '--cached', '--', ...paths]);
    const tree = gitWithInput(['write-tree']);
    const tag = `v${version}`;
    const commit = git(['commit-tree', tree, '-p', main, '-p', dev, '-m', `chore: release ${tag}`]).trim();
    const tagger = git(['var', 'GIT_COMMITTER_IDENT']).trim();
    const annotated = gitWithInput(['mktag'], `object ${commit}\ntype commit\ntag ${tag}\ntagger ${tagger}\n\n${tag}\n`);

    // Check worktree occupancy again immediately before publishing either ref.
    const stops = startChecks(paths, main, dev);
    if (stops.length) {
      throw new Error(['Release stopped:', ...stops.map((stop) => `- ${stop}`)].join('\n'));
    }
    gitWithInput(['update-ref', '--stdin'], [
      `verify ${DEV_REF} ${dev}`,
      `update ${MAIN_REF} ${commit} ${main}`,
      `create refs/tags/${tag} ${annotated}`,
      '',
    ].join('\n'));
    return [`Released ${tag} locally on main at ${commit}.`, ...warnings.map((warning) => `Warning: ${warning}`)].join('\n');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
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
