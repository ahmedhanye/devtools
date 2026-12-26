# Pushing changes and review synchronization

Guidelines for pushing commits, inspecting active pull requests, waiting for checks, and replying to review comments after pushing.

## Pre-push quality gate

Run verification per [Review and verification guide](../../REVIEW.md) before pushing. `lefthook.yml` runs `verify:push-secrets` and read-only `verify:check` on `git push` (`just branches-clean` sets `LEFTHOOK=0` on remote branch deletions). On stacked branches, prefix manual pushes with `BASE_REF=<parent-branch>` (`just pr create` forwards it automatically).

Keep GitHub native Push Protection, non-provider pattern scanning, and token validity checks enabled in Code Security settings.

## Remote push execution

- **Standard branch:** `git push origin <branch>`
- **Stacked PR branch:** Rebase upper layers before `git fetch origin && BASE_REF=<parent-branch> gh stack push`, or run `gh stack sync --prune` after merges per [Stacked pull requests](stacked-prs.md#updating-rebasing-and-syncing).

## Active pull request inspection

Inspect branch status, diff stats, open PR, stack state, and linked issue in one call:

```bash
just pr context [--base <ref>] [--issue <n>] [--json]
```

If no PR exists yet, open one per [Pull requests](pull-request.md).

## Waiting for checks

Wait for all triggered check runs, commit statuses, and post-check review thread updates:

```bash
just pr wait [<pr-number>] [--timeout <sec>] [--interval <sec>] [--settle <sec>] [--comment-wait <sec>]
```

- **Checks and exit codes.** Polls Actions workflows, required checks, and review apps (`--settle` `10s`, `--interval` `15s`, `--timeout` `1800s`). Exits `0` when green, `1` on any failed check, and `3` on timeout.
- **Post-check comment window.** After all checks pass and a `10s` confirmation poll succeeds, polls up to `--comment-wait` (`120s` default, `0` to disable) while any unconfirmed `awaiting-reviewer` thread exists. Stops early when a `needs-reply` thread appears or every `awaiting-reviewer` thread resolves or gets a positive reaction (`👍`, `🚀`, `🎉`, `❤️`) from someone other than the PR author (`isOutdated`, `👀`, negative reactions, and self-reactions do not settle it). Exits `0` immediately after the confirmation poll when already settled.
- **Compact output.** Prints status, review decision, merge state, mergeability, check counts, failed check details and annotations (on failure only), thread counts, `Warnings:` for unconfirmed `awaiting-reviewer` threads, and full `needs-reply` details (`dbId`, location, `[outdated]`, author, body). Skip `just pr-comments list` unless you need `awaiting-reviewer` bodies or top-level review summaries.

## Post-push review comment replies

When pushed commits address open review comments, reply right after pushing (never before) using `just pr-comments reply` per [Pull request comments](pr-comments.md).
