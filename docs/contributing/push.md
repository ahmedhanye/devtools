# Pushing changes and review synchronization

Guidelines for verifying branch readiness, pushing commits, inspecting active pull requests, and replying to review comments after pushing.

## Pre-push quality gate

Before pushing to `origin`, run the verification steps in [Review and verification guide](../../REVIEW.md). `lefthook.yml` runs `verify:push-secrets` and read-only `verify:check` automatically on `git push` (except remote branch-deletion pushes in `bun run branches:clean`, which set `LEFTHOOK=0`). On stacked branches, pass `BASE_REF=<parent-branch>` before manual `git push` or `gh stack push` so diff coverage and security diff compare against the parent layer (`bun run pr create` forwards `BASE_REF` automatically).

Keep GitHub native Push Protection, non-provider pattern scanning, and token validity checks enabled in repository Code Security settings.

## Remote push execution

- **Standard branch push:**
  ```bash
  git push origin <branch>
  ```
- **Stacked PR branches (`gh-stack`):**
  When committing fixes on a lower stack branch, cascade-rebase upper branches before pushing (`git fetch origin && gh stack push`), or run `gh stack sync --prune` after lower layers merge per [Pull requests](pull-request.md#updating-rebasing-and-syncing).

## Active pull request inspection

Inspect branch status, diff stats, any open pull request, stack state, and linked issue in one call:

```bash
bun run pr context [--base <ref>] [--issue <n>] [--json]
```

If no pull request exists yet, open one following [Pull requests](pull-request.md).

## Waiting for checks

Use `bun run pr wait` to wait on all triggered check runs, commit statuses, and post-check review thread updates for the active or specified PR:

```bash
bun run pr wait [<pr-number>] [--timeout <sec>] [--interval <sec>] [--settle <sec>] [--comment-wait <sec>]
```

- **All triggered checks:** Waits for all triggered check runs (GitHub Actions workflows, required checks, and third-party review apps such as CodeRabbit or Greptile) and commit statuses (`--settle` `10s`, `--interval` `15s`, `--timeout` `1800s`), exiting `1` immediately on any failed check and `3` on timeout.
- **Bounded post-check comment window:** Once all checks pass and a `10s` confirmation poll succeeds, `bun run pr wait` polls up to `--comment-wait` (`120s` default, `0` to disable) whenever any unconfirmed `awaiting-reviewer` thread exists. It exits immediately when a `needs-reply` thread appears or every `awaiting-reviewer` thread is settled (resolved or positively acknowledged with `👍`, `🚀`, `🎉`, or `❤️` by someone other than the PR author; `isOutdated`, `👀`, negative reactions, and self-reactions do not settle it). When checks and threads are already settled, it exits `0` right after the `10s` confirmation poll.
- **Compact plain-text output:** Prints exit status (`0` green, `1` failed, `3` timed out), review decision, merge state, mergeability, check counts, failed check output titles/summaries and top annotations (fetched only on failure), thread counts, `Warnings:` lines for `awaiting-reviewer` threads still unconfirmed after `--comment-wait`, and full details (`dbId`, location, `[outdated]`, author, body) for `needs-reply` threads. Skip `bun run pr:comments list` unless you need `awaiting-reviewer` thread bodies or top-level review summaries.

## Post-push review comment replies

When the branch has an open pull request and pushed commits address review comments, reply to each addressed comment right after pushing (never before pushing) using `bun run pr:comments reply` per [Pull request comments](pr-comments.md).
