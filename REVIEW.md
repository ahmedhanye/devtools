# Review and verification guide

Verification commands, Git hook behavior, and Fallow baseline rules for changes in this repository.

## What to run

Run the checks that match the files you changed:

| Changed files                                                                                                                                            | Command                                                                                                                                                                                                                                                                                                                                                           |
| :------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docs or agent instructions (`*.md`, `docs/**`, `site/README.md`, `.agents/**`)                                                                           | `bun run lint:docs && bun run format:check`                                                                                                                                                                                                                                                                                                                       |
| Product Docs (`site/content/docs/**`)                                                                                                                    | `bun run lint:docs && bun run format:check && bunx turbo run build test --filter=@devtools/site`                                                                                                                                                                                                                                                                  |
| Code, config, or workflows                                                                                                                               | `bun run verify`                                                                                                                                                                                                                                                                                                                                                  |
| GitHub workflows or shell scripts (`.github/**`, `**/*.sh`)                                                                                              | Also run `bun run lint:workflows` (runs in `pre-commit` and CI, not in `bun run verify`; local `verify:actions-lock` runs `--verify-local` offline while CI runs `--verify` remotely)                                                                                                                                                                             |
| Dependencies or lockfile (`package.json`, `bun.lock`, `bunfig.toml`, `mise.toml`, `apps/*/package.json`, `packages/*/package.json`, `site/package.json`) | Run `bun install --frozen-lockfile` before `bun run verify`, then optionally run `bun run audit` for a local production dependency check (PRs run `actions/dependency-review-action`; `bunfig.toml` enforces a 7-day `minimumReleaseAge`; GitHub Dependabot security alerts and updates cover post-merge advisories on `main`, with no scheduled `bun audit` job) |
| Before opening a pull request                                                                                                                            | `bun run verify:check && bun run lint:workflows` (run automatically by `just pr create`)                                                                                                                                                                                                                                                                          |

## Verification rules

- **Git hooks:** Lefthook (`lefthook.yml`) runs fast staged checks on `pre-commit`, syncs dependencies on `post-merge` and `post-rewrite` via `bun install --frozen-lockfile --prefer-offline --ignore-scripts`, and runs read-only `bun run verify:check` (with `verify:push-secrets`) on `pre-push`.
- **Pre-flight formatting:** `bun run verify` runs `bun run format` before executing `bun run verify:check` locally, while `pre-push` and CI run read-only checks directly so unformatted commits fail before push or merge.
- **Iterate with scoped checks before full verification:** During active edits, run fast scoped checks (such as `bun run --cwd <workspace> test`, `bun run --cwd <workspace> typecheck`, `bun run lint`, or `bunx turbo run typecheck test --filter=<pkg>`) until every targeted check passes. Run full `bun run verify` only after scoped checks are clean, fix every reported failure in one batch before re-running it, and stop to escalate with logs if full verification still fails after 2 retries on the same failure. Scoped checks never replace a final `bun run verify` exiting `0` for code, config, or workflow changes.
- **Fix every failure on the branch:** Inside `bun run verify`, `test:workflow` runs the Python workflow `unittest` suites (`scripts/workflow/*/test_*.py`), `fallow:check` compares against saved health and duplication baselines in `fallow-baselines/`, while `verify:security-diff` and `verify:diff-coverage` evaluate the full diff against `BASE_REF` (default `origin/main`). `verify:diff-coverage` enforces 100% LCOV line coverage on modified executable JavaScript and TypeScript lines only; Python workflow scripts are exempt from LCOV diff coverage and gated by `test:workflow`. Resolve every failure on the branch even if an earlier commit introduced it.
- **No flake retries:** Never re-run a failing test suite hoping for a passing random seed. Reproduce order-dependent failures with `--seed=<value>` and fix the shared state leak or report the failure as blocked.
- **Capped CI repair loops:** Stop after at most 2 automated CI-fix attempts on the same failing check and report the failure with logs.
- **Missing toolchain binaries:** Run `mise doctor` or `mise install` when a required CLI binary is missing.

## Handling `fallow:check` failures

- **Refactor (default):** Simplify or extract logic when new or edited code triggers complexity or duplication findings, or when renaming a baselined function breaks its identity match.
- **Prune:** After fixing existing debt tracked in `fallow-baselines/`, shrink the baseline with `bunx fallow baselines prune --health-baseline fallow-baselines/health-baseline.json --dupes-baseline fallow-baselines/dupes-baseline.json`.
- **Expand (exceptions only):** Only when a finding is verified boilerplate or a false positive (such as declarative schemas, distinct error subclasses, or third-party primitives). Inspect with `bun run fallow:health` or `bun run fallow:dupes`, update the baseline with `--save-baseline`, and check `git diff fallow-baselines/` to verify only the intended entry changed.

## Documentation sync

After code, config, or workflow changes:

- **Engineering Docs:** Check affected docs (`*.md`, `docs/**`) and update anything that drifted.
- **Product Docs:** Update `site/content/docs/**` whenever end-to-end user features are affected; see [site/README.md](site/README.md).
