# Review and verification guide

Fast edit-loop checks, pre-push verification commands, hook behavior, and failure triage for active development. For CI security scanners, dependency audits, and SARIF uploads, see [SECURITY.md](SECURITY.md#automated-security-checks).

## Active edit-loop checks

Run the narrowest command matching the files you are editing before running the full gate:

| Changed area                                             | Fast check                                                                                                                                         |
| :------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- |
| JS, TS, JSON, or Markdown files                          | `bunx oxlint <files>` + `bun fmt --check <files>`, or repo-wide `bun run lint`, `bun run lint:effect` (6 runtime dirs), and `bun run format:check` |
| Engineering Docs or agent instructions (`*.md`, `docs/`) | `bun run lint:docs && bun fmt --check <files>`                                                                                                     |
| Product Docs (`site/content/docs/**`)                    | `bun run lint:docs && bun run build:site && bunx turbo run test --filter=@devtools/site`                                                           |
| Workspace package code or tests                          | `bun --cwd <ws> test` or `bunx turbo run typecheck test --filter=<pkg>`                                                                            |
| Repository scripts (`scripts/**/*.ts`)                   | `bun run typecheck:scripts && bun run test:scripts` (or `bun run test:integration:scripts`)                                                        |
| Python workflow scripts (`scripts/workflow/**/*.py`)     | `bun run test:workflow` (or `just test-workflow`)                                                                                                  |
| GitHub workflows or shell scripts (`.github/`, `*.sh`)   | `bun run lint:workflows && bun run verify:actions-lock`                                                                                            |
| Dependencies or lockfiles (`package.json`, `bun.lock`)   | `bun install --frozen-lockfile && bun run audit`                                                                                                   |

## Before pushing

1. **Auto-fix formatting and safe lints.** Run `bun run fix`. It runs safe `oxlint --fix` rules and always executes `bun fmt --write .` even when unfixable lint errors remain.
2. **Run the full read-only gate.** Run `bun run check`. It runs the cached Turbo batch (including `lint:workflows`, `verify:actions-lock`, `fallow:check`, `verify:security-diff`, builds, and script coverage), non-frontend workspace coverage (`concurrency=3`), frontend coverage and dark-mode a11y (`concurrency=1`), then `bun run coverage:merge` and `bun run verify:diff-coverage` when both coverage batches succeed.
3. **Push once clean.** [`lefthook.yml`](lefthook.yml) enforces:
   - `pre-commit`: `bun run verify:secrets:staged` only.
   - `commit-msg`: `commitlint` ([`commitlint.config.mjs`](commitlint.config.mjs)).
   - `pre-push`: piped `bun run verify:secrets`, `bun run verify:db-migrations --git-status-only`, and `bun run check` (which runs cached `verify:db-migrations`). `just pr create` passes `BASE_REF` into `git push`, or for `--mode stack` runs the native `pre-push` hook once with trunk `BASE_REF` before `gh stack init` and suppresses duplicate hooks during `gh stack submit`. Prefix manual stacked pushes with `BASE_REF=<parent-branch>`.
   - `post-merge`: `bun install --frozen-lockfile --prefer-offline --ignore-scripts`.

## Failure triage

- **No flake retries.** Never re-run failing tests hoping for a passing seed. Reproduce with `--seed=<value>` and fix the leak or report blocked.
- **Retry caps.** Escalate after `2` failed full local `bun run check` or pre-push recovery retries. For CI-fix loops, cap at `3` total fix-and-push cycles per PR or layer and stop after at most `2` failed attempts on the exact same failing check (report with logs).
- **Missing binaries.** Run `mise doctor` or `mise install` when `gitleaks`, `actionlint`, `zizmor`, `shellcheck`, or another pinned tool is missing from `PATH`.

| Failing check          | Cause / condition                                                                                 | Recovery                                                                                                                                                                                                                                                                                                                                |
| :--------------------- | :------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verify:diff-coverage` | Modified executable JS/TS lines lack 100% LCOV coverage against `BASE_REF`                        | Add targeted tests for uncovered lines, or check exemptions in [`verify-diff-coverage.ts`](scripts/verify-diff-coverage/verify-diff-coverage.ts). Run `bun run check` (or coverage tasks + `bun run coverage:merge`) if LCOV files are missing.                                                                                         |
| `verify:db-migrations` | Schema drift, invalid snapshot, or uncommitted Drizzle artifacts (`--check-git-status`)           | Run `bun --cwd packages/db db:generate`, inspect generated SQL and journal files, stage or commit all Drizzle outputs, and re-run `bun run verify:db-migrations --check-git-status`.                                                                                                                                                    |
| `lint:workflows`       | `actionlint`, `zizmor --offline --persona=pedantic`, or `shellcheck` failure                      | Fix the reported YAML/shell defect, or install missing tools via `mise install`. For action pin mismatches, run `gh actions-lock` and verify offline (`bun run verify:actions-lock`) and online (`gh actions-lock --verify`).                                                                                                           |
| `verify:secrets`       | Secret detected in staged changes (`verify:secrets:staged`) or unpushed `base..HEAD` (`pre-push`) | For staged files, remove the secret before committing (annotate fake test fixtures with `gitleaks:allow` per [`docs/coding-standards/code-comments.md`](docs/coding-standards/code-comments.md)). For secrets already in commit history, **stop and ask** before rewriting history; appending a fix commit does not clear `base..HEAD`. |
| `verify:security-diff` | Newly reachable security candidate reported by Fallow against `BASE_REF`                          | Remove the unsafe pattern, validate untrusted input at the boundary, or document why the finding is a false positive before updating config.                                                                                                                                                                                            |
| `fallow:check`         | Complexity, duplication, dead-code, boundary, or stale-baseline failure                           | See [Handling `fallow:check` failures](#handling-fallowcheck-failures) below.                                                                                                                                                                                                                                                           |

`verify:secrets` resolves its base ref in order: `BASE_REF` env var, upstream tracking branch (`@{u}`), then `origin/main` (intentionally scanning unpushed commits only). `verify:security-diff` and `verify:diff-coverage` trim `BASE_REF` and fall back directly to `origin/main` via [`scripts/shared/resolve-base-ref.ts`](scripts/shared/resolve-base-ref.ts) so diff gates evaluate the branch against trunk.

## Handling `fallow:check` failures

| Action                 | When                                                                                                         | Command / step                                                                                                                                                                                                                                                                                        |
| :--------------------- | :----------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Refactor (default)** | New or edited code triggers complexity/duplication findings, or renaming broke a baseline identity match.    | Simplify or extract logic.                                                                                                                                                                                                                                                                            |
| **Prune**              | Existing debt tracked in `fallow-baselines/` is resolved.                                                    | `bunx fallow baselines prune --health-baseline fallow-baselines/health-baseline.json --dupes-baseline fallow-baselines/dupes-baseline.json`                                                                                                                                                           |
| **Expand (exception)** | Verified boilerplate or false positive (schemas, error subclasses, Drizzle columns, third-party primitives). | Inspect via `bunx fallow health --baseline fallow-baselines/health-baseline.json` or `bunx fallow dupes --mode semantic --baseline fallow-baselines/dupes-baseline.json`, update with `--save-baseline` (or `duplicates.ignoredClones` in `.fallowrc.json`), and review `git diff fallow-baselines/`. |

`bun run fallow:check` runs `--type-aware --baseline-mode identity --fail-on-stale-baseline --fail-on-issues` across all nine `tsconfig.json` projects (`typeAware.projects`), enforcing [`fallow-rule-pack.json`](fallow-rule-pack.json), `effect.schemaExportsAsTypes`, and `health.maxFileLines`. Pull request CI adds `--fail-on-baseline-growth --baseline-base "$BASE_REF"`.

## Documentation sync

- **Engineering Docs:** Update any affected `*.md` or `docs/**` guides when code, config, or workflows drift.
- **Product Docs:** Update `site/content/docs/**` when end-to-end user features change; see [site/README.md](site/README.md).
