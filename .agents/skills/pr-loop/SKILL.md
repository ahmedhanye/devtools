---
name: pr-loop
description: Loop a single or stacked pull request through checks, investigation, fixes, and pushes until green.
disable-model-invocation: true
---

# Pull request loop

Read `CONTRIBUTING.md` and `REVIEW.md` before acting.

Drive a single pull request or dependent stack to green through bounded cycles of waiting, investigation, fixes, pushes, and comment replies.

## Workflow

1. **Resolve scope and stack order.** Inspect the active branch, open pull request, and stack state per the loaded pull request guide. For a dependent stack, work bottom-up one layer at a time from the lowest unmerged layer. Enforce a limit of 3 fix-and-push cycles per pull request or layer.
2. **Wait for all checks and reviewers.** Run the repository pull request wait command once and yield until it exits, then proceed to step 3 with its output (including on timeout). Never poll in a loop or inspect partial results while checks or automated reviewers are still running.
3. **Stop when green or investigate findings.** Fetch unresolved review threads and top-level review summaries per the loaded pull request comment guide. When all checks pass and zero unaddressed threads remain, mark the active layer green and advance to the next upstack layer, or finish on a single pull request. Otherwise, run [`../investigate/SKILL.md`](../investigate/SKILL.md) across all failing checks, metadata errors, and unaddressed comments to prove root causes and identify the owning layer.
4. **Classify and escalate when needed.** Group verified findings into clear defects or mechanical metadata fixes, verified bot false positives, and items that require human alignment: architectural trade-offs, scope changes, ambiguous fixes or wording, or any disagreement with a human reviewer. When any item requires alignment, pause and run [`../grill-with-docs/SKILL.md`](../grill-with-docs/SKILL.md) until the user confirms the summary.
5. **Apply fixes, handle stacks, and push.**
   - Run [`../implement/SKILL.md`](../implement/SKILL.md) for code fixes. Skip it on reply-only cycles.
   - Patch clear mechanical title or description violations with the pull request update command from the loaded pull request guide.
   - When an upper-layer finding has its root cause in a lower stack layer, switch to that lower layer, apply and verify the fix against its parent branch, cascade-rebase upstack layers, and resume the loop from that lower layer upward. Resolve straightforward rebase conflicts and verify each rebased layer against its parent, or pause with `grill-with-docs` on ambiguous conflicts.
   - Push only the active layer via [`../push/SKILL.md`](../push/SKILL.md).
6. **Repeat or halt at limit.** Return to step 2 for the active layer. When advancing to an upstack layer after a lower layer turns green, cascade-rebase and push that upstack layer before waiting on it. If the cycle limit is reached, stop and report all remaining failures and open threads.
