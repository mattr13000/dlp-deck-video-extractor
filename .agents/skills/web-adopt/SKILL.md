---
name: web-adopt
description: Give a read-only overview of an existing web application.
---

This first pass is read-only. Before installation use the kit's `template/.harness/WORKFLOW.md`. An installed project uses `.harness/WORKFLOW.md`. No project profile is required for diagnosis.

Read project instructions and inspect the tree, documentation, manifests, launchers, CI and nearby tests. Follow one representative action from UI through API and storage when possible. Check visible work in progress, TODOs and relevant boundaries such as empty input, failure recovery or interrupted writes. Keep secrets and personal data out of the report.

Give a short overview of the product and architecture. Cover features, open work, problems and edge cases. Cite paths for important observations. Separate confirmed facts, suspected issues and unknowns. A test file proves coverage intent, not that tests pass.

Stop for feedback. Do not run project code, tests, builds or setup. Do not write files, checkpoints, fixes or a backlog. Do not propose tickets.

Only if the user later asks for setup, confirm target devices, review existing instructions and checks, preview installation and obtain approval before applying it. After setup, record the agreed target with `node .harness/run.mjs devices TARGET` using desktop-only, desktop-first, mobile-first or multi-device.
