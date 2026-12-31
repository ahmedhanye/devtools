# Milestones and release cadence

Planning conventions for GitHub Milestones and how milestones pair with automated Release Please versioning. For release PR automation, binaries, and GitHub Pages deployment, see [Releases and distribution](../../../../docs/architecture/releases.md).

Milestones are public shipping commitments rather than backlog folders. Unmilestoned issues form the backlog.

## Naming and cadence

Name each milestone after its user-facing theme or deliverable (such as `Core & Lighthouse` or `Image Compression`), not a SemVer number. Include a version only when the version is an explicit stability commitment (such as `v1.0.0`). Avoid vague buckets (`MVP`, `Phase 2`, `Polish`, `Backlog`, `Future`).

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

## How milestones pair with Release Please

Release Please ignores GitHub Milestones and computes SemVer bumps from merged commits on `main`:

| Mechanism            | Direction                  | Trigger                                                          | Answers                                                                 |
| :------------------- | :------------------------- | :--------------------------------------------------------------- | :---------------------------------------------------------------------- |
| **GitHub Milestone** | Forward-looking planning   | Maintainer assigns Specs                                         | What must finish before we cut the next release?                        |
| **Release Please**   | Backward-looking packaging | Merged `feat:`, `fix:`, `perf:`, and `revert:` commits on `main` | Given what landed on `main`, what is the next SemVer tag and changelog? |

1. **Patch releases (`vX.Y.Z+1`) from `main`.** Runtime `fix:`, `perf:`, and `revert:` commits open a patch Release PR only before the first `feat:` for the next minor merges to `main`.
2. **Pre-1.0 breaking changes (`feat!:`).** With `"bump-minor-pre-major": true` in [`release-please-config.json`](../../../../release-please-config.json), breaking changes during `0.x` bump minor rather than jumping to `1.0.0`.
3. **Manual version overrides.** Graduating to `v1.0.0` without a breaking change is the sole exception to the empty squash-body rule in [pull-request](../../pull-request/SKILL.md): squash-merge a PR touching at least one non-excluded path with `--body "Release-As: 1.0.0"`.
