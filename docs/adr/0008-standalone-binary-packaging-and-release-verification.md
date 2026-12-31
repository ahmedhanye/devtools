---
status: accepted
date: 2026-12-07
---

# Standalone binary packaging and release verification

DevTools compiles standalone executables through a single centralized `Bun.build()` script (`compile`, `minify`, `bytecode`, ESM format) with all working-directory runtime autoloading disabled, embeds the Next.js static export via Bun's native `--asset` (`/$bunfs/root/`) virtual filesystem, applies a build-time `BunPlugin` for Lighthouse's runtime dynamic reads, ships versionless `.tar.gz` archives alongside `SHA256SUMS.txt` and build provenance attestations, and splits binary verification into a fast single-runner Tier 1 smoke check on code PRs and a native 4-runner Tier 2 gate on Release Please PRs and draft releases.

## Considered options

- **Duplicated `bun build --compile` CLI invocations across `package.json`, `apps/cli/package.json`, and `release.yml`:** Rejected because drift across entrypoints caused missing asset embeds, inconsistent flags, and unverified Lighthouse runtime crashes.
- **`Bun.embeddedFiles` heap materialization for frontend assets:** Rejected in favor of native `/$bunfs/root/` asset serving via `effect/FileSystem`, `effect/Path`, and `Bun.file()`, avoiding unnecessary heap copies while preserving `--static-dir` and `DEVTOOLS_STATIC_DIR` overrides.
- **Linux-to-macOS cross-compilation or raw uncompressed binaries:** Rejected because cross-compiled Mach-O binaries lack native `codesign` verification and raw binaries (~126 MB) cost nearly 3× the download size of `.tar.gz` archives (~48 MB).
- **Running the full 4-OS Chromium matrix on every code PR:** Rejected because `action_required` approval gates on external/bot PRs and slow macOS/ARM builds add unnecessary latency; Tier 1 runs one fast Linux outside-repo smoke check on code PRs while Tier 2 verifies all 4 native targets on Release Please PR approval and before un-drafting releases.

## Consequences

- `devtools` binaries run isolated from user project `.env`, `bunfig.toml`, `tsconfig.json`, and `package.json` files.
- `devtools update` and `scripts/install/install.sh` (copied into `site/public/install.sh` during the `site` build) resolve GitHub's `/releases/latest` redirect dynamically and verify `SHA256SUMS.txt` before atomically swapping the binary.
- `release-please-config.json` uses `"draft": true` and `"force-tag-creation": true` so `release.yml` publishes a release only after all 4 native targets pass outside-the-repo verification.
