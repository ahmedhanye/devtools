# Issue tracking and management

Conventions for creating, linking, and updating GitHub Specs and Tickets.

## Specs vs. Tickets

Three internal issue templates live in [`.github/ISSUE_TEMPLATE/`](../../.github/ISSUE_TEMPLATE/) (alongside public `bug_report.md` and `feature_request.md`):

| Kind       | Template                                                | Native type                                | Labels                                                          | Milestone                                | Role                                                                                 |
| :--------- | :------------------------------------------------------ | :----------------------------------------- | :-------------------------------------------------------------- | :--------------------------------------- | :----------------------------------------------------------------------------------- |
| **Spec**   | [`spec.yml`](../../.github/ISSUE_TEMPLATE/spec.yml)     | `Feature`                                  | `type:spec`                                                     | Active `Now` or `Next` release Spec only | Tracks a capability or multi-slice effort and owns child sub-issues.                 |
| **Ticket** | [`ticket.yml`](../../.github/ISSUE_TEMPLATE/ticket.yml) | `Task` (`Bug` / `Feature` when overridden) | Matching `type:*` & `area:*`                                    | None                                     | Delivers one actionable slice (`feat`, `bug`, `docs`, `infra`, `research`, or task). |
| **Retro**  | [`retro.yml`](../../.github/ISSUE_TEMPLATE/retro.yml)   | `Task`                                     | `type:infra`, `area:docs`, `area:tooling`, `priority:p2-medium` | None                                     | Tracks periodic documentation, skill, tooling, and ergonomics refinements.           |

For milestone naming, cadence, and scope rules, see [Milestones and release cadence](milestones.md).

Area labels: `area:backend` (`api`, `core`, `db`, `browser`, `lighthouse`), `area:cli` (`cli`), `area:frontend` (`frontend`), `area:docs` (`docs`, `site`), and `area:tooling` (`.github`, `scripts`, `.agents`). Check live labels and open milestones with `just issue meta [--json]`.

## Issue bodies and titles

- **Clean titles.** Omit bracketed prefixes (`[Spec]:`, `[Ticket]:`, `[Slice]:`, `[Bug]:`) and Conventional Commit prefixes (`feat(...):`, `fix(...):`, `chore(...):`). Track kind, type, and area via native types and labels.
- **Matching sections.** Mirror [`spec.yml`](../../.github/ISSUE_TEMPLATE/spec.yml) (`Overview and problem`, `Expected outcome and acceptance criteria`, optional `Scope and boundaries`) or [`ticket.yml`](../../.github/ISSUE_TEMPLATE/ticket.yml) (`Problem`, `Expected outcome`, `Acceptance criteria`).
- **Problem and outcome only.** Describe observable behavior across public interfaces. Omit internal paths, helper names, implementation steps, and rules from [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md) or [`TESTING.md`](../../TESTING.md). Cite a CLI flag, route, or status code only when it is part of the external contract.
- **Plain bullets, native hierarchy.** List acceptance criteria with `- ` (not checkboxes `- [ ]`). Use GitHub Sub-Issues and native `blocked_by` dependencies instead of duplicating parent, child, or blocker lists in bodies.

## GitHub CLI and API reference

Because `gh 2.46.0` bypasses templates on `gh issue create`, fails on bare `gh issue view`, and rejects `stateReason` in `gh issue list --json`, use `just issue` ([`issue_helper.py`](../../scripts/workflow/issue-helper/issue_helper.py)):

