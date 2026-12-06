---
name: start-ticket
description: Claim a ticket, prepare its linked branch in a worktree from the default branch, and update status following repository conventions. Use when starting work on a ticket or issue.
---

Read `CONTRIBUTING.md` before acting.

In parallel with reading the guides, inspect active worktrees, the target issue's state, blockers, and parent issue, plus working tree status. Once the issue is open and unblocked, prepare the linked branch in a new worktree, run dependency setup, and update issue assignment and tracker status per the loaded issue and branch guides without asking for confirmation.

Never discard, stash, or revert uncommitted changes; stop and report if an in-place checkout has a dirty working tree, the main checkout cannot fast-forward cleanly, the issue is missing, closed, or blocked, or any branch, worktree, setup, or tracker update fails.
