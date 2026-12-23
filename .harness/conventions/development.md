# Production code

## File boundaries

Use the framework's conventions and the project's vocabulary. Find the nearest code and tests before adding files. Give each folder a clear purpose. Avoid catch-all helpers and duplicate variants. Update the code map when structure changes.

Start hand-written source files with a plain description of their job. Mention important boundaries when useful. Keep required directives, shebangs and legal notices in place. Skip generated files and formats without comments. Check the header before adding code. If a change falls outside it, find the right owner before widening the description.

Split when responsibilities change independently or when isolation improves testing or reuse. A long table of related settings can stay together. Propose broad cleanup separately.

## Names and flow

Prefer clear names even when long. Use verbs for actions, assertions for booleans and units for quantities. Prefer `maximumRetryDelayInSeconds` over `max`. Follow language idioms. Use comments for reasons the code cannot express.

Write the main function as an outline of meaningful steps. Keep related private functions together. Avoid numbered fragments, vague wrappers and speculative abstractions. Use one statement per line and follow the project's formatter.

Review long functions, nesting and complex branches together. Starting review signals are 50 function lines excluding blanks and comments, four parameters, depth three and cyclomatic complexity ten. Use the project's configured checks. Avoid splitting files to satisfy a line count.

## Settings and dependencies

Group adjustable values in a central configuration directory by domain. Keep design tokens in the design system and implementation constants beside the calculation. Name business limits. Simple checks such as an empty collection need no constant. Read secrets from the project's secret store or environment.

Check existing code, native features and installed packages first. If a new dependency is justified, follow the approval rule in the shared agreement before editing manifests or installing it.
