---
name: pr-loop
description: Loop a single or stacked pull request through checks, investigation, fixes, and pushes until green.
disable-model-invocation: true
---

# Pull request loop

Read `CONTRIBUTING.md` and `REVIEW.md` before acting.

Drive a single pull request or dependent stack to green through bounded cycles of waiting, investigation, fixes, pushes, and comment replies. Stay a thin coordinator across every cycle. Read subagent handoffs, pass context paths to the next subagent, and route all tracked repository file changes through the implement workflow rather than editing files directly, except for straightforward mechanical rebase conflicts.

## Workflow

1. **Resolve scope and stack order.** Inspect the active branch, open pull request, and stack state using the workflow documented in `CONTRIBUTING.md` (or standard git and pull request CLI commands). The loop may start in any phase, including right after opening a pull request or on a reply-only cycle when checks are already green. For a dependent stack, work bottom-up one layer at a time from the lowest unmerged layer. Enforce a limit of 3 fix-and-push cycles per pull request or layer.
2. **Wait for triggered checks and post-check comment updates.** Wait once per cycle using the check-wait workflow documented in `CONTRIBUTING.md` (or standard pull request check commands) and yield until it exits, then proceed to step 3 with its output (including on timeout). Never poll in a loop or inspect partial results while the wait command is still running.
3. **Stop when green or investigate findings.** Check the latest review decision, top-level review summaries, and unresolved review threads using the documented review workflow, avoiding redundant fetches for data already returned in step 2. Treat open threads where the pull request author commented last as settled once confirmed (resolved or positively acknowledged) or after the bounded post-check wait finishes without new replies. When core checks pass, no `CHANGES_REQUESTED` review remains active, and zero unanswered threads remain, mark the active layer green, surface any warnings (such as unconfirmed open threads or slow non-required checks) for human follow-up, and advance to the next upstack layer or finish on a single pull request. For outdated open threads with no author reply, verify the fix against the current branch and reply citing the commit SHA. Otherwise, run [`../investigate/SKILL.md`](../investigate/SKILL.md) across all failing checks, metadata errors, and unanswered comments to prove root causes and identify the owning layer.
4. **Classify and escalate when needed.** Group verified findings into clear defects or mechanical metadata fixes, verified false positives, and items that require human alignment: architectural trade-offs, scope changes, ambiguous fixes or wording, or any disagreement with a human reviewer. When any item requires alignment, pause and run [`../grill-with-docs/SKILL.md`](../grill-with-docs/SKILL.md) until the user confirms the summary.
5. **Apply fixes, handle stacks, and push.**
   - Run [`../implement/SKILL.md`](../implement/SKILL.md) for every tracked repository file fix, including code, tests, configuration, and documentation regardless of diff size, passing the investigation report path by reference. Never bypass it by dispatching the worker playbook directly or editing files in the coordinator. Skip it only on reply-only or pull request metadata cycles.
   - Patch clear mechanical title or description violations following `CONTRIBUTING.md` (or standard pull request CLI commands).
   - When an upper-layer finding has its root cause in a lower stack layer, switch to that lower layer, route the fix through the implement workflow against its parent branch, cascade-rebase upstack layers, and resume the loop from that lower layer upward. Resolve straightforward mechanical rebase conflicts directly and verify each rebased layer against its parent, or pause with `grill-with-docs` on ambiguous conflicts.
   - Push only the active layer via [`../push/SKILL.md`](../push/SKILL.md).
6. **Repeat or halt at limit.** Return to step 2 for the active layer. When advancing to an upstack layer after a lower layer turns green, cascade-rebase and push that upstack layer before waiting on it. If the cycle limit is reached, post a 1-line headline stating the loop stopped at cycle 3 followed by one compact table (`PR / Layer | Blocker | Owner | Next step`).
