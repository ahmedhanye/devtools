---
name: pr-loop
description: Loop a single or stacked pull request through checks, review comments, investigation, fixes, and pushes until green.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and active phase.** Read `CONTRIBUTING.md`, then inspect the active branch, open pull request, and stack state using the documented workflow and start at the active phase (including reply-only cycles when checks are green).
2. **Wait for checks and resolve findings.** Run the documented check-wait workflow once per cycle (continuing on timeout) and evaluate readiness from its output (treating author-last threads as settled once the post-check wait finishes).
   - If all triggered checks pass, no `CHANGES_REQUESTED` review remains, and zero unanswered threads remain, mark the pull request green and finish (or advance upstack).
   - For outdated open threads with no author reply, confirm the fix commit from git history without reading source files inline, reply citing the commit SHA, and escalate uncertain threads to `decide`.
   - Otherwise, read and run [`decide`](../decide/SKILL.md) across the cycle's failing checks, metadata errors, and unanswered or uncertain comments, treating disagreement with a human reviewer as a human decision. Whenever grilling ran, write `decide_<topic>.md` and halt for explicit user confirmation before continuing; when zero human decisions remain, skip `decide_<topic>.md` and continue immediately.
3. **Apply fixes, push, and reply.**
   - If `decide` settles on closing, deferring, or not fixing, halt without editing or pushing (posting any agreed reply first).
   - For any tracked file fix (regardless of diff size), read and run [implement](../implement/SKILL.md) passing any step 2 `.scratch/` report path(s) and `decide_<topic>.md` when written. If `implement` halts without completing, stop the loop without pushing.
   - Patch clear mechanical PR title or description violations.
   - Before pushing loop fixes, confirm you hold any step 2 `.scratch/` report path(s) produced (not required when step 2 output already proved findings) plus a completed `implement` handoff and QA outcome, then push via [push](../push/SKILL.md).
   - Reply to resolved review threads (citing the fix commit SHA) and verified false positives (stating the verified reason).
4. **Repeat or halt.** After pushing changes, return to step 2 (up to 3 fix-and-push cycles per pull request or layer); after a reply-only or metadata-only cycle with checks already green, re-check readiness in step 2. Stop when every pull request in scope is green or after cycle 3 finishes without turning green.
5. **Write the report.** Read [`references/report.md`](references/report.md) and follow it.

## Notes

- Stay a thin coordinator across every cycle and handoff resume: never read implementation source files to diagnose findings or edit tracked repository files directly.
- **Nested invocation:** Skip step 5.
- **Dependent PR stack:** [`references/stacked-prs.md`](references/stacked-prs.md)
