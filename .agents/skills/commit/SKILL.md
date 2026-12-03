---
name: commit
description: Stage and commit changes following repository conventions. Use when committing changes.
---

> [!IMPORTANT]
> Read `CONTRIBUTING.md` and `REVIEW.md` (optional), and follow every relevant linked guide inside them before acting. Skip `(optional)` docs if absent; halt and ask the user if any required doc is missing.

Inspect all staged, unstaged, and untracked changes in parallel, and commit them sequentially as coherent logical units following the repository's commit conventions without asking for confirmation.

Never bypass git hooks (`--no-verify`) or revert user changes to pass a check.
