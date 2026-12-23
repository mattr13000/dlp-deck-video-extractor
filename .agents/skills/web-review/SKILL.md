---
name: web-review
description: Review a web application diff for behavioral regressions and missing evidence.
---

Follow `.harness/WORKFLOW.md`.

Read the ticket, diff and nearby callers. Trace changed inputs through validation, permissions, persistence and output. Check concurrency, cancellation, stale clients, data exposure in logs, focus, translations and error recovery where relevant. Check if tests would fail on the prior bug.

Report actionable findings by severity with file, line, trigger, impact and the smallest verification step. Separate questions and untested areas. If clean, state what was checked.
