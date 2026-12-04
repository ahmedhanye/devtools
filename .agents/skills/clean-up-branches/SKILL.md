---
name: clean-up-branches
description: Audit and clean up merged or unneeded local branches, remote branches, and linked worktrees with explicit confirmation.
disable-model-invocation: true
---

# Clean up branches

> [!IMPORTANT]
> Read `CONTRIBUTING.md` and follow every relevant linked guide inside it before acting. Halt and ask the user if `CONTRIBUTING.md` is missing.

Run the branch guide's read-only audit commands across local branches, linked worktrees (including each linked worktree's working tree status), remote branches, and matching pull request or issue states without deleting any branch or worktree.

Present a bulleted list of all existing local branches, remote branches, and linked worktrees grouped into **Safe to delete** and **Not safe to delete** (noting why each item is protected or needs review, including dirty worktrees, the currently active worktree, or unpushed commits), and wait for the user to decide which items to remove.

Remove only explicitly confirmed linked worktrees first (never using force flags without explicit confirmation), then delete only explicitly confirmed branches and prune worktree metadata per the guide, leave protected and unapproved items untouched, and report the remaining worktrees and local and remote branches.

Completion criterion: Only explicitly confirmed worktrees and branches are removed and the remaining worktrees and local and remote branches are reported.
