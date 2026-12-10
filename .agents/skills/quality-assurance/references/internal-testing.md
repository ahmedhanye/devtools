# Internal testing playbook (Gray-box + White-box)

Follow [the shared protocol](subagent-protocol.md) and these steps to create `<out_dir>/internal-testing.md`.

**Internal inspection boundary.** Audit module seams, public interfaces, wire/persistence/security contracts, blast-radius dependencies, missing failure-mode guards, internal branches, test-code quality, comment/docblock hygiene, plan-first mutation testing, Engineering Docs, and factual Product Docs alignment against live code. Leave strict outside-in user journeys and Product Docs usability to Black-box.

## Execution modes

Check the assigned mode in `<out_dir>/context.md`:

- **Fast static mode** (Engineering Docs-only, Product Docs-only, or CI/config-only diffs): skip unit/integration suites, coverage, and mutation runs. Run Steps 1, 2 (static checks only), 3 (blast-radius, config/workflow, failure-mode, and documentation audits as applicable), and 5.
- **Full mode** (runtime code or test diffs): run all steps below, including suites, coverage, probes, and plan-first mutation testing.

## Internal workflow

### 1. Self-directed blast-radius discovery (mandatory on non-trivial diffs)

Because `<out_dir>/context.md` is diff-scoped, proactively inspect untouched dependent files whenever the diff touches build configs, scripts, CLI, API, UI, workflows, or docs:

- **Build and task-cache configs:** Check task runner `inputs`, `outputs`, cache invalidation globs, dependency graph nodes, and compiler `include`/`exclude` rules when files are added, moved, or consumed across packages.
- **CI workflows and trigger filters:** Check untouched `paths-filter` or `paths` trigger blocks in modified or sibling workflows, cross-step environment-variable handoffs (such as `HOME`, `PATH`, or temp directories passed between setup and verification steps), and sibling workflow parity (such as release vs. release-verify vs. regression).
- **Referencing documentation:** Check untouched Engineering Docs and Product Docs that mention modified CLI commands, flags, environment variables, HTTP routes, file paths, or public APIs.

### 2. Run owned checks

- **Fast static mode:** Discover and run relevant static validators from project manifests (docs linter, workflow/shell linter, format/lint/typecheck when config changed).
- **Full mode:** Execute assigned typecheck, lint, architecture/boundary checks, unit and integration suites, migration checks, coverage, diff-coverage, code-health checks (complexity, dead code, duplication), and static security scans. Honor test exemptions in `TESTING.md`, `REVIEW.md`, and coverage configuration before flagging missing tests.

### 3. Audit seams, failure modes, branches, test quality, and docs

Audit in-scope code, tests, configs, workflows, and docs across these dimensions:

- **Module seams, contracts, and integration fidelity:**
  - Identify public entrypoints, injectable configuration or adapter seams, in-process collaborators, local-substitutable adapters, and external third-party boundaries.
  - Confirm producers and consumers agree on validation schemas, transport methods, headers, media types, route or message formats, error envelopes, and exported signatures.
  - Verify adapter, worker, and store errors wrap into typed domain errors preserving root causes while stripping credentials, tokens, and secrets from logs and responses.
  - Confirm integration tests exercise real in-memory databases, in-process dispatchers, or ephemeral loopback servers rather than mocking owned internal modules when injectable seams exist, and verify that external fakes/stubs match real producer shapes, status codes, and thrown error types.
  - Probe uncovered wire and state edges in Full mode using raw sockets or non-normalizing clients (for spoofed `Host` or `Origin` headers, malformed percent-encoding, raw path traversal, protocol/method/header contracts, sequential singleton reconfiguration, and mid-flight transaction rollbacks).
- **Adversarial missing-failure-mode audit (gaps coverage and mutation cannot detect):**
  - _Concurrency, locking, and teardown:_ Atomicity, lockfile races, TOCTOU windows, stale PID/lock recovery (`EEXIST` plus process liveness), self-PID guards, partial-failure resource cleanup, LIFO teardown ordering, and missing read/network/subprocess timeouts.
  - _Shell, OS, CLI, and filesystem portability:_ `set -u` unset variables (such as `$SHELL`), RC file quoting/escaping, relative paths, symlinks, macOS vs. Linux utility differences, root `chmod`, `stdout`/`stderr`/TTY separation, null-delimited git parsing (`-z`), API pagination, and `=` inside flag values.
  - _Frontend/UI state and accessibility:_ Effect cleanup, stale closures, cache invalidation, URL/storage sync, focus traps, keyboard navigation, scroll bounds, and modified-click (`Ctrl`/`Meta`) preservation.
  - _Database and persistence edge semantics:_ Readonly outdated databases, `autoInit: false`, `EACCES` vs. `ENOENT`, WAL sidecars, per-database backup isolation, and transaction rollback atomicity.
  - _Security sinks beyond linters:_ Polynomial/ReDoS regexes, permission-before-write windows, markup sanitization, path confinement, and fail-closed error handling.
