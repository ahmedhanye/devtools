---
name: clean-up-branches
description: Audit and clean up merged or unneeded local branches, remote branches, and linked worktrees with explicit confirmation.
disable-model-invocation: true
---

# Clean up branches

Read `CONTRIBUTING.md` before acting.

Run `./scripts/workflow/branch-cleanup.sh audit` per the branch guide without deleting any branch or worktree.

Present the audit output in two clear sections and halt for explicit user confirmation:

1. **Inventory:** all local branches, GitHub (remote) branches, and worktrees.
2. **Recommended to delete:** local branches, GitHub branches, and unneeded worktrees (merged PRs, merged stack layers, pre-split branches once all stack PRs for the ticket are merged, and clean worktrees holding them), plus any **Needs review** items.

Remove only explicitly confirmed worktrees and branches via `branch-cleanup.sh delete` or `delete-batch` (never passing force flags without explicit confirmation), leave protected and unapproved items untouched, and report the remaining worktrees and branches.
