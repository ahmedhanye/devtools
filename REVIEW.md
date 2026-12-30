# Review and verification guide

Path-scoped verification commands, hook behavior, and Fallow baseline rules for this repository.

## Verification matrix

| Changed files                                                                                                                                             | Command                                                                                          |
| :-------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------- |
| Docs or agent instructions (`*.md`, `docs/**`, `site/README.md`, `.agents/**`)                                                                            | `bun run lint:docs && bun run format:check`                                                      |
| Product Docs (`site/content/docs/**`)                                                                                                                     | `bun run lint:docs && bun run format:check && bunx turbo run build test --filter=@devtools/site` |
| Code, config, or workflows                                                                                                                                | `bun run verify`                                                                                 |
| GitHub workflows or shell scripts (`.github/**`, `**/*.sh`)                                                                                               | `bun run lint:workflows` (run in addition to `bun run verify`)                                   |
| Dependencies or lockfiles (`package.json`, `bun.lock`, `bunfig.toml`, `mise.toml`, `apps/*/package.json`, `packages/*/package.json`, `site/package.json`) | `bun install --frozen-lockfile && bun run verify`                                                |
| Before opening a pull request                                                                                                                             | `bun run verify:check && bun run lint:workflows` (auto-run by `just pr create`)                  |

- **Workflow action locks:** Local `verify:actions-lock` runs `--verify-local` offline; CI runs `--verify` remotely.
- **Dependency audits:** Run `bun run audit` locally for production advisories; PRs run `actions/dependency-review-action` with a copyleft license policy, weekly scheduled runs execute `bun run audit`, `bunfig.toml` enforces a 7-day `minimumReleaseAge`, and Dependabot covers `main`.
- **Workflow security:** `bun run lint:workflows` runs `actionlint`, `zizmor --offline --persona=pedantic`, and `shellcheck`. CI uploads SARIF results for CodeQL (`security-extended`), Gitleaks, and `verify:security-diff` (`fallow security --gate newly-reachable` covering `apps/`, `packages/`, `site/`, and `scripts/`).

## Verification rules

- **Scoped iteration, full gate.** Run fast scoped checks during edits (`bun run --cwd <ws> test`, `typecheck`, `bun run lint`, `bunx turbo run typecheck test --filter=<pkg>`), then run full `bun run verify` once clean. Fix all reported failures in one batch (including earlier-commit failures, `test:workflow`, `fallow:check`, `verify:security-diff`, and `verify:diff-coverage` against `BASE_REF`); escalate after 2 failed full retries.
- **Format vs. read-only.** `bun run verify` auto-formats before `bun run verify:check`. Hooks ([`lefthook.yml`](lefthook.yml)) run staged checks on `pre-commit`, sync deps on `post-merge`/`post-rewrite`, and run read-only `verify:check` + `verify:push-secrets` on `pre-push`.
- **No flake retries.** Never re-run tests hoping for a passing seed; reproduce with `--seed=<value>` and fix the leak or report blocked.
- **Capped CI repair.** Stop after at most 2 automated CI-fix attempts on the same failing check and report with logs.
- **Missing binaries.** Run `mise doctor` or `mise install` when a required CLI binary is missing.

## Handling `fallow:check` failures

| Action                 | When                                                                                                         | Command / step                                                                                                                                                                            |
| :--------------------- | :----------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Refactor (default)** | New or edited code triggers complexity/duplication findings, or renaming broke a baseline identity match.    | Simplify or extract logic.                                                                                                                                                                |
| **Prune**              | Existing debt tracked in `fallow-baselines/` is resolved.                                                    | `bunx fallow baselines prune --health-baseline fallow-baselines/health-baseline.json --dupes-baseline fallow-baselines/dupes-baseline.json`                                               |
| **Expand (exception)** | Verified boilerplate or false positive (schemas, error subclasses, Drizzle columns, third-party primitives). | Inspect via `bun run fallow:health` or `bun run fallow:dupes`, update with `--save-baseline` (or `duplicates.ignoredClones` in `.fallowrc.json`), and check `git diff fallow-baselines/`. |

`bun run fallow:check` runs `--type-aware --baseline-mode identity --fail-on-stale-baseline --fail-on-issues` across all nine `tsconfig.json` projects (`typeAware.projects`), enforcing [`fallow-rule-pack.json`](fallow-rule-pack.json), `effect.schemaExportsAsTypes`, and `health.maxFileLines`. Pull request CI adds `--fail-on-baseline-growth --baseline-base "$BASE_REF"`.

## Documentation sync

- **Engineering Docs:** Update any affected `*.md` or `docs/**` guides when code, config, or workflows drift.
- **Product Docs:** Update `site/content/docs/**` when end-to-end user features change; see [site/README.md](site/README.md).
