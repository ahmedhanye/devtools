---
name: clean-up-branches
description: Audit and clean up merged or unneeded local branches, remote branches, and linked worktrees with explicit confirmation.
disable-model-invocation: true
---

# Clean up branches

Read `CONTRIBUTING.md` before acting.

Run the branch guide's read-only audit commands across local branches, linked worktrees, remote branches, and pull request or issue states without deleting any branch or worktree.

Present a bulleted list of all audited branches and linked worktrees grouped into **Safe to delete** and **Not safe to delete** (stating the reason per the branch guide), and wait for the user to decide which items to remove.

Remove only explicitly confirmed worktrees and branches per the guide (never passing force flags without explicit confirmation), leave protected and unapproved items untouched, and report the remaining worktrees and branches.
