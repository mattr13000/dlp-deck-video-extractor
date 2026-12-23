# Release sheet

Use this sheet with the web-release procedure.

## Version and changelog

- The annotated Git tag `vX.Y.Z` carries the release version. Skip the code version bump.
- Create `CHANGELOG.md` at the repository root with the first release. Write it for app users. Put the newest entry first under `## X.Y.Z — YYYY-MM-DD`, with one short line per visible change. Get the user's approval for the entry before preparing the release commit on `dev`.

## Release checks and publication

1. On a clean `dev`, fetch `origin` and start with the dry run. Run `node .harness/run.mjs release` to see the proposed version. To check a specific version, run `node .harness/run.mjs release --version X.Y.Z`, using the chosen version in place of `X.Y.Z`.
2. Run `node .harness/run.mjs check test test-ui lint`. Launch with `start.bat` or `./start.sh` and open `/api/health` on the local server. Its `version` must match the first seven characters of the checked-out commit. The app runs from source and has no separate build step.
3. Commit the approved changelog on `dev`. Rerun the dry run with the chosen version. With the user's release approval, run `node .harness/run.mjs release --version X.Y.Z --apply` on `dev`. This creates the filtered local `main` commit and annotated tag together. It leaves out `.github/`, `.harness/`, `.agents/`, `.claude/`, `production/`, `AGENTS.md` and `CLAUDE.md`.
4. The maintainer running the release pushes with `git push origin dev main vX.Y.Z` once the user approves publication. Confirm that GitHub shows the tag and `main` at the same commit, then check a launched copy of the delivered code. Keep `main` as the GitHub default branch and advance it only through the filtered release command.

## Delivery

- ZIP users choose **Code > Download ZIP** on GitHub's `main` branch, extract into a new folder, and launch from there. Keep the old folder. To carry over local settings, history and resumable jobs, copy the old `data/` folder after the server stops.
- Git users with a clean checkout run `git switch main` and `git pull --ff-only origin main`, then launch again. Both groups update manually.
- The banner checks GitHub's default branch, so publishing `main` makes the released code visible to the check. It checks at startup and then daily, with results cached by local version. Git copies compare their startup commit with `origin`'s remote HEAD. Matching commits clear the banner. With differing commits, the banner appears if the remote has a non-merge commit absent locally or if Git cannot read the revision range. ZIP copies compare the default-branch commit's committer date with the newest watched Python file timestamp and show the banner if the remote is more than one hour newer.
- Wait for downloads and installs to finish before stopping the old server. The restart disconnects open app tabs and stops active work. Interrupted downloads can be resumed when their journal and partial files are available. Starting a different copy on the same port may offer to stop a busy server. Close the old copy before launching the new one.
- Git users compare `git rev-parse HEAD` with `git rev-parse "vX.Y.Z^{commit}"` after fetching tags, then check the first seven characters in `/api/health`. ZIP users can download the source ZIP for the exact tag on GitHub and launch that copy. Check its top changelog entry and confirm that `/api/health` responds on the new server. For ZIP installs the health version is a file timestamp, so use the archive's tag to identify the release.

## Rollback

- The user stops the current server first. ZIP users relaunch the previous folder they kept, or extract and launch the source ZIP from the previous tag. Keep the current folder and its data for recovery.
- Git users with a clean checkout fetch tags and run `git switch --detach vX.Y.Z` with the previous tag, then relaunch. To resume updates, switch back to `main` and pull with `git pull --ff-only origin main`.
- For everyone, the maintainer restores the working app changes on `dev` by reverting the faulty changes there, updates the changelog and ships a new patch through the same approved filtered release procedure. Preserve the development files and changelog history. Never force-push or move or delete a pushed tag.
