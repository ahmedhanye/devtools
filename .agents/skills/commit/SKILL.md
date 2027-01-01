---
name: commit
description: Stage and commit changes following repository conventions. Use when explicitly asked to stage or commit changes.
---

- Inspect all staged, unstaged, and untracked changes in parallel and check the repository's commit-lint config and conventions.
- Stage coherent logical units by path (never `git add .` or `git commit -a`) and commit them sequentially without asking for confirmation.
- Follow repository commit conventions, add a brief 1 to 3 sentence body only when the why is not obvious, and never bypass hooks (`--no-verify`) or revert user changes to pass a check.