| Action                       | Command                                                                                                                                   |
| :--------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| Inspect PR, Issue & links    | `just issue inspect <number>` (includes `body`, `comments`, parent, sub-issues, open blockers)                                            |
| List labels & milestones     | `just issue meta [--json]`                                                                                                                |
| Create a Spec or Ticket      | `just issue create --title "<title>" --type "<Feature\|Task\|Bug>" --label "<label>" [--milestone "<m>"] --body-file <f> [--dry-run]`     |
| Edit an existing issue       | `just issue edit <number> [--title "<t>"] [--body-file <f>] [--add-label <l>] [--remove-label <l>] [--milestone "<m\|none>"] [--dry-run]` |
| Post an issue comment        | `just issue comment <number> (--body "<text>" \| --body-file <f>) [--dry-run]`                                                            |
| Close an issue               | `just issue close <number> [--reason completed\|not_planned] [--comment "<text>" \| --comment-file <f>] [--dry-run]`                      |
| Batch create & link issues   | `just issue apply <manifest.json> [--dry-run]` (creates Specs before children; links `sub_issues` and `blocked_by`)                       |
| Link child Ticket to Spec    | `just issue link-sub <spec_number> <ticket_number> [--dry-run]`                                                                           |
| Add blocking dependency      | `just issue link-blocker <ticket_number> <blocker_number> [--dry-run]`                                                                    |
| List open unassigned tickets | `gh issue list --state open --assignee "" --json number,title,labels`                                                                     |

### `apply` manifest JSON schema

Pass a JSON file with a top-level `issues` array to `just issue apply`. Unknown keys (such as `blocked_by`) and invalid types fail before creating any issue:

| Field       | Required | Type                           | Notes                                                             |
| :---------- | :------- | :----------------------------- | :---------------------------------------------------------------- |
| `key`       | No       | `string`                       | Local ID referenced by `parent` or `blockedBy`                    |
| `type`      | Yes      | `"Feature" \| "Task" \| "Bug"` | Native issue type (`Feature` entries created before children)     |
| `title`     | Yes      | `string`                       | Clean title without bracketed or Conventional Commit prefixes     |
| `labels`    | Yes      | `string[]`                     | Non-empty array of label names                                    |
| `body`      | One of   | `string`                       | Inline Markdown body (exclusive with `bodyFile`)                  |
| `bodyFile`  | One of   | `string`                       | Path to a readable Markdown body file                             |
| `parent`    | No       | `number \| string`             | Existing issue number or manifest `key` linked via `sub_issues`   |
| `blockedBy` | No       | `Array<number \| string>`      | Existing issue numbers or manifest `key`s linked via `blocked_by` |
| `milestone` | No       | `string`                       | Open milestone title, numeric ID, or `none`                       |

```json
{
  "issues": [
    {
      "key": "spec-1",
      "type": "Feature",
      "title": "Parent capability",
      "labels": ["type:spec"],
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

1. **Claim a ticket.** Run `just ticket-start <issue-number-or-url>` per [Working with Git worktrees](branches.md#working-with-git-worktrees).
2. **Keep active Tickets lean.** Leave an active single-PR Ticket untouched during implementation; record final outcomes and deviations in the closing PR. Edit parked issues and parent Specs with `just issue edit`. Split unrelated scope into a new linked issue, and close invalid issues with `just issue close <number> --reason not_planned --comment "<why>"`.
3. **Auto-close via PR.** Link issues via `Closes #<ticket_number>` (or `Part of #<ticket_number>` on intermediate stack layers) per [Shared pull request rules](pull-request.md#shared-pull-request-rules). Leave parent Specs open until all children close.

## Project board status lifecycle

`just project-status` ([`project_status.py`](../../scripts/workflow/project-status/project_status.py)) auto-discovers the repository's linked open GitHub Project via `repository.projectsV2` (optional `"project": { "title": "..." }` in [`workflow.config.json`](../../workflow.config.json) disambiguates multiple projects) and updates both native issue status (`Todo`, `In progress`, `In review`, and `Done` when closed) and the project board (`Todo`, `In Progress`, `In Review`, `Done`):

```bash
just project-status <number> "<Todo|In Progress|In Review|Done>" [--with-parent] [--dry-run]
```

If `gh auth status` lacks `project` scope, only native issue status updates (with a notice). Open issues skip native `Done` so `Closes #<number>` handles closing. `just ticket-start` sets `In Progress` (`--with-parent`, unless `--no-project`) and `just pr` sets `In Review`.
