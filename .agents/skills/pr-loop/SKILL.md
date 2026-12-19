---
name: pr-loop
description: Loop a single or stacked pull request through checks, review comments, investigation, fixes, and pushes until green.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and active phase.** Read `CONTRIBUTING.md`, then inspect the active branch, open pull request, and stack state using the documented workflow and start at the active phase (including reply-only cycles when checks are green).
2. **Wait for triggered checks and post-check updates.** Run the documented check-wait workflow once per cycle and proceed to step 3 with its output (including on timeout).
3. **Evaluate readiness or resolve findings.** Check the latest review decision, top-level review summaries, and unresolved review threads without re-fetching data already returned in step 2. Treat open threads where the author commented last as settled once confirmed or after the post-check wait finishes without new replies.
   - When all triggered checks pass, no `CHANGES_REQUESTED` review remains active, and zero unanswered threads remain, mark the pull request green and finish (or advance upstack).
   - For outdated open threads with no author reply, confirm the fix commit from git history without reading source files inline (or include the thread in the `decide` batch below if uncertain) and reply citing the commit SHA.
   - Otherwise, read and run [`decide`](../decide/SKILL.md) across all failing checks, metadata errors, and unanswered comments for the active cycle (passing any prior confirmed summaries from earlier cycles, requiring `expert-eye` subagent investigation without reading source files inline for any failing code check or code comment, treating disagreement with a human reviewer as a human decision, and waiting for confirmation whenever grilling runs).
4. **Apply fixes, push, and reply.**
   - For every tracked repository file fix (code, tests, config, or docs, regardless of diff size), read and run [implement](../implement/SKILL.md) passing the step 3 `.scratch/` evidence report path(s) (and any confirmed grilling summary path) by reference. Never edit tracked files in the coordinator, emit file-level edit plans, or dispatch `implement/references/playbook.md` directly. Before pushing loop fixes, confirm you hold the step 3 `.scratch/` evidence report path(s) and a completed `implement` handoff plus QA outcome. If `implement` halts without completing, stop the loop without pushing.
   - Patch clear mechanical PR title or description violations.
   - Commit and push any new changes via [push](../push/SKILL.md).
   - Reply to resolved review threads (citing the fix commit SHA) and verified false positives (stating the verified reason).
5. **Repeat or halt.** After pushing changes, return to step 2 (up to 3 fix-and-push cycles per pull request or layer); after a reply-only or metadata-only cycle with checks already green, re-check readiness in step 3. Stop when every pull request in scope is green or after cycle 3 finishes without turning green.
6. **Write the report.** Read [`references/report.md`](references/report.md) and follow it.

## Notes

- Stay a thin coordinator across every cycle and handoff resume: never read implementation source files to diagnose findings or edit tracked repository files directly.
- **Nested invocation:** Skip step 6.
- **Dependent PR stack:** [`references/stacked-prs.md`](references/stacked-prs.md)
