// Rehearse the release CLI with real Git refs in disposable repositories.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../run.mjs', import.meta.url));
const config = JSON.parse(fs.readFileSync(new URL('../project.json', import.meta.url), 'utf8'));
const excluded = ['.github/', '.harness/', '.agents/', '.claude/', 'production/', 'AGENTS.md', 'CLAUDE.md'];

function fixture(t, project = config) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-test-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'project');
  fs.mkdirSync(root);
  const git = (...args) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const write = (file, value = 'fixture') => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), value);
  };
  const commit = (subject) => {
    git('add', '-A');
    git('commit', '-qm', subject);
  };
  const release = (...args) => spawnSync(process.execPath, [cli, 'release', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, HARNESS_ROOT: root },
  });
  const snapshot = () => [git('show-ref'), git('status', '--porcelain'), git('ls-remote', 'origin')];
  git('init', '-qb', 'main');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release@example.test');
  git('config', 'core.hooksPath', path.join(temp, 'empty-hooks'));
  write('app.txt', 'first');
  commit('chore: base');
  git('switch', '-qc', 'dev');
  for (const entry of excluded) {
    write(entry.endsWith('/') ? entry + 'sample' : entry);
  }
  write('.harness/project.json', JSON.stringify(project));
  write('tests/sample');
  write('app.txt', 'second');
  commit('feat: initial app');
  const remote = path.join(temp, 'remote.git');
  git('clone', '--bare', '--single-branch', '-qb', 'main', root, remote);
  git('remote', 'add', 'origin', remote);
  git('fetch', '-q', 'origin');
  return { temp, root, git, write, commit, release, snapshot };
}

function succeeds(result) {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function refuses(repo, message) {
  const before = repo.snapshot();
  const result = repo.release('--version', '0.2.0', '--apply');
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, message);
  assert.deepEqual(repo.snapshot(), before);
}

test('two filtered releases preserve the app tree, dev, the checkout and the remote', (t) => {
  assert.deepEqual(config.release.exclude, excluded);
  const { root, git, write, commit, release, snapshot } = fixture(t);
  const remote = git('ls-remote', 'origin');
  const verifyRelease = (version) => {
    const dev = git('rev-parse', 'dev');
    const main = git('rev-parse', 'main');
    const index = fs.readFileSync(path.join(root, '.git', 'index'));
    succeeds(release('--version', version, '--apply'));
    assert.equal(git('rev-parse', 'main^1'), main);
    assert.equal(git('rev-parse', 'main^2'), dev);
    assert.equal(git('rev-parse', 'dev'), dev);
    assert.equal(git('symbolic-ref', 'HEAD'), 'refs/heads/dev');
    assert.deepEqual(fs.readFileSync(path.join(root, '.git', 'index')), index);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('cat-file', '-t', 'v' + version), 'tag');
    assert.equal(git('rev-parse', 'v' + version + '^{}'), git('rev-parse', 'main'));
    const expected = git('ls-tree', '-r', 'dev').split('\n').filter((line) => {
      const file = line.split('\t')[1];
      return !excluded.some((entry) => entry.endsWith('/') ? file.startsWith(entry) : file === entry);
    });
    assert.deepEqual(git('ls-tree', '-r', 'main').split('\n'), expected);
    assert.equal(git('ls-remote', 'origin'), remote);
  };

  const before = snapshot();
  assert.match(succeeds(release()), /Proposed version: 0\.1\.0/);
  assert.deepEqual(snapshot(), before);
  verifyRelease('0.1.0');
  write('app.txt', 'third');
  write('.harness/sample', 'new harness');
  commit('fix: next app');
  const proposal = succeeds(release());
  assert.match(proposal, /Last release: v0\.1\.0/);
  assert.match(proposal, /Commits since v0\.1\.0: 1/);
  assert.match(proposal, /fix: next app/);
  assert.doesNotMatch(proposal, /initial app|chore: base/);
  verifyRelease('0.1.1');
});

