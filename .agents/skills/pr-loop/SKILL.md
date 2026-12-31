---
name: pr-loop
description: Drive a single or stacked pull request through CI checks, review comments, and fixes until green.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and guard entry.** Run `just pr context [--json]` to inspect the active branch, remote tracking state, open PR, and stack state (run `just pr --help` for flags and exit codes). Halt in chat without mutating state if the working tree is dirty, no open PR exists for the branch, or local `HEAD` differs from the PR's remote head.
2. **Wait for checks and triage findings.** Keep step 2 read-only. Run `just pr wait` once per cycle.
   - Treat `Warnings:` for unconfirmed `awaiting-reviewer` threads as non-blocking warnings rather than blockers.
   - **Exit `0` (green or human-gated checks only).** If `just pr wait` prints `Awaiting human action:` URLs, stop polling those checks and carry the URLs into step 5. Triage any failed checks, merge conflicts, `CHANGES_REQUESTED` reviews, or unanswered threads already reported; if none remain, mark the PR green (or ready aside from human gates) and proceed to step 5, or advance upstack in a stack.
   - **Check timeout (exit `3`).** Triage any failed checks, merge conflicts, or unanswered threads already reported; if none exist, proceed to step 5 and report the pending checks.
   - **Fast-path queue.** Confirm outdated unanswered threads from git history and queue SHA-cited replies for verified fixes without running [`decide`](../decide/SKILL.md), leaving uncertain threads for triage below. Queue unambiguous mechanical PR metadata fixes (title syntax/length, missing template fields, labels, or assignee) for step 3.
   - **Triage remaining findings.** For non-trivial review comments (behavioral, lifecycle, security, or cross-file claims), run [`investigate`](../investigate/SKILL.md) (skipping step 2's chat reply) first to verify the claim against live code before dispatching fixes. If a `CHANGES_REQUESTED` review remains with zero unanswered inline threads, fetch top-level review summaries via [`references/pr-comments.md`](references/pr-comments.md); if every request is already addressed, only awaits reviewer re-approval, and no other findings remain, proceed to step 5 and report it. Otherwise, read and run `decide` across remaining failing checks, merge conflicts, ambiguous metadata errors, actionable review requests, and unanswered or uncertain threads, treating disagreement with a human reviewer as a human decision.
3. **Apply fixes, push, and reply.**
   - **Non-fix decision.** If `decide` settles on closing or deferring the PR, or leaving blocking findings unfixed, post any agreed replies and proceed to step 5 without editing or pushing.
   - **Tracked file fixes.** When any tracked file needs edits, read and run [`implement`](../implement/SKILL.md) (skipping step 4's summary/confirmation pause while keeping upstream approval gates, and skipping QA on narrow local fix passes after QA already passed unless edits touch external contracts, new behavior, or multiple modules) with step 2's findings and decision paths. If `implement` halts, proceed to step 5 without pushing or replying; otherwise run [`push`](../push/SKILL.md).
   - **Metadata and direct replies.** After any required push succeeds, or directly on metadata-only or reply-only cycles, patch queued mechanical PR metadata fixes via `just pr update` and post queued replies via `just pr-comments reply` per `references/pr-comments.md` (skip `just pr-comments list` unless you need `awaiting-reviewer` bodies or top-level review summaries).
4. **Repeat or halt.**
   - Cap fix-and-push cycles at 3 per PR or layer. After each push, return to step 2; after the 3rd push, run step 2 one final time and proceed to step 5 if the PR is still not green.
   - Cap reply-only or metadata-only re-check cycles at 2 per PR or layer, and proceed to step 5 if blockers remain.
5. **Write the report.** Read [`references/report.md`](references/report.md) and follow it.

## Notes

- Stay a thin coordinator across every cycle and handoff resume. Never read implementation source files to diagnose findings or edit tracked repository files directly.
- **Dependent pull request stack.** When the branch belongs to a dependent stack, read [`references/stacked-prs.md`](references/stacked-prs.md) before step 2.
