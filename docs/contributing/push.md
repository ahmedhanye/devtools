# Pushing changes and review synchronization

Guidelines for verifying branch readiness, pushing commits, inspecting active pull requests, and replying to review comments after pushing.

## Pre-push quality gate

Before pushing to `origin`, run the verification steps in [Review and verification guide](../../REVIEW.md). `lefthook.yml` runs `verify:push-secrets` and read-only `verify:check` automatically on `git push` (except remote branch-deletion pushes in `bun run branches:clean`, which set `LEFTHOOK=0`).

Keep GitHub native Push Protection, non-provider pattern scanning, and token validity checks enabled in repository Code Security settings.

## Remote push execution

- **Standard branch push:**
  ```bash
  git push origin <branch>
  ```
- **Stacked PR branches (`gh-stack`):**
  When committing fixes on a lower stack branch, cascade-rebase upper branches before pushing (`git fetch origin && gh stack push`), or run `gh stack sync --prune` after lower layers merge per [Pull requests](pull-request.md#updating-rebasing-and-syncing).

## Active pull request inspection

Check whether an open pull request already exists for the current branch:

```bash
gh pr list --head $(git branch --show-current) --json number,title,state,url
```

If no pull request exists yet, open one following [Pull requests](pull-request.md).

## Waiting for checks

Use `bun run pr wait` to wait on triggered CI check runs and commit statuses for the active or specified PR:

```bash
bun run pr wait [<pr-number>] [--timeout <sec>] [--interval <sec>] [--settle <sec>]
```

- **Adaptive polling defaults:** Waits `10s` before the first poll (`--settle`), polls every `15s` (`--interval`), and runs a `10s` confirmation poll only when all checks pass. When checks finish with failures, it exits immediately without the confirmation sleep.
- **Compact plain-text output:** Prints exit status (`0` green, `1` failed, `3` timed out), review decision, merge state, mergeability, check counts, failed check output titles/summaries and top annotations (fetched only on failure), thread counts, and full details (`dbId`, location, `[outdated]`, author, body) for `needs-reply` threads. `awaiting-reviewer` threads are reported as counts only. Skip `pr-comments.sh list` unless you need `awaiting-reviewer` thread bodies or top-level review summaries.

## Post-push review comment replies

When the branch has an open pull request and pushed commits address review comments, reply to each addressed comment right after pushing (never before pushing) using `./scripts/workflow/pr-comments.sh reply` per [Pull request comments](pr-comments.md).
