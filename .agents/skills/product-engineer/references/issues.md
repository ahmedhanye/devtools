# Specs, tickets, and backlog hygiene

Reference rules for drafting outcome-focused Specs, slicing vertical Tickets, and keeping the backlog lean.

## Outcome and external-contract boundary

Separate durable issue definitions from just-in-time execution planning.

- **Include in Specs and Tickets.** State the concrete user or system problem, observable expected outcomes, verifiable acceptance criteria, explicit non-goals, and hard external contracts (public CLI flags, routes, status codes, schema compatibility, or non-negotiable invariants).
- **Defer to execution time.** Leave out internal file paths, module or helper names, internal data structures, step-by-step code recipes, and generic lint, test, or build checks already required by `TESTING.md` or `CODING_STANDARDS.md`.

## Vertical tracer-bullet slicing

Split multi-part Specs into small, independently verifiable vertical Tickets across affected layers rather than horizontal database, API, and UI layers.

- **Size for one focused task.** Keep each Ticket small enough to implement, verify, and review in one bounded change, with explicit blocking edges where order matters.
- **Sequence wide refactors.** Use expand, migrate in bounded batches, and contract when a single vertical slice is impractical.
- **Match live labels.** Inspect live repository labels (such as feature, bug, refactor, test, docs, infra, or research) and assign matching labels per Ticket rather than reusing one label across every slice.

## Backlog hygiene

Keep the issue tracker an actionable near-term commitment list rather than an unbounded archive.

- **Use Now, Next, and Horizon cadence.** Assign active milestones only to committed Now or planned Next release Specs; leave exploratory ideas and backlog items unmilestoned.
- **Prune stale work.** Flag duplicate, superseded, or low-value issues for closure during triage.
- **Balance maintenance.** Pair feature work with targeted reliability, toil-reduction, and codebase-ergonomics slices instead of deferring maintenance indefinitely.

## Fallback Spec structure

When the repository defines no Spec template, keep only sections that add concrete value:

- **Overview and problem.** What capability this introduces and what concrete problem it solves.
- **Expected outcome and acceptance criteria.** Observable checklist items proving the capability is complete.
- **Scope and boundaries (optional).** Out-of-scope items, external contracts, or cross-module boundaries when non-obvious.

## Fallback Ticket structure

When the repository defines no Ticket template, keep only sections that add value:

- **Problem (optional).** Concrete defect, gap, or motivation for the slice.
- **Expected outcome.** Observable behavior across public interfaces when done.
- **Acceptance criteria.** Verifiable checks proving the expected outcome holds.

## Preview and publishing

- **Unified preview.** Combine all planned creates, edits, links, status updates, and closures into `product_engineer_preview_<slug>.md`, putting closures in a dedicated warning block. Keep the top summary within the [human-report](../../human-report/SKILL.md) 700-word budget (verbatim issue bodies below it are exempt).
  - Open the summary with a compact Mermaid `flowchart TD` (<=10 nodes; group sequential chains when a batch exceeds 10 items) showing Spec-to-Ticket hierarchy as solid edges and `blocked_by` dependencies as dashed edges.
  - When proposing more than 7 actions, add a summary count table and group items under `Close`, `Create / Edit`, and `Defer / No change`.
  - Render each issue as an H3 heading, one compact metadata line (`Type`, `Labels`, `Milestone`), and its verbatim body inside a four-backtick `md` fence so nested triple-backtick blocks render intact.
- **Publish order.** After explicit confirmation, create Specs before child Tickets and blockers before blocked issues using repository templates, live labels, active milestones, and native sub-issue and blocking links. Then post the created or updated links.
- **Local fallback.** When requested or when no GitHub remote is configured, write numbered files under `.scratch/<feature-slug>/issues/<NN>-<slug>.md` instead of creating GitHub issues, then post the created or updated file paths.
