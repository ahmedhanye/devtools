---
name: issues
description: Draft, split, and publish outcome-focused Specs, Tickets, and issues. Use when creating, editing, splitting, triaging, or closing issues or managing a backlog.
---

- **Outcome and external-contract boundary.** Describe concrete user or system problems, observable outcomes, verifiable acceptance criteria, explicit non-goals, and public external contracts (CLI flags, routes, status codes, schemas, invariants). Defer internal file paths, helper names, data structures, code recipes, and routine checks from `CODING_STANDARDS.md` or `TESTING.md` to execution.
- **Templates, labels, and milestones.** Read [`references/templates-and-labels.md`](references/templates-and-labels.md) for Spec/Ticket/Retro templates, native types, and area labels (verify live labels and milestones via `just issue meta [--json]`). Read [`references/milestones.md`](references/milestones.md) when naming or assigning milestones to committed `Now`/`Next` release Specs; leave Tickets, exploratory ideas, and internal work unmilestoned.
- **Vertical slicing and backlog hygiene.** Split Specs into small, independently verifiable vertical Tickets with explicit native `blocked_by` edges (expand, migrate in bounded batches, contract for wide refactors). Prune duplicate, superseded, or low-value issues, and pair feature work with targeted reliability, toil-reduction, and ergonomics slices.
- **Titles and bodies.** Omit bracketed (`[Spec]:`, `[Ticket]:`, `[Slice]:`, `[Bug]:`) and Conventional Commit (`feat(...):`, `fix(...):`) prefixes. Mirror `.github/ISSUE_TEMPLATE/` sections, use plain `- ` bullets (not `- [ ]`), and rely on native sub-issue/`blocked_by` links instead of copying parent/child/blocker lists in bodies.
- **CLI helpers.** Use `just issue` and `just project-status` instead of bare `gh 2.46.0` calls; run `just issue --help`, `just project-status --help`, or `just ticket-start --help` for flags, the `apply` JSON schema, and `gh` workarounds:
  - Inspect/meta: `just issue inspect <number>` | `just issue meta [--json]`
  - Create/batch: `just issue create --title "<t>" --type "<Feature|Task|Bug>" --label "<l>" --body-file <f>` | `just issue apply <manifest.json>` (add `--dry-run` first)
  - Update/link/close: `just issue edit|comment|close|link-sub|link-blocker ...` | `gh issue list --state open --assignee "" --json number,title,labels`
  - Board status: `just project-status <number> "<Todo|In Progress|In Review|Done>" [--with-parent]` (`just ticket-start` sets `In Progress`; `just pr` sets `In Review`).
- **Preview and confirmation.** Keep the issue tracker read-only until the user explicitly confirms planned creates, edits, links, comments, status updates, or closures. Read [`references/preview.md`](references/preview.md) before any tracker write (or embed it in the calling workflow's summary artifact when that workflow defines one).
- **Publish and lifecycle.** After confirmation, create Specs before child Tickets and blockers before blocked issues using native links, and post created/updated URLs. Leave active single-PR Tickets lean (record final outcomes in the closing PR) and close via `Closes #<ticket>` (leaving parent Specs open until all children close).
- **Local fallback.** When requested or when no GitHub remote is configured, write numbered files under `.scratch/<feature-slug>/issues/<NN>-<slug>.md` and post their paths.
