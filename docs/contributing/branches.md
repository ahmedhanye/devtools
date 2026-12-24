# Branches

Conventions for local Git setup, branch naming, Git worktrees, and auditing or deleting stale local and remote branches and linked worktrees.

## Local Git setup

Run these one-time Git settings in your clone:

```bash
git config fetch.prune true
git config remote.pushDefault origin
git config push.autoSetupRemote true
git config rerere.enabled true
git config rerere.autoupdate true
```

`fetch.prune` clears stale `refs/remotes/origin/*` tracking references on `git fetch` and `git pull` without deleting local branches.

## Creating and naming branches

- **Ticket branches.** Claim a ticket and check out its linked branch with `gh issue develop` per [Issue tracking and management](issues.md#branching-updates-and-closing).
- **Stacked branches.** Name stack layers `<issue>-<topic>/<layer-number>-<layer-name>` (for example, `102-audit/01-schemas-and-core`). Never create `<branch>/<layer>` while `<branch>` exists locally or on `origin`, because Git cannot store both a branch ref and a folder prefix with the same name; delete or rename the initial branch or pick a distinct prefix first.

## Working with Git worktrees

Keep the primary clone (main checkout) on `main`, and work on tickets inside linked worktrees placed at `~/worktrees/<repo_name>/<branch_name>` where the folder name matches the linked ticket branch name. Do not check out ticket branches inside the main checkout itself; Git also refuses to check out the same branch in two worktrees at once.

Run [`ticket_start.py`](../../scripts/workflow/ticket-start/ticket_start.py) via `just ticket-start` from a clean primary clone on `main` to validate the issue, fast-forward `main`, assign `@me`, create or reuse the linked branch, add or reuse the worktree, run the configured setup command (`workflow.config.json`), and move the ticket (plus any parent Spec) to `In Progress` on the repository's linked GitHub Project:

| Command                                         | Behavior                                                                                                                                                                                                             |
| :---------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `just ticket-start <issue-number-or-url>`       | Accepts `183`, quoted `"#183"` (shells strip unquoted `#` as a comment), or a repository issue URL, creates or reuses the worktree, runs `postCreateCmd` from `workflow.config.json`, and updates the project board. |
| `just ticket-start <issue-or-url> --dry-run`    | Runs preflight checks and prints the planned Git, worktree, setup command, and linked GitHub Project actions without modifying anything.                                                                             |
| `just ticket-start <issue-or-url> --no-project` | Skips the linked GitHub Project status update after preparing the branch and worktree.                                                                                                                               |

Always ensure `bun install` runs inside the new worktree before editing or committing so `node_modules` and `lefthook` hooks are active (`just ticket-start` runs `bun install --frozen-lockfile --prefer-offline` per [`workflow.config.json`](../../workflow.config.json) for new worktrees and on reuse when `node_modules` is missing). If a linked ticket branch is later split into stacked pull request layers, stay in the ticket's worktree folder and check out stack layers there.

## Auditing and cleaning up stale branches and worktrees

GitHub has `deleteBranchOnMerge` enabled, so merged pull request head branches delete automatically on `origin` and open stacked pull requests retarget to the merged base. GitHub does not delete closed-without-merge pull request branches, branches without a pull request (such as pre-split `gh issue develop` branches), or protected branches.

> [!WARNING]
> Because `main` accepts squash merges only, `git branch --merged main` misses merged branches and `git branch -d` rejects them. Deleting a squash-merged local branch requires `git branch -D`, so verify pull request state and unpushed commits before deleting rather than piping `[gone]` branches directly into `-D`.

Run [`branch_cleanup.py`](../../scripts/workflow/branch-cleanup/branch_cleanup.py) via `just branches-clean` to audit local branches, remote branches, and linked worktrees, then confirm cleanup of safe items:

| Command                          | Behavior                                                                                                                            |
| :------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| `just branches-clean`            | Fetches and prunes `origin`, prints `Protected`, `Needs review`, and `Safe to delete`, and prompts `y/N` to clean `Safe to delete`. |
| `just branches-clean --dry-run`  | Prints the grouped summary without prompting or deleting anything.                                                                  |
| `just branches-clean --yes`      | Deletes `Safe to delete` branches and worktrees without an interactive prompt (required for non-TTY shells).                        |
| `just branches-clean --no-fetch` | Skips `git fetch --prune` before auditing.                                                                                          |

Each branch is listed once with its location (`local & origin`, `local`, or `origin`) and reason:

| Classification | Criteria                                                                                                                                                                                                                                                                                                                                                                                           | Action                                                                                                                                      |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| Protected      | `main`, `release-please--*`, primary clone worktree, the current active worktree (`$PWD`) and its checked-out branch, locked worktrees, open PR heads, or pre-split ticket branches with open stack PRs or an open tracking issue                                                                                                                                                                  | Never deleted. Running from a linked worktree cleans other safe items while protecting the active worktree.                                 |
| Safe to delete | `MERGED` PR branches (including squash-merged stack layers) whose local and remote tips are at or behind `headRefOid` with no unpushed commits, pre-split branches whose tracking issue is `CLOSED` with at least one `MERGED` stack PR, zero open PRs, and no unpushed local commits ahead of `origin`, plus Git-clean linked worktrees holding them (gitignored files are treated as disposable) | Deleted in safe order (worktrees, `git worktree prune`, atomic `git update-ref -d`, lease-checked `LEFTHOOK=0 git push`) on `y` or `--yes`. |
| Needs review   | Dirty linked worktrees (uncommitted tracked or untracked changes), `MERGED` PR branches with post-merge or unverified commits beyond `headRefOid`, local pre-split branches with unpushed commits, closed-without-merge PRs, detached worktrees, or branches without a PR or closed-ticket stack match                                                                                             | Display-only. Inspect and clean manually if no longer needed.                                                                               |

Never pass `--force` to `git worktree remove` without inspecting dirty or untracked files first. If a remote lease check fails because `origin` moved during the audit, re-run `just branches-clean`.

For stacked pull requests, clean up merged stack layers with `gh stack sync --prune` per [Merging and cleanup](pull-request.md#merging-and-cleanup).

For an optional local-only shortcut on squash-merged pull request branches, install [`seachicken/gh-poi`](https://github.com/seachicken/gh-poi) (`gh extension install seachicken/gh-poi`, then run `gh poi --dry-run` and `gh poi`); it never deletes remote branches and ignores branches without pull requests.
