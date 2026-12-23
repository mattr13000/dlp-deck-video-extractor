---
name: web-resume
description: Resume work after a session change or handoff between Claude and Codex.
---

Follow `.harness/WORKFLOW.md`.

Run `node .harness/run.mjs resume`. Read the checkpoint's ticket with `ticket show ID`, its Markdown plan, latest related devlog entry and relevant diff. Compare branch, uncommitted files and current evidence with the checkpoint. Resolve contradictions using the working tree and explicit user decisions. Do not assume approval from an old plan.

Summarize the last verified result, any blocker, tickets awaiting user acceptance, tickets held by a removed worktree and the next concrete action. Continue the requested work when authorized. Save a fresh checkpoint at the next handoff without credentials or personal data.
