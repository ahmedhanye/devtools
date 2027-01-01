# Milestones and release cadence

Planning conventions for GitHub Milestones and how milestones pair with automated SemVer release tools.

Milestones are public shipping commitments rather than backlog folders. Unmilestoned issues form the backlog.

## Naming and cadence

Name each milestone after its user-facing theme or deliverable (such as `Image Compression` or `Search Ranking`), not a SemVer number. Include a version only when the version is an explicit stability commitment (such as `v1.0.0`). Avoid vague buckets (`MVP`, `Phase 2`, `Polish`, `Backlog`, `Future`).

Follow a sequential **Now, Next, Horizon** cadence:

| Slot        | Limit           | Purpose                                                                      |
| :---------- | :-------------- | :--------------------------------------------------------------------------- |
| **Now**     | 1 active        | The single upcoming release driven to completion.                            |
| **Next**    | 1 planned       | The next minor release, used to hold deferred scope from `Now`.              |
| **Horizon** | 0 or 1 optional | A long-term target such as `v1.0.0` for breaking changes or stability gates. |

Avoid parallel feature milestones unless maintaining a stable release line (such as `v1.0.x`) alongside the next minor or major release.

## Scope and progress rules

- **One major capability per milestone.** Keep releases small and frequent.
- **State boundaries.** List explicit in-scope and out-of-scope lines in the milestone description.
- **Due dates as scope cuts.** Omit due dates when shipping strictly by scope; if set, move unfinished items to `Next` on that date.
- **Exclude internal work.** Leave CI, developer tooling, doc cleanups, and retro tasks unmilestoned unless they directly block that release.
- **Assign at Spec granularity only.** Attach milestones only to parent Specs per [templates-and-labels.md](templates-and-labels.md).

## How milestones pair with automated releases

Automated SemVer release tools (such as Release Please or Semantic Release) ignore milestones and compute version bumps from merged commits on the default branch. Keep milestones for forward-looking planning commitments and consult repository release docs for commit-type triggers, pre-1.0 breaking-change rules, and manual version-override trailers.
