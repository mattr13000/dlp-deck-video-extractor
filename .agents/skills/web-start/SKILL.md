---
name: web-start
description: Plan a new web project, review its stack and agree on target devices before setup.
---

Use the shared agreement in `.harness/WORKFLOW.md` when installed. Before installation, use the agreement in the kit's `template/.harness/WORKFLOW.md`. Keep the target unchanged during planning.

1. Check what already exists. If the target contains an application, offer a read-only Adopt overview instead of scaffolding over it. For a disposable feature inside an app, use Explore.
2. Reuse answers already given. Ask about the audience, first useful journey, scope and constraints. Confirm a device target explicitly (desktop-only, desktop-first, mobile-first or multi-device). Ask about hosting, existing visual references and orchestration preferences only where relevant.
3. Challenge even an explicit stack choice. Weigh solo maintenance, skills, deployment, cost, performance and ecosystem fit. Explain the main tradeoff. Recommend a credible alternative only if it improves the fit.
4. Present one short setup proposal with outcome, exclusions, stack rationale, devices, files to create, new dependencies and first verification. Stop for approval. A stack preference alone does not authorize installation.
5. After approval, use the kit's existing installer preview and matching profile if installation is needed. Resolve conflicts before applying. In the installed project record the agreed target with `node .harness/run.mjs devices TARGET`. Scaffold only what was approved. Configure real project checks, verify the first journey within scope and report gaps. Set up Git only when authorized, following `.harness/conventions/delivery.md`. Offer to enable the harness Git hooks with `node .harness/run.mjs hooks --enable`.
