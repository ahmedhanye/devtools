# Releases and distribution

Automated semantic versioning via Google Release Please, standalone binary builds, and GitHub Pages deployment. For milestone naming, cadence, and pairing with Release Please, see [Milestones and release cadence](milestones.md).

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

- `fix:`, `perf:`, and `revert:` bump patch (`v0.0.X`); `feat:` bumps minor (`v0.X.0`); `!:` bumps minor while `< 1.0.0` (via `"bump-minor-pre-major": true`) and major (`vX.0.0`) from `1.0.0` onward. With no prior release, Release Please uses `initial-version`.
- Other types (`chore:`, `ci:`, `docs:`, `style:`, `refactor:`, `test:`, `build:`) stay hidden unless paired with `!:`. For runtime-vs-internal type rules and `exclude-paths`, see [Canonical scopes and release safety](commits.md#canonical-scopes-and-release-safety).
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