test('filtered release refuses unsafe states without changing refs or work', (t) => {
  const repo = fixture(t);
  const { temp, root, git, write } = repo;
  write('app.txt', 'local edit');
  write('untracked.txt', 'untracked work');
  refuses(repo, /working tree is not clean/);
  assert.equal(fs.readFileSync(path.join(root, 'app.txt'), 'utf8'), 'local edit');
  assert.equal(fs.readFileSync(path.join(root, 'untracked.txt'), 'utf8'), 'untracked work');
  git('restore', 'app.txt');
  fs.unlinkSync(path.join(root, 'untracked.txt'));

  const other = path.join(temp, 'main-checkout');
  git('worktree', 'add', '-q', other, 'main');
  refuses(repo, /main is checked out/);
  git('worktree', 'remove', other);

  git('update-ref', 'refs/remotes/origin/main', 'dev');
  refuses(repo, /main is behind or has diverged/);
  git('update-ref', 'refs/remotes/origin/main', 'main');

  git('tag', 'v0.2.0', 'main');
  refuses(repo, /tag v0\.2\.0 already exists/);
  git('tag', '-d', 'v0.2.0');

  git('switch', '-q', 'main');
  git('merge', '--no-ff', '--no-commit', 'dev');
  write('merge-only', 'work recorded by the merge');
  repo.commit('chore: manual merge');
  git('switch', '-q', 'dev');
  refuses(repo, /merge work missing from dev/);

  git('switch', '-q', 'main');
  write('main-only');
  repo.commit('fix: main-only work');
  git('switch', '-q', 'dev');
  refuses(repo, /non-merge commits missing from dev/);

  git('rm', 'AGENTS.md');
  repo.commit('chore: remove development instructions');
  refuses(repo, /Excluded path AGENTS.md is missing from dev/);
});

test('work made on main is reconciled without repeating released entries', (t) => {
  const { root, git, write, commit, release } = fixture(t);
  write('production/devlog.md', '# Log\n\n## APP-1 (Old)\n- What: old\n');
  commit('docs: old entry');
  succeeds(release('--version', '0.1.0', '--apply'));
  git('switch', '-q', 'main');
  write('hotfix.txt');
  commit('fix: hotfix on main');
  git('switch', '-q', 'dev');
  assert.match(release().stderr, /Reconcile work made on main/);

  git('cherry-pick', 'main');
  git('merge', '-q', '-s', 'ours', 'main', '-m', 'chore: reconcile main');
  assert.ok(fs.existsSync(path.join(root, '.harness/project.json')));
  write('production/devlog.md', '# Log\n\n## APP-2 (New)\n- What: new\n\n## APP-1 (Old)\n- What: old\n');
  commit('docs: new entry');
  const proposal = succeeds(release());
  assert.match(proposal, /Last release: v0\.1\.0/);
  assert.match(proposal, /Commits since v0\.1\.0: 2/);
  assert.match(proposal, /## APP-2/);
  assert.doesNotMatch(proposal, /## APP-1|# Log/);
  assert.match(succeeds(release('--version', '0.1.1', '--apply')), /Warning: production\/release\.md is not filled in/);
  assert.equal(git('show', 'main:hotfix.txt'), 'fixture');
  assert.doesNotMatch(git('ls-tree', '--name-only', 'main'), /harness|production/);
});

test('a version tag does not hide work added by a manual merge on main', (t) => {
  const repo = fixture(t);
  const { git, write, commit } = repo;
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '--no-commit', 'dev');
  write('merge-only', 'work recorded by the merge');
  commit('chore: manual merge');
  git('tag', '-am', 'manual', 'v0.1.0');
  git('switch', '-q', 'dev');
  write('app.txt', 'third');
  commit('fix: next app');
  refuses(repo, /merge work missing from dev/);
});

test('without exclusions the original proposal and manual fast-forward flow work', (t) => {
  const repo = fixture(t, { ...config, release: undefined });
  const { git, release, snapshot } = repo;
  const before = snapshot();
  assert.match(succeeds(release()), /Proposed version: 0\.1\.0/);
  assert.deepEqual(snapshot(), before);
  refuses(repo, /requires release.exclude/);
  git('switch', '-q', 'main');
  git('merge', '--ff-only', 'dev');
  git('tag', '-am', 'first release', 'v0.1.0');
  git('switch', '-q', 'dev');
  repo.write('app.txt', 'next app');
  repo.commit('fix: next app');
  assert.match(succeeds(release()), /Last release: v0\.1\.0/);
  assert.match(succeeds(release()), /Commits since v0\.1\.0: 1/);
});