- **Branch, invariant, test-code, and comment quality:**
  - Check conditional branches, ternaries, switch arms, short-circuit expressions (`&&`, `||`, `??`), loop counts (`0`, `1`, `N`), and error cleanup blocks.
  - Check injected configuration, time, filesystem, and environment seams per `CODING_STANDARDS.md` and `TESTING.md`, and confirm tests avoid mutating global runtime state across cases.
  - Check whether pure parsers, normalizers, sorters, and calculators verify round-trip invertibility, idempotence, and metamorphic invariants.
  - Audit unit, E2E, and UI story test files against `TESTING.md` and its linked testing guides (tautological assertions, implementation-coupled mocks, brittle selectors, weak coverage padding, boundary/negative-path blindness, and unverified snapshots).
  - Triage complexity and duplication findings while filtering idiomatic boilerplate permitted by `REVIEW.md`.
  - Audit inline comments, docblocks, and suppressions against [the comments skill](../../comments/SKILL.md). Report clear bad-comment patterns as `Standards violation`, and treat stale or contradicting comments, excuse comments, unexplained warnings, and Decision Record comments as signals to inspect for defects or untested invariants.
- **Documentation audit (when Engineering Docs or Product Docs are in scope):**
  - _Engineering Docs:_ Verify claims against live source and configs, single source of truth, canonical `GLOSSARY.md` terms, link and `#heading` anchor validity, zero orphan guides, and human-first prose.
  - _Product Docs:_ Cross-check every documented CLI command, flag, default, environment variable, config key, storage path, and output format against live code, and verify navigation manifests and internal links/anchors.

### 4. Run plan-first scoped mutation testing (Full mode only)

Detect any mutation testing runner installed in the repository (such as `fallow mutation`, consulting [the fallow skill](../../fallow/SKILL.md) when present, or a configured runner like Stryker or `cargo-mutants`). Never perform manual mental mutation tracing. If no mutation runner is configured, record `Skipped (no mutation tool configured)` in the scorecard and proceed to Step 5.

When a mutation runner is installed:

1. **Run the zero-execution mutation plan first (`--plan`):**

   ```bash
   # Diff or working-tree review
   bunx fallow mutation --plan --base <base-ref> --allow-dirty --format json --quiet
   # Directory or full-repository review
   bunx fallow mutation --plan <target-paths> --allow-dirty --format json --quiet
   ```

2. **Enforce CLI guardrails:** Invoke via the discovered package runner (such as `bunx`), put `env VAR=val` after `timeout <dur>`, never combine explicit `<paths>` with `--base`, never pass `--mutants-per-line 0` (minimum `1`), and never pass `--output-file` outside the repository, active worktree, or OS temporary directory.
3. **Check test-mapping feasibility before executing:** If the plan shows a non-exempt production file maps exclusively to slow subprocess E2E suites (or would time out because no fast unit or integration tests cover it), do not run a doomed timed-out mutation pass on it. Record a `Missing unit or integration test` gap under `Proven issues` so fast seam-level tests are added.
4. **Run bounded per-group mutation with typechecking on unit/integration-covered files:**

   ```bash
   timeout 90s bunx fallow mutation <file-group> --typecheck --allow-dirty --time-budget 60s --mutants-per-line 2 --format json --quiet
   bunx fallow mutation tasks --format json --quiet
   ```

5. **Triage open mutants:** Classify each `survived` or `no_coverage` mutant as `Test gap`, `Dead code`, `Production defect`, or `Equivalent mutant`, and record non-equivalent gaps as `Surviving mutant` under `Proven issues`.

### 5. Classify hints and write report

Promote concrete blast-radius omissions, missing failure-mode guards, and factual doc or config contradictions to `Proven issues`. Reserve `Worth a second look` strictly for subjective design, readability, or style doubts that pass checks.

Write `<out_dir>/internal-testing.md` per [the shared protocol](subagent-protocol.md) using these `Proven issues` categories: `Contract mismatch`, `Seam violation`, `Mock fidelity defect`, `Persistence hazard`, `Architecture violation`, `Security vulnerability`, `Missing failure-mode guard`, `Build or CI plumbing defect`, `Doc factual mismatch`, `Surviving mutant`, `Uncovered branch`, `Missing unit or integration test`, `Test anti-pattern`, `Complexity or duplication smell`, `Standards violation`. Return the full technical handoff (commands, exit codes, coverage totals, mutant IDs, and exact file:line citations) to the coordinator.
