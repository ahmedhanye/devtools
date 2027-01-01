# Releases and distribution

Automated semantic versioning via Google Release Please, standalone binary builds, and GitHub Pages deployment.

```mermaid
flowchart LR
  Squash["Squash merge on main<br/>(feat / fix / perf / revert)"] --> RP["Release Please PR<br/>(chore(main): release X.Y.Z)"]
  RP -- Merge --> Tag["Git Tag (vX.Y.Z)"]
  Tag --> Build["Compile 4 native binaries<br/>(linux/darwin x x64/arm64)"]
  Build --> Checksum["Generate SHA256SUMS.txt<br/>(checksum manifest)"]
  Checksum --> Publish["Attach to GitHub Release"]
```

## Release Please version triggers

Configured in [`release-please-config.json`](../../release-please-config.json):

| Type             | Release bump    | Use for                                                                         |
| :--------------- | :-------------- | :------------------------------------------------------------------------------ |
| `feat`           | Minor (`0.X.0`) | New user-facing runtime capability (not internal scaffolding).                  |
| `fix`            | Patch (`0.0.X`) | User-facing runtime bug fix or security patch (`fix(deps)`).                    |
| `perf`, `revert` | Patch (`0.0.X`) | Runtime performance improvement or revert of a previous runtime commit.         |
| `ci`             | No              | Workflows, composite actions, Dependabot, `.coderabbit.yaml` (not `chore(ci)`). |
| `chore`, `build` | No              | Maintenance, routine `chore(deps)` bumps, scripts, config, or build changes.    |
| `docs`, `style`  | No              | Docs, ADRs, glossaries, `.agents/`, formatting, or cosmetic edits.              |
| `refactor`       | No              | Internal restructuring with no bug fix or new feature.                          |
| `test`           | No              | Standalone test work only (missing coverage, flaky fixes, test helper cleanup). |

- **Version bumps.** `fix:`, `perf:`, and `revert:` bump patch (`v0.0.X`); `feat:` bumps minor (`v0.X.0`); `!:` bumps minor while `< 1.0.0` (via `"bump-minor-pre-major": true`) and major (`vX.0.0`) from `1.0.0` onward. With no prior release, Release Please uses `initial-version`.
- **Runtime vs internal judgment.** Release Please skips commits only when every touched path matches `exclude-paths` in [`release-please-config.json`](../../release-please-config.json) (which covers internal directories, root Markdown files, and dev-tooling configs). [`workflow.config.json`](../../workflow.config.json) mirrors this list across `pullRequest.nonRuntimePrefixes` and `pullRequest.nonRuntimeExact`, keeping `package.json` and `bun.lock` runtime-tracked. Reserve `feat:`, `fix:`, `perf:`, and `revert:` strictly for user-facing runtime changes, especially when touching `package.json` or `bun.lock`. Non-release types stay hidden unless paired with `!:`.
- **Breaking changes and headers.** Put `!:` in the squash-merged PR title or commit header (for example, `feat(cli)!: remove legacy --output flag`), not only in body footers. Header syntax, scopes, and length caps are enforced by [`commitlint.config.mjs`](../../commitlint.config.mjs) and [`pr-title-validator.mjs`](../../scripts/workflow/pr-title-validator/pr-title-validator.mjs) (leaving room for ` (#NNN)` on `main`, with `dependabot[bot]` exempt from length only).
- **Milestones vs Release Please.** GitHub Milestones are forward-looking planning commitments; Release Please ignores milestones and computes SemVer tags from merged `feat:`, `fix:`, `perf:`, and `revert:` commits on `main`. Patch commits open a patch Release PR only before the first `feat:` for the next minor merges. Graduating to `v1.0.0` without a breaking change is the sole exception to an empty squash-merge body: squash-merge a PR touching at least one non-excluded path with `--body "Release-As: 1.0.0"`.
- Generated `CHANGELOG.md` and GitHub Release bodies use default section headings (`Features`, `Bug Fixes`, `Performance`, `Reverts`) with no inline `(@author)` handles or extra boilerplate.
- `CHANGELOG.md` is ignored in [`.oxfmtrc.json`](../../.oxfmtrc.json) and excluded from `lint:docs` ([`verify-docs.ts`](../../scripts/verify-docs/verify-docs.ts)) so Release Please PRs pass formatting and docs checks.

## Release pull request workflow

Release Please maintains an open release PR (`chore(main): release X.Y.Z`); `"draft": true` creates the resulting GitHub Release in draft mode (with `"force-tag-creation": true` creating the Git tag before the draft release is published). When approved to run, [`.github/workflows/release-verify.yml`](../../.github/workflows/release-verify.yml) tests all 4 native targets outside the repository. Merging the Release PR triggers [`.github/workflows/release.yml`](../../.github/workflows/release.yml) to:

1. Create the Git release tag and draft GitHub Release.
2. Compile standalone binaries on `ubuntu-24.04`, `ubuntu-24.04-arm`, `macos-15`, and `macos-15-intel` (ad-hoc `codesign` on macOS), package `.tar.gz` archives (`devtools-linux-x64.tar.gz`, `devtools-linux-arm64.tar.gz`, `devtools-darwin-arm64.tar.gz`, `devtools-darwin-x64.tar.gz`), and verify each archive externally.
3. Compute `SHA256SUMS.txt` and SLSA build provenance attestations (`actions/attest-build-provenance`).
4. Upload archives and checksums and un-draft the release (`gh release edit --draft=false`) only after all targets pass.
5. Call [`.github/workflows/deploy-pages.yml`](../../.github/workflows/deploy-pages.yml) to publish `site/` and `/devtools/install.sh`.

## GitHub Pages deployment

[`.github/workflows/deploy-pages.yml`](../../.github/workflows/deploy-pages.yml) publishes Product Docs and the installer script to `https://ahmedhanye.github.io/devtools/`.

- **Automatic deploys:** Triggered via `workflow_call` after `publish-release-assets` un-drafts the GitHub Release.
- **Manual deploys:** Trigger `workflow_dispatch` on `deploy-pages.yml` (`main` by default, or optional `ref` such as `v0.1.0`).
- **Verification gates:** Runs `scripts/verify-site/verify-site.ts` against `site/out` (required files, `.nojekyll`, root `404.html`, `/devtools` prefix, internal links, static search JSON, and `install.sh` byte parity), then runs bounded HTTP smoke checks against the live site.
- **One-time settings:** Set **GitHub Actions** as the Pages source, allow `main` (and tags) in the `github-pages` environment branch policy, and set the repository homepage URL to `https://ahmedhanye.github.io/devtools/`.
