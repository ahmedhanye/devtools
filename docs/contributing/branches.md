# Branches

Conventions for branch naming, starting work in linked Git worktrees, and cleaning up stale branches and worktrees. For one-time Git defaults, run `just git-setup` ([Local setup](../../CONTRIBUTING.md#local-setup)).

## Creating and naming branches

- **Ticket branches.** Claim a ticket and check out its linked branch via `just ticket-start` (or `gh issue develop`) per [Issue tracking and management](issues.md#branching-updates-and-closing).
- **Stacked branches.** Name layers `<issue>-<topic>/<layer-number>-<layer-name>` (for example, `102-audit/01-schemas-and-core`). Do not create `<branch>/<layer>` while `<branch>` exists locally or on `origin`, because Git cannot store both a branch ref and a folder prefix with the same name.

## Working with Git worktrees

Keep the primary clone on `main` and work inside linked worktrees at `~/worktrees/<repo_name>/<branch_name>` (folder name matching the branch name). Git forbids checking out the same branch in two worktrees simultaneously.

Run `just ticket-start` ([`ticket_start.py`](../../scripts/workflow/ticket-start/ticket_start.py)) from a clean primary clone on `main` to validate the issue, fast-forward `main`, assign `@me`, create or reuse the linked branch and worktree, run `postCreateCmd` from [`workflow.config.json`](../../workflow.config.json), and move the ticket (plus any parent Spec) to `In Progress` per [Project board status lifecycle](issues.md#project-board-status-lifecycle):

| Command                                         | Behavior                                                                                                                               |
| :---------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| `just ticket-start <issue-number-or-url>`       | Accepts `183`, quoted `"#183"` (shells treat unquoted `#` as a comment), or an issue URL; runs setup and updates project board status. |
| `just ticket-start <issue-or-url> --dry-run`    | Prints planned Git, worktree, setup, and project-board actions without modifying state.                                                |
| `just ticket-start <issue-or-url> --no-project` | Skips the linked GitHub Project status update.                                                                                         |

When splitting a linked ticket branch into stacked PR layers, stay in the ticket's worktree folder and check out layers there.

## Cleaning up branches and worktrees

Run `just branches-clean [--dry-run | --yes | --no-fetch]` ([`branch_cleanup.py`](../../scripts/workflow/branch-cleanup/branch_cleanup.py)) to audit and delete stale local branches, remote branches, and linked worktrees (`--yes` skips the prompt in non-TTY shells).

- Do not pipe `[gone]` branches directly into `git branch -D`; because `main` squash-merges, verify PR state and unpushed commits first (which `just branches-clean` does).
- Do not pass `--force` to `git worktree remove` without inspecting dirty or untracked files first.
- For merged stacked PR layers, run `gh stack sync --prune` per [Merging and cleanup](stacked-prs.md#merging-and-cleanup).
