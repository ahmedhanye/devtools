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

Use `bun run pr wait` to wait on core CI check runs, commit statuses, and post-check review thread updates for the active or specified PR:

```bash
bun run pr wait [<pr-number>] [--timeout <sec>] [--interval <sec>] [--settle <sec>] [--comment-wait <sec>]
```

- **Core CI vs non-required external checks:** Waits for all GitHub-required checks, all GitHub Actions workflow checks, and commit statuses (`--settle` `10s`, `--interval` `15s`, `--timeout` `1200s`), exiting `1` immediately on any failed check. Non-required third-party app checks (such as CodeRabbit or Greptile) do not block past `--comment-wait`.
- **Bounded post-check comment window:** Once core CI passes and a `10s` confirmation poll succeeds, `bun run pr wait` polls up to `--comment-wait` (`120s` default, `0` to disable) whenever any unconfirmed `awaiting-reviewer` thread exists or any non-required external check is still running. It exits immediately when a `needs-reply` thread appears, or when all non-required checks finish and every `awaiting-reviewer` thread is settled (resolved or positively acknowledged with `👍`, `🚀`, `🎉`, or `❤️` by someone other than the PR author; `isOutdated`, `👀`, negative reactions, and self-reactions do not settle it). When checks and threads are already settled, it exits `0` right after the `10s` confirmation poll.
- **Compact plain-text output:** Prints exit status (`0` green, `1` failed, `3` timed out), review decision, merge state, mergeability, check counts, failed check output titles/summaries and top annotations (fetched only on failure), thread counts, `Warnings:` lines for any non-required checks still running or `awaiting-reviewer` threads still unconfirmed after `--comment-wait`, and full details (`dbId`, location, `[outdated]`, author, body) for `needs-reply` threads. Skip `bun run pr:comments list` unless you need `awaiting-reviewer` thread bodies or top-level review summaries.

## Post-push review comment replies

When the branch has an open pull request and pushed commits address review comments, reply to each addressed comment right after pushing (never before pushing) using `bun run pr:comments reply` per [Pull request comments](pr-comments.md).
