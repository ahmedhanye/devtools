# Issue tracking and management

Conventions for creating, linking, and updating GitHub Specs and Tickets in this repository.

## Specs vs. Tickets

Internal issue templates define three issue kinds in [`.github/ISSUE_TEMPLATE/`](../../.github/ISSUE_TEMPLATE/) (alongside public `bug_report.md` and `feature_request.md` templates):

| Kind       | Template                                                | Native Type                                | Labels                                                          | Milestone                                | Role                                                                                       |
| :--------- | :------------------------------------------------------ | :----------------------------------------- | :-------------------------------------------------------------- | :--------------------------------------- | :----------------------------------------------------------------------------------------- |
| **Spec**   | [`spec.yml`](../../.github/ISSUE_TEMPLATE/spec.yml)     | `Feature`                                  | `type:spec`                                                     | Active `Now` or `Next` release Spec only | Tracks a capability or multi-slice effort and owns child sub-issues                        |
| **Ticket** | [`ticket.yml`](../../.github/ISSUE_TEMPLATE/ticket.yml) | `Task` (`Bug` / `Feature` when overridden) | Matching `type:*` & `area:*`                                    | None                                     | Delivers one actionable slice (`feat`, `bug`, `docs`, `infra`, `research`, or `Task` work) |
| **Retro**  | [`retro.yml`](../../.github/ISSUE_TEMPLATE/retro.yml)   | `Task`                                     | `type:infra`, `area:docs`, `area:tooling`, `priority:p2-medium` | None                                     | Tracks periodic documentation, skill, tooling, and ergonomics refinements                  |

Assign milestones only to user-facing Specs committed to an active `Now` or planned `Next` release. Leave child Tickets, backlog Specs, and internal tooling, DX, or retrospective issues unmilestoned unless they directly block a release. See [Milestones and release cadence](releases.md#milestones-and-release-cadence) for naming and cadence rules.

Repository areas group under five labels: `area:backend` (`api`, `core`, `db`, `browser`, `lighthouse`), `area:cli` (`cli`), `area:frontend` (`frontend`), `area:docs` (`docs` and `site`), and `area:tooling` (`.github`, `scripts`, `.agents`). Check live labels (`gh label list`) and milestones (`gh api --paginate repos/{owner}/{repo}/milestones --jq '.[].title'`) rather than guessing names. Draft multi-slice Specs using [`.github/ISSUE_TEMPLATE/spec.yml`](../../.github/ISSUE_TEMPLATE/spec.yml), and split child Tickets using [`.github/ISSUE_TEMPLATE/ticket.yml`](../../.github/ISSUE_TEMPLATE/ticket.yml) linked via the sub-issue and dependency commands below.

## Issue bodies and titles

- **Clean titles.** Omit bracketed prefixes (`[Spec]:`, `[Ticket]:`, `[Slice]:`, `[Bug]:`) and Conventional Commit prefixes (`feat(...):`, `fix(...):`, `chore(...):`). Track kind, type, and area through GitHub Issue Types and labels.
- **Matching sections.** Mirror [`spec.yml`](../../.github/ISSUE_TEMPLATE/spec.yml) (`Overview and problem`, `Expected outcome and acceptance criteria`, optional `Scope and boundaries`) or [`ticket.yml`](../../.github/ISSUE_TEMPLATE/ticket.yml) (`Problem`, `Expected outcome`, `Acceptance criteria`).
- **Problem and outcome only.** Describe the problem and observable expected behavior across public interfaces. Leave out internal file paths, helper names, implementation steps, and standards already documented in [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md) or [`TESTING.md`](../../TESTING.md). Cite a CLI flag, route, or status code only when that external interface is part of the contract.
- **Native hierarchy.** Use GitHub Sub-Issues and native `blocked_by` dependencies instead of duplicating parent links, child lists, or `Blocked by: #...` lines in markdown bodies.

## GitHub CLI and API reference

Because issues and pull requests share one number space on GitHub, and `gh 2.46.0` bypasses templates on `gh issue create` and fails on bare `gh issue view`, use [`issue-helper.sh`](../../scripts/workflow/issue-helper.sh) for inspection, creation (which automatically `PATCH`es native Issue Type), and dependency linking:

| Action                       | Command                                                                                                                                           |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| Inspect PR, Issue & links    | `./scripts/workflow/issue-helper.sh inspect <number>`                                                                                             |
| Create a Spec or Ticket      | `./scripts/workflow/issue-helper.sh create --title "<title>" --type "<Feature\|Task\|Bug>" --label "<label>" [--milestone "<m>"] --body-file <f>` |
| Link child Ticket to Spec    | `./scripts/workflow/issue-helper.sh link-sub <spec_number> <ticket_number> [--dry-run]`                                                           |
| Add blocking dependency      | `./scripts/workflow/issue-helper.sh link-blocker <ticket_number> <blocker_number> [--dry-run]`                                                    |
| List open unassigned tickets | `gh issue list --state open --assignee "" --json number,title,labels`                                                                             |

## Branching, updates, and closing

1. **Claim a ticket.** Prepare its linked branch and worktree using [`ticket-start.ts`](../../scripts/workflow/ticket-start.ts) (`bun run ticket:start <issue-number-or-url>`) per [Working with Git worktrees](branches.md#working-with-git-worktrees).
2. **Keep requirements stable.** Post technical discoveries, blocker updates, and scope decisions as issue comments rather than rewriting ticket requirements. When criteria pass, toggle `- [ ]` to `- [x]` via `gh issue edit <number> --body "$UPDATED_BODY"`.
3. **Auto-close via PR.** Include `Closes #<ticket_number>` in the pull request description so merging closes the ticket automatically. Leave any parent Spec open until all child tickets finish.

## Project board status lifecycle

[`project-status.sh`](../../scripts/workflow/project-status.sh) updates **both** GitHub's native issue status (`Todo`, `In progress`, `In review`, and `Done` when already closed) and Project `#8` (`DevTools`) `Status` (`Todo`, `In Progress`, `In Review`, and `Done`):

```bash
./scripts/workflow/project-status.sh <number> "<Todo|In Progress|In Review|Done>" [--with-parent] [--dry-run]
```

The script checks `gh auth status` for `project` scope first (skipping only the Project `#8` update with a notice when absent while still updating native issue status), skips setting native `Done` on open issues so `Closes #<number>` on PR merge controls closing, and leaves `stderr` visible on API errors. `bun run ticket:start` runs this automatically for `In Progress` with `--with-parent` unless `--no-project` is passed, and `bun run pr` runs it for `In Review`; run `project-status.sh` directly for other transitions such as `Done`.
