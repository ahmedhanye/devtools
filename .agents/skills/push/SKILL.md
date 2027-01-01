---
name: push
description: Commit any uncommitted changes and push the branch following repository conventions.
disable-model-invocation: true
---

- **Commit if dirty.** If uncommitted changes exist, run [`commit`](../commit/SKILL.md) first.
- **Push without bypassing hooks.** Never pass `--no-verify` to bypass git pre-push hooks.
- **Standard branch.** Run `git push origin <branch>`.
- **Stacked branch.** Read [`stacked-prs.md`](../pull-request/references/stacked-prs.md) before rebasing, syncing, or pushing (`git fetch origin && BASE_REF=<parent-branch> gh stack push`, or `gh stack sync --prune` after merges).
- **On failure.** Halt and report the full `stdout` and `stderr` output.
