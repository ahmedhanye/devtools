# Review and verification guide

Verification commands, Git hooks, failure rules, and debt-baseline triage for DevTools. For CI security scanners, dependency audits, and SARIF uploads, see [SECURITY.md](SECURITY.md#automated-security-checks).

## Verification commands

- **Iteration (narrow scope).** Run targeted tests or typechecks for the edited package or file (`bun --cwd <ws> test <file>` or `bunx turbo run typecheck test --filter=<pkg>`).
- **Storybook flake check (when changing stories or `.storybook/`).** Run `CI=true bun --filter @devtools/frontend test:e2e --repeats=2` (or `CI=true bun --filter @devtools/frontend test:e2e <story-file> --repeats=2` for one story file).
- **Full gate (always before pushing or finishing).** Run `bun run fix && bun run check`.
  - `bun run fix` runs safe `oxlint --fix` rules and always executes `bun fmt --write .` even when unfixable lint errors remain.
  - `bun run check` runs the Turbo batch (cached static, lint, workflow, boundary, `fallow:check`, and build tasks, plus uncached `lint:docs` and `verify:security-diff`), non-frontend workspace and script coverage (`concurrency=3`), frontend coverage and dark-mode accessibility (`concurrency=1`), then `bun run coverage:merge` and `bun run verify:diff-coverage` when both coverage batches pass.
- **Separate checks (not in `bun run check`).** Run `bun run verify:site` for Product Docs validation, `bun run verify:bin` for standalone binary verification, and `bun run audit` for the production dependency audit.

## Git hooks and base refs

[`lefthook.yml`](lefthook.yml) enforces four hooks:

- `pre-commit`: `bun run verify:secrets:staged`.
- `commit-msg`: `commitlint` ([`commitlint.config.mjs`](commitlint.config.mjs)).
- `pre-push`: piped `bun run verify:secrets`, `bun run verify:db-migrations --git-status-only`, and `bun run check`.
- `post-merge`: `bun install --frozen-lockfile --prefer-offline --ignore-scripts`.

`verify:secrets` resolves `BASE_REF`, then the upstream tracking branch (`@{u}`), then `origin/main` so it scans unpushed commits only. `verify:security-diff` and `verify:diff-coverage` trim `BASE_REF` and fall back to `origin/main` via [`scripts/shared/resolve-base-ref.ts`](scripts/shared/resolve-base-ref.ts). Prefix manual stacked pushes with `BASE_REF=<parent-branch>`.

## Failure rules

- **No flake retries.** Never re-run failing tests hoping for a passing seed. Reproduce with `--seed=<value>` and fix the leak.
- **Missing binaries.** Run `mise install` (or `mise doctor`) when pinned tools (`gitleaks`, `actionlint`, `zizmor`, `shellcheck`) are missing from `PATH`.
- **Secret findings.** Remove staged secrets before committing (annotate intentional fake fixtures with `gitleaks:allow` per [`docs/coding-standards/code-comments.md`](docs/coding-standards/code-comments.md)). For secrets already in commit history, stop and ask before rewriting history; appending a fix commit does not clear `base..HEAD`.

`verify:db-migrations`, `verify:diff-coverage`, and `lint:workflows` print recovery commands directly on failure.

## Handling `fallow:check` failures

- **Refactor (default).** Simplify or extract code when new or edited code triggers complexity or duplication findings, or when a rename breaks a baseline identity match.
- **Prune.** Run `bunx fallow baselines prune --health-baseline fallow-baselines/health-baseline.json --dupes-baseline fallow-baselines/dupes-baseline.json` when resolved debt leaves stale baseline entries.
- **Expand (exception).** Update baselines only for verified boilerplate or false positives (schemas, error subclasses, Drizzle columns, third-party primitives). Inspect with `bunx fallow health --baseline fallow-baselines/health-baseline.json` or `bunx fallow dupes --mode semantic --baseline fallow-baselines/dupes-baseline.json`, save with `--save-baseline` (or `duplicates.ignoredClones` in [`.fallowrc.json`](.fallowrc.json)), and review `git diff fallow-baselines/`.

Pull request CI adds `--fail-on-baseline-growth --baseline-base "$BASE_REF"`.

## Documentation sync

- **Engineering Docs.** Update any affected root `*.md` or `docs/**` guides when code, config, or workflows change.
- **Product Docs.** Update `site/content/docs/**` when end-to-end user features change; see [`site/README.md`](site/README.md).
