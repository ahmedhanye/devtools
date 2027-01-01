---
name: pr-loop
description: Drive a single or stacked pull request through CI checks, review comments, and fixes until green.
disable-model-invocation: true
---

## Workflow

1. **Ensure an up-to-date PR.** Run `just pr context [--json]` to inspect the active branch, PR state, remote PR head, and stack state (run `just pr --help` for flags and exit codes).
   - **Dirty tree:** Halt in chat without mutating state.
   - **Dependent stack:** Read [`references/stacked-prs.md`](references/stacked-prs.md) before step 2.
   - **No open PR:** Run [`pull-request`](../pull-request/SKILL.md) (skipping its direct-chat URL share because `pr-loop` delivers the final report). Halt in chat if it stops on a non-push anomaly or confirmation pause; follow [Push recovery](#push-recovery) if its push fails.
   - **Open PR behind local `HEAD`:** Run [`push`](../push/SKILL.md) before waiting; follow [Push recovery](#push-recovery) if it fails.
2. **Wait and triage (read-only).** Run `just pr wait` once per cycle. Treat `Warnings:` for unconfirmed `awaiting-reviewer` threads as non-blocking warnings.
   - **Exit `143` (interrupted):** Proceed directly to step 5 and report the interruption.
   - **Exit `0` (green or awaiting-human):** Carry any `Awaiting human action:` URLs into step 5 and stop polling them. Triage any merge conflicts, `CHANGES_REQUESTED` reviews, or `needs-reply` threads; if none remain, mark the PR green (or ready aside from human gates) and proceed to step 5, or advance upstack in a stack.
   - **Exit `1` (failed):** Triage all reported failed checks or statuses plus any merge conflicts, `CHANGES_REQUESTED` reviews, or `needs-reply` threads.
   - **Exit `3` (timed out):** Triage any reported failures, merge conflicts, or `needs-reply` threads; if none exist, proceed to step 5 and report the pending checks.
   - **Fast-path queue (skip [`decide`](../decide/SKILL.md)):**
     - Outdated unanswered threads verified fixed in git history (queue SHA-cited replies).
     - Unambiguous mechanical PR metadata fixes (title syntax or length, missing template fields, labels, or assignee).
     - `CHANGES_REQUESTED` with zero unanswered inline threads when top-level review summaries (per [`references/pr-comments.md`](references/pr-comments.md)) show every request is already addressed and no other findings remain: proceed to step 5 and report awaiting re-approval.
   - **Remaining findings:** Read and run `decide` across all remaining failing checks, merge conflicts, ambiguous metadata errors, actionable review requests, and unanswered or uncertain threads (treating disagreement with a human reviewer as a human decision).
3. **Apply fixes, push, and reply.**
   - **Non-fix decision:** If `decide` settles on closing or deferring the PR, or leaving blocking findings unfixed, post any agreed replies and proceed to step 5 without editing or pushing.
   - **Tracked file fixes:** Read and run [`implement`](../implement/SKILL.md) with step 2's findings and decision paths (skipping its summary, and skipping QA on narrow local fixes after QA already passed unless edits touch external contracts, new behavior, or multiple modules). If `implement` halts, proceed to step 5 without pushing or replying; otherwise run `push` (following [Push recovery](#push-recovery) if it fails).
   - **Metadata and direct replies:** After any required push succeeds, or directly on metadata-only or reply-only cycles, patch queued metadata via `just pr update` and post queued replies via `just pr-comments reply` per `references/pr-comments.md`.
4. **Repeat or halt.**
   - **Fix-and-push cycles:** Cap at 3 total per PR or layer, and stop after at most 2 failed attempts on the exact same failing check (pre-push recovery retries use the separate 2-attempt cap below). Return to step 2 after each completed push; after the 3rd push (or 2nd failed attempt on the same check), run step 2 once more and proceed to step 5 if still not green.
   - **Metadata-only or reply-only cycles:** Cap at 2 per PR or layer. Return to step 2 after each cycle, and proceed to step 5 if blockers remain.
5. **Write the report.** Read [`references/report.md`](references/report.md) and follow it.

## Push recovery

Shared by steps 1 and 3 whenever `pull-request` or `push` fails during push or pre-push verification:

- Never run `just pr wait`, patch PR metadata, or post review replies on an unpushed commit.
- Run `decide` with the captured failure output and branch diff. Halt in chat (or proceed to step 5 if a PR already exists) on any human-approval or environment blocker, or if `decide` settles on aborting or deferring.
- Otherwise re-run `implement` with the failure output and branch-diff scope (using step 3's `implement` overrides). If `implement` halts, halt in chat (or proceed to step 5 if a PR already exists).
- Retry the failed command (`pull-request` from step 1, or `push` from step 1 or step 3). Cap recovery at 2 attempts per push; halt with full output if it still fails.

## Notes

- Stay a thin coordinator across every cycle and handoff resume. Never read implementation source files to diagnose findings or edit tracked repository files directly.
