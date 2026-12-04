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

Create and initialize a ticket worktree after updating `main` from `origin`:

```bash
MAIN_CHECKOUT="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
REPO_NAME="$(basename "$MAIN_CHECKOUT")"

# 1. Fast-forward local main from origin before branching
git fetch origin main
git -C "$MAIN_CHECKOUT" pull --ff-only origin main

# 2. Create the linked branch on GitHub without checking it out in the main checkout
gh issue develop <ticket_number> --base main

# 3. Fetch the branch, add its linked worktree, and install dependencies
git fetch origin
BRANCH="$(gh issue develop <ticket_number> --list | cut -f1)"
mkdir -p "$HOME/worktrees/$REPO_NAME"
git worktree add "$HOME/worktrees/$REPO_NAME/$BRANCH" "$BRANCH"
(cd "$HOME/worktrees/$REPO_NAME/$BRANCH" && bun install)
```

Always run `bun install` inside the new worktree immediately after `git worktree add` so `node_modules` and `lefthook` hooks are available before editing or committing. If a linked ticket branch is later split into stacked pull request layers, stay in the ticket's worktree folder and check out stack layers there.

## Auditing and cleaning up stale branches and worktrees

GitHub has `deleteBranchOnMerge` enabled, so merged pull request head branches delete automatically on `origin` and open stacked pull requests retarget to the merged base. GitHub does not delete closed-without-merge pull request branches, branches without a pull request (such as pre-split `gh issue develop` branches), or protected branches.

> [!WARNING]
> Because `main` accepts squash merges only, `git branch --merged main` misses merged branches and `git branch -d` rejects them. Deleting a squash-merged local branch requires `git branch -D`, so verify pull request state and unpushed commits before deleting rather than piping `[gone]` branches directly into `-D`.

Run these read-only commands (with explicit `--json` fields for `gh` compatibility) before deleting any branch:

```bash
git fetch --prune
git worktree list --porcelain
git for-each-ref \
  --format="%(refname:short) | %(objectname:short) | %(upstream:short) | %(upstream:track) | %(worktreepath) | %(committerdate:short)" \
  refs/heads/
gh api repos/{owner}/{repo}/branches --paginate --jq '.[] | "\(.name) | \(.commit.sha)"'
gh pr list --state open --json number,headRefName,baseRefName,title
gh pr list --state all --limit 100 --json number,headRefName,headRefOid,state,mergedAt
```

For every linked worktree reported by `git worktree list --porcelain`, also inspect `git -C <worktree_path> status --short` to verify whether it has uncommitted or untracked files.

Classify each non-default local branch, remote branch, and linked worktree:

| Classification | Criteria                                                                                                                                                                                                                                                                                                                                                                                                      | Action                                                                                                                                                                                                    |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protected      | `main`, the current active worktree (`$PWD`), linked worktrees with uncommitted or untracked changes or open PRs, open PR heads (including active `gh-stack` layers), or `release-please--*`                                                                                                                                                                                                                  | Keep.                                                                                                                                                                                                     |
| Safe to delete | Associated PR is `MERGED` and the tip of the branch being deleted (local tip for local deletion; remote tip for remote deletion) matches `headRefOid` (or local has no unpushed commits beyond the merged PR), including `[gone]` and no-upstream squash-merged branches. If checked out in a non-active linked worktree, that worktree must also be clean (`git -C <worktree_path> status --short` is empty) | Delete after confirmation (remove the linked worktree first, then delete the branch).                                                                                                                     |
| Needs review   | Unpushed local commits (`[ahead N]` or local tip mismatch), remote tip mismatch with `headRefOid`, dirty linked worktree, closed-without-merge PR, or no PR                                                                                                                                                                                                                                                   | Inspect commits against `main` (`git log main..<branch>`), worktree status (`git -C <worktree_path> status --short`), and any linked issue (`gh issue view <number> --json state,title`) before deciding. |

Delete only confirmed branches and worktrees:

```bash
# Remove a clean, confirmed linked worktree before deleting its branch (run from outside that worktree, such as the main checkout)
git worktree remove <worktree_path>
git worktree prune

# Delete a local branch
git branch -D <branch>

# Delete a remote branch atomically only if it still points to <audited-sha> (skips local pre-push hooks) and prune its tracking ref
LEFTHOOK=0 git push --force-with-lease=refs/heads/<branch>:<audited-sha> origin :refs/heads/<branch> && git fetch --prune
```

Never pass `--force` to `git worktree remove` without inspecting dirty or untracked files and getting explicit confirmation.

If the lease check fails because the remote branch moved after the audit, stop and re-run the audit before deleting.

For stacked pull requests, clean up merged stack layers with `gh stack sync --prune` per [Stacked pull requests](pull-request/stacked-prs.md#5-merging-and-cleanup).

For an optional local-only shortcut on squash-merged pull request branches, install [`seachicken/gh-poi`](https://github.com/seachicken/gh-poi) (`gh extension install seachicken/gh-poi`, then run `gh poi --dry-run` and `gh poi`); it never deletes remote branches and ignores branches without pull requests.
