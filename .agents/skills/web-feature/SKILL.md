---
name: web-feature
description: Turn a web or app feature idea into a scoped journey and an actionable ticket.
---

Follow `.harness/WORKFLOW.md`.

Start with who needs what and the smallest observable outcome. Decide open UX choices with the user. Trace entry, action, saved state and return. Cover relevant empty, busy, error, retry, offline and permission states. Identify API shape, ownership of validation, keyboard path and copy changes.

After the plan is approved, create each ticket with `node .harness/run.mjs ticket new TITLE [--depends-on ID]` and fill its user view: outcome, scope, exclusions, impact, source and risks. Write each requirement as an unchecked box under `## Acceptance checklist`, testable and seen from the user's side. When the ticket is selected, inspect the code and complete the technical brief: `Depends on:`, `## Affected files` with one path per line, boundaries, checks, stop conditions and expected evidence. A ready ticket must stand on its own.
