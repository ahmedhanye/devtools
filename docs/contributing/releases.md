# Releases and distribution

Automated semantic versioning via Google Release Please and standalone binary distribution via GitHub Actions.

```mermaid
flowchart LR
  Squash["Squash merge on main<br/>(feat / fix / perf / revert)"] --> RP["Release Please PR<br/>(chore(main): release X.Y.Z)"]
  RP -- Merge --> Tag["Git Tag (vX.Y.Z)"]
  Tag --> Build["Compile 4 native binaries<br/>(linux/darwin × x64/arm64)"]
  Build --> Checksum["Generate SHA256SUMS.txt<br/>(checksum manifest)"]
  Checksum --> Publish["Attach to GitHub Release"]
```

## Release Please version triggers

Configured in [`release-please-config.json`](../../release-please-config.json):

- `fix:`, `perf:`, `revert:` trigger a patch bump (`v0.0.X`); `feat:` triggers a minor bump (`v0.X.0`); `!:` triggers a minor bump while `< 1.0.0` (via `"bump-minor-pre-major": true`) and a major bump (`vX.0.0`) from `1.0.0` onward. When no prior release exists, Release Please uses `initial-version` from [`release-please-config.json`](../../release-please-config.json) instead of applying a breaking-change bump.
- All other Conventional Commit types (`chore:`, `ci:`, `docs:`, `style:`, `refactor:`, `test:`, `build:`) are hidden from the changelog unless paired with `!:`.
- Starting with `0.1.1+` (keeping existing `main` history and the inaugural `0.1.0` release entries intact), reserve `feat:` and `fix:` strictly for user-facing runtime changes rather than internal scaffolding. See [Commits](commits.md#commit-types) for the full type and release-safety rules.
- Generated `CHANGELOG.md` and GitHub Release bodies use the default Release Please parser with plain section headings (`Features`, `Bug Fixes`, `Performance`, `Reverts`), no inline `(@author)` handles, and changelog-only GitHub Release bodies (no appended install footer or highlights boilerplate).
- Commits touching only `exclude-paths` (`.agents`, `.github`, `docs`, `scripts`, `site`) are ignored by Release Please. `CHANGELOG.md` is listed in [`.oxfmtrc.json`](../../.oxfmtrc.json) `ignorePatterns` and excluded from `lint:docs` ([`scripts/verify-docs/verify-docs.ts`](../../scripts/verify-docs/verify-docs.ts)) so Release Please PRs pass `bun fmt --check .` and documentation verification.

## Release pull request workflow

Release Please maintains an open release pull request (`chore(main): release X.Y.Z`) with `"draft": true` and `"force-tag-creation": true`. When a Release Please PR is approved to run, [`.github/workflows/release-verify.yml`](../../.github/workflows/release-verify.yml) verifies all 4 native targets outside the repository. Merging the Release PR into `main` triggers [`.github/workflows/release.yml`](../../.github/workflows/release.yml) to:

1. Create the Git release tag and draft GitHub Release.
2. Compile standalone native binaries on `ubuntu-24.04`, `ubuntu-24.04-arm`, `macos-15`, and `macos-15-intel` (with ad-hoc `codesign` on macOS), package versionless `.tar.gz` archives (`devtools-linux-x64.tar.gz`, `devtools-linux-arm64.tar.gz`, `devtools-darwin-arm64.tar.gz`, `devtools-darwin-x64.tar.gz`), and verify each archive outside the repository.
3. Compute `SHA256SUMS.txt` and SLSA build provenance attestations (`actions/attest-build-provenance`).
4. Upload the archives and checksums to the draft release and un-draft it (`gh release edit --draft=false`) only after every target passes.
5. Call the reusable [`.github/workflows/deploy-pages.yml`](../../.github/workflows/deploy-pages.yml) workflow to build the static export of `site/` (with `scripts/install/install.sh` copied into `/devtools/install.sh`), run static artifact checks, deploy to GitHub Pages, and verify live HTTP responses.

## GitHub Pages deployment

[`.github/workflows/deploy-pages.yml`](../../.github/workflows/deploy-pages.yml) publishes the Product Docs site and installer script to `https://ahmedhanye.github.io/devtools/`.

- **Automatic deploys:** `.github/workflows/release.yml` calls `deploy-pages.yml` via `workflow_call` after `publish-release-assets` un-drafts the GitHub Release.
- **Manual deploys:** Trigger `workflow_dispatch` on `deploy-pages.yml` to deploy `main` by default, or pass the optional `ref` input (for example `v0.1.0`) to deploy a specific release tag.
- **Verification gates:** Before deploying, the workflow runs `scripts/verify-site/verify-site.ts` against `site/out` (required files, `.nojekyll`, root `404.html`, `/devtools` prefix, internal links, static search JSON, and `install.sh` byte parity). After deploying, bounded HTTP smoke checks verify the live landing page, docs page, static search index, and `install.sh`.
- **One-time repository settings:** Enable **GitHub Actions** as the Pages source in Settings → Pages, confirm the `github-pages` environment branch policy allows `main` (and release tags if deploying by tag), and set the repository homepage URL to `https://ahmedhanye.github.io/devtools/`.

## Milestones and release cadence

Milestones are public shipping commitments rather than backlog folders. Each milestone defines what must finish before cutting a release, while unmilestoned issues form the backlog.

### Naming and cadence

Name each milestone after its user-facing theme or deliverable (such as `Core & Lighthouse` or `Image Compression`) rather than a SemVer number. Only include a version when the version itself is an explicit stability commitment (such as `v1.0.0`). Avoid vague bucket names (`MVP`, `Phase 2`, `Polish`, `Backlog`, `Future`).

Follow a sequential **Now, Next, Horizon** cadence:

| Slot        | Limit           | Purpose                                                                      |
| :---------- | :-------------- | :--------------------------------------------------------------------------- |
| **Now**     | 1 active        | The single upcoming release driven to completion.                            |
| **Next**    | 1 planned       | The next minor release, used to hold deferred scope from `Now`.              |
| **Horizon** | 0 or 1 optional | A long-term target such as `v1.0.0` for breaking changes or stability gates. |

Avoid running parallel feature milestones unless maintaining a stable release line (such as `v1.0.x`) alongside the next minor or major release.

### Scope and progress rules

- **Target one major capability per milestone.** Keep releases small and frequent rather than bundling unrelated tools.
- **State boundaries in the description.** Include explicit in-scope and out-of-scope lines.
- **Treat due dates as scope-cut dates.** Omit due dates when shipping strictly by scope; if set, move unfinished items to `Next` on that date.
- **Keep internal work out of release milestones.** Leave CI, developer tooling, documentation cleanups, and retrospective tasks unmilestoned unless they directly block shipping that release.
- **Assign milestones at Spec granularity only.** Assign milestones only to parent Specs per [Issue tracking](issues.md#specs-vs-tickets).

### How milestones pair with Release Please

Release Please does not read GitHub Milestones; it computes SemVer bumps from merged commits on `main`:

| Mechanism            | Direction                  | Trigger                                     | Answers                                                                 |
| :------------------- | :------------------------- | :------------------------------------------ | :---------------------------------------------------------------------- |
| **GitHub Milestone** | Forward-looking planning   | Maintainer assigns Specs                    | What must finish before we cut the next release?                        |
| **Release Please**   | Backward-looking packaging | Merged `feat:` and `fix:` commits on `main` | Given what landed on `main`, what is the next SemVer tag and changelog? |

1. **Patch releases (`vX.Y.Z+1`) from `main`.** A `fix:` commit creates a patch Release PR only before the first `feat:` for the next minor merges to `main`.
2. **Pre-1.0 breaking changes (`feat!:`).** With `"bump-minor-pre-major": true` enabled in [`release-please-config.json`](../../release-please-config.json), a breaking-change commit during `0.x` bumps minor rather than jumping the open Release PR to `1.0.0`.
3. **Manual version overrides.** Graduating to `v1.0.0` without a breaking change is the one exception to the empty squash-body rule in [Single pull requests](pull-request.md#single-pull-requests): squash-merge a PR that touches at least one non-excluded path with `--body "Release-As: 1.0.0"`.
