# Verification by impact

- For a reproducible bug or a clear business rule, write a failing test first. Check the failure reason. Test observable behavior. Keep exploratory UI work flexible.
- Run quick local checks on affected files when available. Choose the smallest checks covering the risk. Use `node .harness/run.mjs check NAME` for a configured command. Check the profile before running defaults. Report missing checks. A failed check keeps its full output in `.harness/local/checks/NAME.log`: read it there instead of rerunning. A check that ran no tests fails: fix the command or pattern rather than claim coverage.
- When `lint` is configured, run it on code changes. Set `lint.tokens` in `.harness/project.json` once design token files exist. Mark a justified exception on its line with `// style-ok -- reason` or `color-literal-ok -- reason` in a comment.
- For a route change, test success, permissions and relevant errors. For persistence, verify the stored result and recovery. For UI, use targeted visual checks and relevant existing browser tests.
- Expand coverage for shared components, authentication, migrations, unexpected dependencies and uncertain scope. Combine related integration checks after merging work.
