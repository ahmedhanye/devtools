---
name: pr-loop
description: Drive a single or stacked pull request through CI checks, review comments, and fixes until green.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and guard entry.** Read `CONTRIBUTING.md`, then inspect the active branch, open pull request, and stack state using the documented workflow. Halt without mutating state if the working tree is dirty or no open pull request exists for the branch.
2. **Wait for checks and triage findings.** Run the documented check-wait workflow once per cycle. On entry, skip the initial check-wait only when step 1 already shows green checks with unanswered threads or clear mechanical metadata violations.
   - Treat remaining author-last threads after check-wait finishes as non-blocking warnings rather than blockers.
   - **Green:** When all triggered checks pass, no `CHANGES_REQUESTED` review remains, and zero unanswered threads remain, mark the pull request green and proceed to step 5, or advance upstack in a stack.
   - **Check timeout:** When check-wait times out while checks are still pending, triage any already-failed checks or unanswered threads below; if none exist, halt and report the pending checks in step 5.
   - **Fast-path classification:** Keep step 2 read-only. Confirm outdated unanswered threads from git history without reading source files inline, marking verified threads for SHA-cited replies and escalating uncertain threads to `decide`. Separate clear mechanical pull request title or description violations from findings needing `decide`.
   - **Triage remaining findings:** Read and run [`decide`](../decide/SKILL.md) across failing checks, ambiguous metadata errors, and unanswered or uncertain comments, treating disagreement with a human reviewer as a human decision.
3. **Apply fixes, push, and reply.**
   - **Halt on non-fix decision:** If `decide` settles on closing or deferring the pull request, or leaving blocking findings unfixed, post any agreed replies and halt without editing or pushing.
   - **Tracked file fixes:** When any tracked file needs edits, read and run [`implement`](../implement/SKILL.md) with step 2's verified findings and decisions. If `implement` halts without completing, stop the loop without pushing; otherwise push and post fix replies via [`push`](../push/SKILL.md).
   - **Metadata and direct replies:** Patch clear mechanical pull request title or description violations, and reply to verified outdated threads citing the fix commit SHA, verified false positives, or declined review threads.
4. **Repeat or halt.**
   - Cap fix-and-push cycles at 3 per pull request or layer. After each push, return to step 2; after the 3rd push, run step 2 one final time and stop if the pull request is still not green.
   - Cap reply-only or metadata-only re-check cycles at 2 per pull request or layer before halting if blockers remain.
5. **Write the report.** Read [`references/report.md`](references/report.md) and follow it.

## Notes

- Stay a thin coordinator across every cycle and handoff resume: never read implementation source files to diagnose findings or edit tracked repository files directly.
- **Dependent PR stack:** [`references/stacked-prs.md`](references/stacked-prs.md)
