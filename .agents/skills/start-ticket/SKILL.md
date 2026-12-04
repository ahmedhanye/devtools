---
name: start-ticket
description: Claim a ticket, prepare its linked branch in a worktree from main, and update status following repository conventions. Use when starting work on a ticket or issue.
---

> [!IMPORTANT]
> Read `CONTRIBUTING.md` and follow every relevant linked guide inside it before acting. Halt and ask the user if `CONTRIBUTING.md` is missing.

In parallel with reading the guides, inspect active worktrees, the target issue's state, details, and blockers, any existing linked branches, any parent issue, and working tree status (required for in-place checkouts or when fast-forwarding the main checkout). Once the issue is open and unblocked, update the default branch from `origin` without discarding uncommitted changes, create or reuse the linked branch inside a new linked worktree per the repository's issue and branch guides (keeping the main checkout on the default branch unless the user explicitly asks for an in-place checkout), run the repository's dependency setup command inside the new worktree, and update issue assignment and tracker status directly without asking for confirmation.

Never discard, stash, or revert uncommitted changes; stop and report if an in-place checkout has a dirty working tree, the main checkout cannot fast-forward cleanly, the issue is missing, closed, or blocked, or any branch, worktree, setup, or tracker update fails.
