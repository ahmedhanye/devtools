---
name: push
description: Commit any uncommitted changes and push the branch following repository conventions.
disable-model-invocation: true
---

- **Commit if dirty.** If uncommitted changes exist, run [commit](../commit/SKILL.md) first.
- **Pre-push gate.** Check `REVIEW.md` only if verification has not already passed on current `HEAD`. `lefthook.yml` runs `verify:push-secrets` and read-only `verify:check` on `git push` (prefix manual stacked pushes with `BASE_REF=<parent-branch>`). Keep GitHub native Push Protection, non-provider pattern scanning, and token validity checks enabled.
- **Push.**
  - **Standard branch:** `git push origin <branch>`
  - **Stacked branch:** Read [stacked-prs.md](../pull-request/references/stacked-prs.md) before rebasing, syncing, or pushing (`git fetch origin && BASE_REF=<parent-branch> gh stack push`, or `gh stack sync --prune` after merges).
- **Inspect or wait.** Check active PR state with `just pr context [--json]` (open a PR via [pull-request](../pull-request/SKILL.md) if none exists) and wait for checks with `just pr wait` (run `just pr --help` for flags, exit codes, and comment-wait behavior).
- **Post-push replies.** If pushed commits address open review threads, reply right after pushing (never before) using [pr-comments.md](../pr-loop/references/pr-comments.md).
