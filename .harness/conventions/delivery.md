# Tickets and Git

Record the finishing commit in a ticket's evidence before setting `verified`. The versioned devlog is the durable record of delivered work. Run `node .harness/run.mjs tickets board --open` for a read-only overview in the browser. Run `node .harness/run.mjs tickets export FILE` before moving to another machine.

Use `dev` for routine integration, a dedicated branch for a large feature and isolated branches for parallel workers. Check the actual branch first. If the project uses a different layout, ask before changing it. For an approved new repository, make the initial commit on `main`, then create `dev` from it. Preserve intermediate commits with ordinary merges. Follow approval boundaries in the shared agreement.

With `release.exclude` configured, use `node .harness/run.mjs release --version X.Y.Z --apply` on `dev` to create the filtered `main` commit and annotated tag locally. Never merge `dev` into `main` or `main` into `dev` by hand. Fast-forwarding `dev` to the released `main` deletes the excluded paths before any Git hook can intervene. Start work branches from `dev`, never from a filtered `main`: merging one into `dev` deletes the same paths. For work already made on `main`, follow "Reconcile work made on main" in web-release. Projects without exclusions keep the fast-forward release workflow.

Use conventional commits. For `feat`, add a separate `Task: PREFIX-12` line using the project prefix. A `fix` from a ticket adds its line too. A quick fix requested directly needs no ticket: commit it as `fix` without a `Task:` line. Whenever a `Task:` line is present, stage a matching entry at the top of `production/devlog.md` in the same commit.

    ## PREFIX-12 (Title)
    - What: Observable change
    - Why: User impact or decision
    - Next: Remaining work or none

Run `node .harness/run.mjs commit-check <message-file>` on the proposed message and staged diff. When the harness hooks are enabled, Git runs it on every commit. It checks structure only. Review the content and file scope yourself.
