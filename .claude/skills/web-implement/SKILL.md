---
name: web-implement
description: Implement an approved application ticket and verify its acceptance criteria.
---

Follow `.harness/WORKFLOW.md`.

For ticket work, run `node .harness/run.mjs ticket show ID`, read its Markdown plan and run `ticket start ID`. For a small direct fix, use the requested outcome. Map each criterion to an observable assertion and find the nearest existing tests. For a contract change trace callers and stale clients. Implement a small vertical slice using existing patterns.

Run the checks chosen by impact. Use web-qa only for relevant journey checks. Review the diff for unrelated edits, sensitive data and stale docs. Return a criterion-by-criterion result. Tick each box of the ticket's acceptance checklist only once its evidence exists, as `- [x] Requirement. Evidence: ...`. Leave a box unchecked rather than stretch it. When checks pass, record the evidence and run `ticket status ID verified --evidence "..."`. It is refused while a box is unchecked or names no evidence. Report any pending devlog work.
