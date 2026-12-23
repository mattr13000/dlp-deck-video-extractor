---
name: web-explore
description: Quickly prototype a feature, UI variant or technical idea inside an existing app, or compare visual variants side by side, when the user asks for disposable, exploratory, YOLO or quick-and-dirty work.
---

Use the isolation rules in `.harness/WORKFLOW.md`. This is a side experiment in an existing project. Never bootstrap an empty directory or install the harness as part of Explore.

Start directly from the user's idea. Read only the relevant screens, assets, tokens or interfaces for reference. Review a supplied mockup for important gaps before coding. Skip production plans, tickets, checkpoints, lint, test suites, documentation and Git operations.

Run `node .harness/run.mjs explore NAME` with a short lowercase slug. Write only inside the returned directory. To iterate on a previous experiment, add `--existing` and check for redirected paths inside it before editing. Never replace another experiment.

To compare visual directions, critique a supplied mockup first: name its main gaps in hierarchy, states, accessibility and small screens. Then run `node .harness/run.mjs explore NAME --variants 10`, or the count the user asked for. Fill each `<template class="variant">` in the returned page with one complete variant, a short title and the direction it explores. Make the directions clearly different in layout, density, hierarchy or tone, not color swaps. Put shared tokens and sample data styles in the `shared` template. The user marks favorites and pastes back `VARIANTS NAME` then `favorites = 3, 7 | comment`. To refine favorites, write a new page under a new name so earlier marks keep their meaning.

Make the smallest runnable example. For a visual idea, prefer a self-contained `index.html` with local assets, mock data and simulated interactions. For a technical question, isolate the operation with synthetic inputs. Avoid live services, credentials and production writes. Dependency and external action approvals still apply.

Give the path, how to try it and what is simulated. Let the user iterate, set it aside or promote the idea. Keep abandoned work unless deletion is requested. Promotion returns to normal planning and approval. Reimplement the approved behavior under production rules. Never copy a prototype into production automatically.
