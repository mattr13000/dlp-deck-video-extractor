# Release sheet

The project-specific half of the web-release procedure. Fill in every "not set" line with the user before the first release. web-release reads this file at each step.

## Version

- Version source: not set (for example `package.json`, or the Git tag alone)
- Bump command: not set (for example `npm version X.Y.Z --no-git-tag-version`)
- Version check after the build: not set (for example the version shown in the footer, or a `/version` route)

## Changelog

- File: not set (for example `CHANGELOG.md`, or one file per version under `src/changelog/`)
- Audience: not set (for example users of the app, or other developers)
- Format: one `## X.Y.Z — YYYY-MM-DD` heading per release, newest first, one short line per change the audience notices.

## Checks before a release

- Commands: not set (for example `node .harness/run.mjs check lint test build`)

## Delivery

- Channel: not set (for example a host that deploys on each push to `main`, a package registry, or none)
- What a release interrupts: not set (for example open sessions, background jobs)
- How to check the delivered version: not set

## Rollback

- Fastest rollback and who does it: not set (for example redeploy the previous build from the host dashboard, done by the user)
- In Git: ship the fix as a new patch release through the same procedure. Never move or delete a pushed tag.
