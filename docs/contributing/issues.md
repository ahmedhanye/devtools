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

Repository areas group under five labels: `area:backend` (`api`, `core`, `db`, `browser`, `lighthouse`), `area:cli` (`cli`), `area:frontend` (`frontend`), `area:docs` (`docs` and `site`), and `area:tooling` (`.github`, `scripts`, `.agents`). Check live labels and open milestones with `just issue meta` (`--json` supported) rather than guessing names. Draft multi-slice Specs using [`.github/ISSUE_TEMPLATE/spec.yml`](../../.github/ISSUE_TEMPLATE/spec.yml), and split child Tickets using [`.github/ISSUE_TEMPLATE/ticket.yml`](../../.github/ISSUE_TEMPLATE/ticket.yml) linked via the sub-issue and dependency commands below.

## Issue bodies and titles

- **Clean titles.** Omit bracketed prefixes (`[Spec]:`, `[Ticket]:`, `[Slice]:`, `[Bug]:`) and Conventional Commit prefixes (`feat(...):`, `fix(...):`, `chore(...):`). Track kind, type, and area through GitHub Issue Types and labels.
- **Matching sections.** Mirror [`spec.yml`](../../.github/ISSUE_TEMPLATE/spec.yml) (`Overview and problem`, `Expected outcome and acceptance criteria`, optional `Scope and boundaries`) or [`ticket.yml`](../../.github/ISSUE_TEMPLATE/ticket.yml) (`Problem`, `Expected outcome`, `Acceptance criteria`).
- **Problem and outcome only.** Describe the problem and observable expected behavior across public interfaces. Leave out internal file paths, helper names, implementation steps, and standards already documented in [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md) or [`TESTING.md`](../../TESTING.md). Cite a CLI flag, route, or status code only when that external interface is part of the contract.
- **Plain bullet acceptance criteria.** List observable acceptance criteria as plain Markdown bullets (`- `) rather than task checkboxes (`- [ ]`). Issue state, linked pull requests, and native Sub-Issues track completion without manual checkbox syncing.
- **Native hierarchy.** Use GitHub Sub-Issues and native `blocked_by` dependencies instead of duplicating parent links, child lists, or `Blocked by: #...` lines in markdown bodies.

## GitHub CLI and API reference

Because issues and pull requests share one number space on GitHub, and `gh 2.46.0` bypasses templates on `gh issue create`, fails on bare `gh issue view`, and rejects `stateReason` in `gh issue list --json`, use [`issue_helper.py`](../../scripts/workflow/issue-helper/issue_helper.py) via `just issue` for issue reads, writes, batch creation, and dependency linking:

| Action                       | Command                                                                                                                                   |
| :--------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| Inspect PR, Issue & links    | `just issue inspect <number>` (includes `body`, `comments`, parent, sub-issues, and open blockers)                                        |
| List labels & milestones     | `just issue meta [--json]`                                                                                                                |
| Create a Spec or Ticket      | `just issue create --title "<title>" --type "<Feature\|Task\|Bug>" --label "<label>" [--milestone "<m>"] --body-file <f> [--dry-run]`     |
| Edit an existing issue       | `just issue edit <number> [--title "<t>"] [--body-file <f>] [--add-label <l>] [--remove-label <l>] [--milestone "<m\|none>"] [--dry-run]` |
| Post an issue comment        | `just issue comment <number> (--body "<text>" \| --body-file <f>) [--dry-run]`                                                            |
| Close an issue               | `just issue close <number> [--reason completed\|not_planned] [--comment "<text>" \| --comment-file <f>] [--dry-run]`                      |
| Batch create & link issues   | `just issue apply <manifest.json> [--dry-run]` (creates Specs before child Tickets and links `sub_issues` and `blocked_by`)               |
| Link child Ticket to Spec    | `just issue link-sub <spec_number> <ticket_number> [--dry-run]`                                                                           |
| Add blocking dependency      | `just issue link-blocker <ticket_number> <blocker_number> [--dry-run]`                                                                    |
| List open unassigned tickets | `gh issue list --state open --assignee "" --json number,title,labels`                                                                     |

