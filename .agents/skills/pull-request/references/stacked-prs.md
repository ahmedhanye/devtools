# Stacked pull requests

Workflow for rare 2 to 3 layer dependent pull request stacks using `gh-stack`. Read [`pull-request`](../SKILL.md) first to confirm a stack is required rather than a single pull request.

> [!WARNING]
> Never merge stacks with `gh pr merge`. Use `gh stack merge` exclusively.

> [!WARNING]
> Submitting or pushing multiple stacked PRs at once fires concurrent review events under one author identity, which often exhausts CodeRabbit's hourly OSS review limit on upper layers. Keep stacks to 2 to 3 layers only when strictly required.

## Prerequisites and naming

Install `gh-stack` (`v0.3.0+`) with `gh extension install github/gh-stack`. Name stack layer branches `<issue>-<topic>/<layer-number>-<layer-name>` per [Branches and worktrees](../../../../CONTRIBUTING.md#branches-and-worktrees) to avoid Git ref collisions.

## Non-interactive `gh-stack` commands

In non-interactive shells, export `GH_STACK_NO_UPDATE_NOTIFIER=1` and run `gh stack <command> --help` (not `gh stack help <command>`):

| Action            | Safe non-interactive form                                        | Avoid                                          |
| :---------------- | :--------------------------------------------------------------- | :--------------------------------------------- |
| View stack        | `gh stack view --json` or `gh stack view --short`                | `gh stack view`, `gh stack status`             |
| Initialize stack  | `gh stack init [--base main] <branch>...`                        | `gh stack init`, `gh stack adopt`              |
| Add branch        | `gh stack add <branch>` or `gh stack add -A -m "<msg>" <branch>` | `gh stack add` or `-m` without `<branch>`      |
| Switch branch     | `gh stack checkout <target>` or `up` / `down` / `top` / `bottom` | `gh stack checkout`, `gh stack switch`         |
| Submit PRs        | `gh stack submit --auto` then `gh stack submit --auto --open`    | Bare `gh stack submit`                         |
| Sync stack        | `gh stack sync --prune [--accept-base-change]`                   | `gh stack sync`, `gh stack clean`              |
| Restructure stack | `gh stack unstack [--local]` + Git + `gh stack init`             | `gh stack modify`, `gh stack untrack`, `split` |
| Merge stack       | `gh stack merge [<stack> \| <pr>] --yes --squash`                | `gh pr merge`                                  |

Key exit codes: `0` (success or non-interactive `Sync aborted`), `2` (branch not in a stack), `3` (rebase conflict), `6` (branch in multiple stacks), `7`/`10` (interrupted `rebase`/`modify`), `8` (clone-wide lock held), `9` (repo lacks Stacked PRs support).

## Stack CLI commands

Use `just pr` (`just pr --help` for full flags):

| Command                                                                                                          | Behavior                                                                                                                                                                                                                                                                                                                  |
| :--------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `just pr create --mode stack --layer "<branch>\|<title>\|<body-file>[\|<labels>]" ... [--issue <n>] [--dry-run]` | Validates every layer title against its own changed files, runs the native `pre-push` hook once with trunk `BASE_REF` before `gh stack init`, mutes duplicate hooks during `gh stack submit`, submits drafts, patches metadata, opens the stack, syncs upstream tracking refs, and updates project status to `In Review`. |
| `just pr stack-ready [<pr-or-stack>]`                                                                            | Verifies approvals, unresolved threads (`isResolved == false`), check runs, and stack-number collisions before `gh stack merge`.                                                                                                                                                                                          |

## Creating, verifying, and submitting

1. **Build forward.** Start Layer 1 from `main` and create Layer 2 on top (`gh stack add <b2>`). On initial stack creation, `just pr create --mode stack` runs the native `pre-push` hook once with trunk `BASE_REF` (default `origin/main`) before `gh stack init` and suppresses duplicate hooks during `gh stack submit` via `core.hooksPath=/dev/null` (manual layer pushes use per-parent `BASE_REF=<parent-branch>`).
2. **Submit and open.** Run `just pr create --mode stack` with `--layer` specs (pass `--no-atomic` if multi-branch push hits ref-update limits). Pass `--dry-run` first to check layer titles and limits quickly.

## Updating, rebasing, and syncing

When changing a lower layer:

1. Check `git diff <layer>..<upper-layer>` before editing shared files.
2. Switch via `gh stack checkout <branch>`, commit fixes, and ensure the repository verification gate passes with `BASE_REF=<parent-branch>`.
3. Cascade-rebase upper branches with `gh stack rebase --upstack --no-trunk` (resolve conflicts with `git add` and `gh stack rebase --continue`).
4. Run `git fetch origin && BASE_REF=<parent-branch> gh stack push`. Multi-branch pushes fire two `synchronize` webhooks (`github/gh-stack#628`); workflow concurrency cancels the first run.

After lower layers squash-merge, run `gh stack sync --prune` and check `git branch --show-current` before editing further.

| Symptom                                                  | Cause                                                      | Recovery                                                                                                                                              |
| :------------------------------------------------------- | :--------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sync aborted` with exit `0`                             | Local and remote stacks diverged non-interactively         | Compare `gh stack view --json` with remote PRs and reset via `unstack` + `checkout` or `init`.                                                        |
| `sync` exits `3` and restores branches                   | Rebase conflict during automatic `sync`                    | Run `gh stack rebase` to resolve step by step, then `git fetch origin && gh stack push`.                                                              |
| Base changed warning on `sync` or `rebase`               | GitHub retargeted PR base after unmerged branch deletion   | Pass `--accept-base-change` if dropping old base commits is intended.                                                                                 |
| `current branch "..." is not part of a stack` (`exit 2`) | Local tracking missing or stale across worktrees or merges | Run `gh stack unstack --local && gh stack checkout <pr_number>` when the remote stack is truth.                                                       |
| Append a new layer to an existing stack                  | Branch was pushed outside `gh stack submit`                | Run `gh stack link <stack-number> <branch-or-pr>` to append without dropping existing PRs.                                                            |
| Local branches differ from remote stack                  | Rebuilt stack locally or split layers after creation       | Run `gh stack unstack && gh stack init --base main <b1> <b2> ... && gh stack submit --auto`.                                                          |
| Lower PR merged but next PR targets old branch           | Remote base did not retarget `main` cleanly                | Run `gh stack unstack`, `gh api --method PATCH repos/{owner}/{repo}/pulls/<pr> -f base=main`, `gh stack sync --prune`, then `gh stack submit --auto`. |

## Merging and cleanup

Confirm every layer up to the target has `CODEOWNERS` approval, all review threads resolved, and all required checks passing. Because a bare number matches a **stack number** before a **PR number**, verify the target stack with `gh stack view --json` and use the stack number (or omit it on the target stack) before passing `--yes`:

```bash
just pr stack-ready [<pr-number>]
gh stack view --json
gh stack merge [<stack-number> | <pr-number>] --yes --squash
```

After merging, run `git checkout main && git pull && gh stack sync --prune` (or `git fetch origin && gh stack sync --prune` in a linked worktree) and clean stale branches and worktrees per [Cleaning up branches and worktrees](../../../../CONTRIBUTING.md#cleaning-up-branches-and-worktrees).
