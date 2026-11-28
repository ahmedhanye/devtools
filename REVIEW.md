# Review and verification guide

Run `bun run verify` after completing work and before opening a pull request.

## Targeted Turborepo inspection and runs

- **Inspect affected workspaces:** `bunx turbo ls --affected --output=json`
- **Run targeted tasks with structured JSON logs:** `bunx turbo run typecheck test --affected --json`
- **Check workspace package boundaries:** `bun run boundaries`

## Review checklist

- **Run extra CI-parity checks before pushing or publishing a branch or stack layer:**
  - `.github/**` or `**/*.sh`: `bun run lint:workflows`
  - `**/package.json`, `bun.lock`, or `bunfig.toml`: `bun install --frozen-lockfile` before `bun run verify`, then `bun run audit`
  - `apps/frontend/next.config.ts`, `site/next.config.mjs`, or any dependency/linker change above: `CI=true bunx turbo run typecheck build --filter=@devtools/frontend --filter=@devtools/site --force`
- **Handle `fallow:check` baselines deliberately:**
  - **Refactor (default):** Simplify or extract logic when new or edited code triggers complexity or duplication findings, or when renaming a baselined function breaks its identity match.
  - **Prune:** After fixing existing debt tracked in `fallow-baselines/`, shrink the baseline with `bunx fallow baselines prune --health-baseline fallow-baselines/health-baseline.json --dupes-baseline fallow-baselines/dupes-baseline.json`.
  - **Expand (exceptions only):** Only when a finding is verified boilerplate or a false positive (such as declarative schemas, distinct error subclasses, or third-party primitives). Inspect with `bun run fallow:health` or `bun run fallow:dupes`, update the baseline with `--save-baseline`, and check `git diff fallow-baselines/` to verify only the intended entry changed.
- **Keep docs in sync.** After code, config, or workflow changes, check affected documentation (`*.md`, `docs/**`) and update anything that drifted.
