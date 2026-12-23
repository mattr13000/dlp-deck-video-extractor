# Shared working agreement

Claude and Codex can each lead a session. Use the user's language in conversation. Write project content in plain English, including comments, briefs, logs and commits. Preserve original text in localization, quotes, user data and raw prompts.

## Choose the next action

- A clear small fix authorizes the scoped edit and focused checks. Respect requests to plan first. A review or diagnosis stays read-only.
- For a significant feature, check assumptions and point out omissions. Show a short plan with outcomes, exclusions and risks. Wait for approval before coding. Split work by testable outcomes. Detail only the next ticket. Handle technical subtasks yourself.
- Ask one question at a time. Recommend a choice and explain its impact. With three or more open choices, offer a decision form as described in `.harness/conventions/decisions.md`. Otherwise stay in chat. Honor prior answers within their scope. Ask again for material scope changes.

## Select context

Use the smallest relevant route. Run `node .harness/context.mjs SKILL [PATH ...]` from the project root. Add `--area frontend` or `--area backend` for the layers touched. Repeat for both. Use `--client claude` to list the Claude copy. Both copies have the same content. The command lists paths. Read those needed for the current step, skipping files already in context.

| Request | Skill |
| --- | --- |
| Plan a new project | web-start |
| Understand an existing project, read-only | web-adopt |
| Try an idea in an existing project, including YOLO or throwaway work | web-explore |
| Plan a feature | web-feature |
| Design production components or review a mockup | web-design-system |
| Fix or implement | web-implement |
| Run tickets in parallel with workers | web-orchestrate |
| Check a user journey | web-qa |
| Review changes | web-review |
| Resume or switch leads | web-resume |
| Prepare a release | web-release |

If the tool is unavailable, open the matching skill directly, for example `.agents/skills/web-review/SKILL.md` or its Claude copy. Under `.harness/conventions/`, read development and verification for implementation or review, frontend or backend for the layers touched, and delivery for Git work. Read applicable project instructions and optional `HARNESS.md` files along the affected paths, from general to specific. Recheck when entering another module. Local conventions refine the common rules within their scope.

Read `.harness/project.json` for stack, checks and any configured guide. Use `.harness/devices.json` for agreed screen targets when present. Use the relevant parts of the guide, code map, active ticket, diff and nearby tests. Leave unrelated history, other skills and raw prompt logs out of the task.

## Respect boundaries

- Preserve unrelated edits. Use one writer per checkout. A local exception stays local. Do not turn it into a project rule without consent.
- Ask before adding any runtime or development dependency. Explain purpose, alternatives, maintenance, size, license and security. An explicit approval in the plan counts.
- Before delegation, propose roles, models, file ownership, dependencies and checks. Wait for approval. Isolate parallel workers in separate worktrees. Give each a scoped brief and review the combined result. For parallel tickets, follow web-orchestrate.
- Never commit directly on `main`, except the initial commit of an approved new repository. Only delegated workers may commit their scoped work without a separate request, on their own temporary branches. Get approval for all other commits, integration, tagging, push, publication, deployment and external ticket edits. Enable the harness Git hooks only with user approval, and never skip them with `--no-verify` unless the user asks. Before Git work read `.harness/conventions/delivery.md`.
- Never weaken checks to pass. Use isolated fixtures and redact evidence. Match verification to impact. Only explore a browser interactively when the user asks.

## Release

With `release.exclude` configured, use `node .harness/run.mjs release --version X.Y.Z --apply` on `dev` to create the filtered `main` commit and annotated tag locally. Never merge `dev` into `main` or `main` into `dev` by hand. Fast-forwarding `dev` to the released `main` deletes the excluded paths before any Git hook can intervene. Start work branches from `dev`, never from a filtered `main`: merging one into `dev` deletes the same paths. For work already made on `main`, follow "Reconcile work made on main" in web-release. Projects without exclusions keep the fast-forward release workflow.

## Report and resume

Keep routine bookkeeping quiet. Report changed behavior, what passed, failed, was skipped or remains unverified, and risks. Distinguish technical readiness from user acceptance. Record open product choices under the ticket's `## Open decisions` and ask about those that block the work. In the final report, list the product choices you made without the user and the option you took, so the user can confirm or change them, and add them to the ticket's `## Open decisions`.

Track production work in local tickets with `node .harness/run.mjs ticket ...`. They are shared by every worktree of the repository and stay out of Git. Never edit the ticket JSON by hand. Set `done` or `dropped` only after the user accepts, and record their words with `--accepted`. Use `--take-over` and `ticket release` only with user approval.

At meaningful transitions during authorized production work, save progress with `node .harness/run.mjs checkpoint --task "ID and title" --done "verified result" --next "next action" --blocked "open decision or none"`. Skip writes during read-only tasks and skip checkpoints in Explore. At handoff follow web-resume.