### `apply` manifest JSON schema

Pass a JSON file with a single top-level `issues` array to `just issue apply <manifest.json> [--dry-run]`. Unrecognized top-level or entry keys (such as snake_case `blocked_by`) and invalid field types fail validation before creating any issues.

| Field       | Required | Type                           | Notes                                                                    |
| :---------- | :------- | :----------------------------- | :----------------------------------------------------------------------- |
| `key`       | No       | `string`                       | Unique local identifier referenced by `parent` or `blockedBy`            |
| `type`      | Yes      | `"Feature" \| "Task" \| "Bug"` | Native GitHub issue type (`Feature` entries are created before children) |
| `title`     | Yes      | `string`                       | Clean title without bracketed or Conventional Commit prefixes            |
| `labels`    | Yes      | `string[]`                     | Non-empty array of non-empty label names                                 |
| `body`      | One of   | `string`                       | Inline Markdown body (mutually exclusive with `bodyFile`)                |
| `bodyFile`  | One of   | `string`                       | Path to a readable Markdown body file                                    |
| `parent`    | No       | `number \| string`             | Existing issue number or manifest `key` linked via `sub_issues`          |
| `blockedBy` | No       | `Array<number \| string>`      | Existing issue numbers or manifest `key`s linked via `blocked_by`        |
| `milestone` | No       | `string`                       | Open milestone title, numeric ID, or `none`                              |

```json
{
  "issues": [
    {
      "key": "spec-1",
      "type": "Feature",
      "title": "Parent capability",
      "labels": ["type:spec"],
      "milestone": "Image Compression",
      "bodyFile": "spec.md"
    },
    {
      "key": "ticket-a",
      "type": "Task",
      "title": "First slice",
      "labels": ["area:cli", "type:feat"],
      "body": "### Expected outcome\nDone.",
      "parent": "spec-1",
      "blockedBy": [10]
    }
  ]
}
```

## Branching, updates, and closing

1. **Claim a ticket.** Prepare its linked branch and worktree using [`ticket_start.py`](../../scripts/workflow/ticket-start/ticket_start.py) (`just ticket-start <issue-number-or-url>`) per [Working with Git worktrees](branches.md#working-with-git-worktrees).
2. **Keep active Tickets lean.** Leave an active single-PR Ticket's body and comments untouched during implementation and record final outcomes and any deviations once in the closing pull request description. Edit parked issues (backlog, upfront planning, or paused handoffs) and parent Specs directly via `just issue edit`. Split unrelated or added scope into a new linked issue, and close invalid or wrong-premise issues with `just issue close <number> --reason not_planned --comment "<why>"`.
3. **Auto-close via PR.** Include `Closes #<ticket_number>` in the pull request description (or `Part of #<ticket_number>` on intermediate stack layers) so GitHub links the PRs natively in the Development sidebar and timeline and closes the ticket on merge. Leave any parent Spec open until all child tickets finish.

## Project board status lifecycle

[`project_status.py`](../../scripts/workflow/project-status/project_status.py) auto-discovers the repository's linked open GitHub Project via `repository.projectsV2` (optional `"project": { "title": "..." }` in [`workflow.config.json`](../../workflow.config.json) disambiguates when multiple projects are linked) and updates **both** GitHub's native issue status (`Todo`, `In progress`, `In review`, and `Done` when already closed) and the project board (`Todo`, `In Progress`, `In Review`, and `Done`):

```bash
just project-status <number> "<Todo|In Progress|In Review|Done>" [--with-parent] [--dry-run]
```

The module checks `gh auth status` for `project` scope first (skipping only the linked GitHub Project update with a notice when absent while still updating native issue status), skips setting native `Done` on open issues so `Closes #<number>` on PR merge controls closing, and leaves `stderr` visible on API errors. `just ticket-start` calls it directly for `In Progress` with `--with-parent` unless `--no-project` is passed, and `just pr` calls it for `In Review`; run `just project-status` directly for other transitions such as `Done`.
