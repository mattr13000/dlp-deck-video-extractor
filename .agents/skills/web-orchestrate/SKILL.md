---
name: web-orchestrate
description: Run ready tickets in parallel with worker agents, each in its own worktree, then review and integrate them. Use when the user asks to orchestrate, parallelize or delegate tickets, even in one word such as "orchestrate" or "parallélise".
---

Follow `.harness/WORKFLOW.md`. You are the lead: you propose, brief, review and integrate. Workers write the code.

## 1. Settings

Run `node .harness/run.mjs orchestration`. If it is not set, ask the user once, in one message, with your recommendation for each: the worker client and model (or `auto`: you choose per batch and say why), the reviewer client and model (or `auto`, or none: you review), and how many workers run at once (3 by default). Save the answer:

    node .harness/run.mjs orchestration --worker "codex MODEL" --reviewer "claude MODEL" --max 3

Copy model names exactly as the user writes them. A different choice for one run applies to that run only and is not saved.

## 2. Propose a batch

Run `node .harness/run.mjs tickets --parallel`. Show the first batch as a short table: ticket, title, worker client and model, affected files. Tickets under "Brief first" lack affected files or an acceptance checklist: offer to complete them, since a worker cannot work alone without them. Name the tickets that wait and why. Stop for approval. It covers this batch only.

## 3. Launch the workers

Start every approved worker at once with the client's own delegation tool, each in an isolated worktree and with the chosen model. Give each one this brief, in English:

- Ticket ID and title. Run `node .harness/run.mjs ticket show ID` and read the whole plan file.
- In your worktree, create the branch `work/ID` from `dev`, then run `node .harness/run.mjs ticket start ID`.
- Change only the ticket's affected files. If the work needs another file, stop and report.
- Follow `.harness/WORKFLOW.md` and the web-implement skill. Commit on `work/ID` only, with its devlog entry. Never merge, push or switch to another branch.
- Run the relevant checks, tick each acceptance box with its evidence, and set `verified` only when every box is ticked.
- Stop and report on a missing product decision, a file outside the scope, a check you cannot fix within the scope or a new dependency.
- Report the commits, each check and its result, unticked boxes, product choices you made and open questions.

Do not do their work while they run.

## 4. Review

For each finished worker, run `node .harness/run.mjs ticket scope ID work/ID`. Report files outside the scope, unticked boxes and failed checks. With a reviewer configured, give it the ticket, `git diff dev...work/ID` and the scope report: it follows web-review and changes nothing. Send findings back to the worker, or to a new one with the same brief and the findings.

## 5. Integrate

Propose the merge order, dependencies first. With approval, merge one branch at a time with `git merge --no-ff work/ID` on `dev` and run the default checks after each merge. Stop on a conflict or a failed check and report. List the product choices workers made for the user to confirm.

## 6. Clean up

With approval, remove each merged worktree with `git worktree remove PATH` and its branch with `git branch -d work/ID`. Save a checkpoint, then propose the next batch.
