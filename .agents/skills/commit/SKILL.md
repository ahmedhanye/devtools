---
name: commit
description: Stage and commit changes following repository conventions. Use when committing changes.
---

Read `CONTRIBUTING.md` and [the commits guide](../../../docs/contributing/commits.md) (canonical scopes and Conventional Commits rules) before acting.

Inspect all staged, unstaged, and untracked changes in parallel, and commit them sequentially as coherent logical units following the repository's commit conventions without asking for confirmation.

Never bypass git hooks (`--no-verify`) or revert user changes to pass a check.
