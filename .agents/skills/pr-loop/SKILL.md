---
name: pr-loop
description: Drive a single or stacked pull request through CI checks, review comments, and fixes until green.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and guard entry.** Use `CONTRIBUTING.md` to locate and read only the pull-request context, check-wait, and review-comments guides (skip commit, issue, release, and stacked-PR guides unless needed). Inspect the active branch, remote tracking state, open pull request, and stack state using the documented workflow. Halt in chat without mutating state if the working tree is dirty, no open pull request exists for the branch, or local `HEAD` differs from the pull request's remote head.
2. **Wait for checks and triage findings.** Keep step 2 read-only. Run the documented check-wait workflow once per cycle.
   - Treat remaining author-last threads after check-wait finishes as non-blocking warnings rather than blockers.
   - **Green.** When all triggered checks pass, the pull request has no merge conflicts, no `CHANGES_REQUESTED` review remains, and zero unanswered threads remain, mark the pull request green and proceed to step 5, or advance upstack in a stack.
   - **Check timeout.** Triage any failed checks, merge conflicts, or unanswered threads already reported; if none exist, proceed to step 5 and report the pending checks.
   - **Fast-path queue.** Handle two read-only checks directly without running [`decide`](../decide/SKILL.md). Confirm outdated unanswered threads from git history and queue SHA-cited replies for verified fixes, leaving uncertain threads for triage below. Queue unambiguous mechanical pull request metadata fixes, such as title syntax or length, missing template fields, labels, or assignee, for step 3.
   - **Triage remaining findings.** If a `CHANGES_REQUESTED` review remains with zero unanswered inline threads, fetch top-level review summaries using the documented workflow; if every request is already addressed, only awaits reviewer re-approval, and no other findings remain (zero failing checks, merge conflicts, or ambiguous metadata errors), proceed to step 5 and report it. Otherwise, read and run `decide` across remaining failing checks, merge conflicts, ambiguous metadata errors, actionable review requests, and unanswered or uncertain threads, treating disagreement with a human reviewer as a human decision.
3. **Apply fixes, push, and reply.**
   - **Non-fix decision.** If `decide` settles on closing or deferring the pull request, or leaving blocking findings unfixed, post any agreed replies and proceed to step 5 without editing or pushing.
   - **Tracked file fixes.** When any tracked file needs edits, read and run [`implement`](../implement/SKILL.md) with step 2's findings and decision paths. If `implement` halts, proceed to step 5 without pushing or replying; otherwise run [`push`](../push/SKILL.md).
   - **Metadata and direct replies.** After any required push succeeds, or directly on metadata-only or reply-only cycles, patch queued mechanical pull request metadata fixes and post queued replies for verified outdated threads, false positives, or declined review threads.
4. **Repeat or halt.**
   - Cap fix-and-push cycles at 3 per pull request or layer. After each push, return to step 2; after the 3rd push, run step 2 one final time and proceed to step 5 if the pull request is still not green.
   - Cap reply-only or metadata-only re-check cycles at 2 per pull request or layer, and proceed to step 5 if blockers remain.
5. **Write the report.** Read [`references/report.md`](references/report.md) and follow it.

## Notes

- Stay a thin coordinator across every cycle and handoff resume. Never read implementation source files to diagnose findings or edit tracked repository files directly.
- **Dependent pull request stack.** When the branch belongs to a dependent stack, read [`references/stacked-prs.md`](references/stacked-prs.md) before step 2.
