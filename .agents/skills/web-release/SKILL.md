---
name: web-release
description: Release a new version of the app, from version choice and changelog to main, tag, push and delivery checks.
---

Follow `.harness/WORKFLOW.md`. Run the steps in order. Stop and report whenever a "Stop if" condition is met. Never work around a failed step.

## When to run it

Only when the user explicitly asks for a release. The request covers steps 1 to 7 for that one version. Push and delivery (step 8) need their own explicit approval unless the request named them, as in "release and deploy". Approval for one release does not cover the next.

How it works: each release is a commit `chore: release vX.Y.Z` on `dev` plus an annotated tag `vX.Y.Z` on `main`. `main` moves only by fast-forward to `dev`, so it is always an exact copy of a released `dev` commit. Project-specific parts (version source, changelog file, checks, delivery, rollback) live in `production/release.md`. If it still has "not set" lines, fill them in with the user before step 3.

## 1. Check the starting point

```sh
git switch dev
git status --short
git fetch origin
node .harness/run.mjs release
```

Skip the fetch when the repository has no remote. The release command is read-only. It refuses with every stop condition it finds: not on `dev`, uncommitted work (it belongs to the user: report it, do not stash it), `dev` behind its upstream, `main` holding commits that are not on `dev`, nothing new since the last tag, or the tag already existing.

## 2. Choose the version

Use the version the command proposes. A `feat` commit since the last tag bumps the middle digit and resets the last one. Anything else bumps the last digit. If the user names a version, pass it with `--version X.Y.Z`. Never move to `1.0.0` or a new major on your own: ask, even when the command reports breaking changes. Note the tickets it lists for the commit message, and report verified tickets still awaiting user acceptance.

## 3. Write the changelog and get it approved

Add one entry for the new version in the changelog file of `production/release.md`, and nothing older. Never edit the entries of past releases.

    ## X.Y.Z — YYYY-MM-DD
    - One short line per change the audience notices.
    - Stability and performance improvements.

The source is the devlog entries the command listed. The devlog is for developers, the changelog for the audience of `production/release.md`: rewrite each entry, never copy it. For each entry ask: does the audience notice it?

- Yes: one line, one sentence, in their terms. Say what changed and, if it helps, what it replaces. A line may start with the feature it is about, as in "Search: …".
- No (refactor, tests, typing, tooling, docs): never described. All such work together becomes one vague line at the end, such as "Stability and performance improvements." Leave it out only if the release has no such work.

Never write tuning values, file names, configuration keys, ticket IDs or agent names. Examples, devlog to changelog:

- APP-14, search input debounced to 300 ms and stale responses dropped → `Search results no longer flicker while you type.`
- APP-17, the API client moved to TypeScript → no line of its own, covered by "Stability and performance improvements."

Then stop and show the whole entry to the user. Wait for an explicit approval. If they ask for changes, edit and show it again. Do not run step 4 or later until the text is approved.

## 4. Bump the version

Run the bump command of `production/release.md`, for example `npm version X.Y.Z --no-git-tag-version`. Skip this step when the tag alone carries the version. Change no other field.

## 5. Verify

Run the release checks of `production/release.md`, the full test suite and the build, then the version check it names. Stop if a check fails, the build fails or the built version does not match. Do not skip or disable a failing check. Report the output.

## 6. Commit on dev

```sh
git add <version files> <changelog file>
git commit -m "chore: release vX.Y.Z" -m "<one line naming what ships, with the tickets>"
```

A `chore` commit needs no devlog entry and no `Task:` line.

## 7. Move main and tag

```sh
git switch main
git merge --ff-only origin/main
git merge --ff-only dev
git tag -a vX.Y.Z -m "vX.Y.Z: <short summary>"
git switch dev
```

Skip `origin/main` when there is no remote. Stop if either fast-forward fails: `main` holds commits that are not on `dev`. Switch back to `dev` and report. The user decides how to reconcile them. Stop if the tag already exists.

## 8. Push and deliver

Only with approval for this release:

```sh
git push origin dev main vX.Y.Z
```

Then follow the delivery channel of `production/release.md`. Never force-push, and never move or delete a pushed tag.

## 9. Report and follow up

Tell the user the version, the commit, the tag, and what was pushed or not. Give the delivery check of `production/release.md` and what the release interrupts. Shipped tickets keep their status: report those still awaiting acceptance. Save a checkpoint.

## If the delivery goes wrong

Use the fastest rollback of `production/release.md`, which is usually the user's to do. In Git, ship the fix as a new patch release through this same procedure.
