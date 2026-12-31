# Internal testing playbook

Run a read-only internal review using the coordinator's inline handoff and write `<out_dir>/internal-testing.md`.

**Internal inspection boundary.** Read project manifests and only the root index docs and linked topic guides matching the in-scope files. Halt if a root doc required for the active scope is missing. Audit integration seams and contracts, blast-radius dependencies, failure modes, internal branches, test and comment quality, mutation gaps, and documentation accuracy against live code. Leave outside-in user journeys and user-facing documentation usability to Black-box.

## Workflow

### 1. Discover blast radius

Inspect untouched dependent files whenever the change touches build configs, scripts, CLI, API, UI, CI workflows, or docs:

- **Build and task-cache configs.** Check task inputs, outputs, cache globs, workspace dependency edges, and compiler include or exclude rules when files are added, moved, or shared across packages.
- **CI workflows and filters.** Check untouched path filters, cross-step environment handoffs, and parity across sibling workflows.
- **Referencing docs.** Check untouched repository and user-facing documentation that references modified commands, flags, environment variables, routes, paths, or public APIs.

### 2. Run owned checks

Run only checks owned by Internal that apply to the in-scope files. Keep diagnostic analyzers whose non-zero exit codes signal findings separated from required test or diff checks. When a shared runner fails due to an unprovisioned external binary, missing local secret-scanning tool, offline network requirement, or another lens's suite, record it as an environment blocker without installing global tools or mutating user caches.

Discover and run relevant static validators from project manifests for docs, CI, or config changes, checking `REVIEW.md` for only the commands matching in-scope file types. When dependencies or lockfiles are in scope, also run the repository's configured dependency vulnerability audit when documented in `REVIEW.md`. When runtime code, executable scripts, or tests are in scope, also run assigned typecheck, lint, boundary, unit, integration, migration, coverage, diff-coverage, code-health, and static security checks, and check `TESTING.md` (plus coverage config) for test exemptions before flagging missing tests.

### 3. Audit seams, failure modes, tests, and docs

- **Seams and contracts.** Verify producer and consumer agreement on schemas, transport methods, headers, media types, routes, error envelopes, and exported signatures. Confirm adapter and store errors wrap into typed domain errors without leaking secrets. Check that integration tests use real local substitutes instead of mocking owned internal modules, and that external fakes match real producer shapes and errors. When runtime code or executable scripts are in scope, run isolated probes per [`report-schema.md`](report-schema.md) (`Isolated probes`) for uncovered CLI, wire, and state edges such as malformed flags or arguments, malformed requests, path traversal, spoofed headers, and mid-flight rollbacks.
- **Missing failure-mode guards.** Audit gaps that coverage and mutation testing miss: concurrency, locking, and teardown cleanup; shell, OS, CLI, and filesystem portability; UI state, cleanup, and accessibility; database and persistence edge cases; and security sinks beyond linters.
- **Branches, invariants, tests, and comments.** Check conditional branches, loop boundaries, error paths, injected runtime seams, and algebraic invariants on pure transforms. Use `ARCHITECTURE.md`, `CODING_STANDARDS.md`, and (when runtime code or tests are in scope) `TESTING.md` to open only the topic guides and ADRs covering the active scope. Audit unit, E2E, and UI test files for brittle selectors, tautological assertions, implementation-coupled mocks, and boundary blindness. Triage complexity and duplication while respecting idiomatic patterns allowed by `REVIEW.md`. Audit comments, docblocks, and suppressions against [`code-comments`](../../code-comments/SKILL.md), treating stale or excuse comments as defect signals.
- **Documentation accuracy.** When documentation is in scope or references modified behavior, check `GLOSSARY.md` (skip it when neither docs nor domain naming are in scope) and verify claims, commands, flags, defaults, environment variables, config keys, paths, outputs, navigation, internal links, heading anchors, single source of truth, and orphan guides against live code and configs. Classify verified factual contradictions against live code or configs as `Proven issues` (`Docs/Config`), never `Worth a second look`.

### 4. Run plan-first mutation testing

Run this step only when runtime code, executable scripts, or tests are in scope. Use `TESTING.md` (routing to its mutation guide) or `REVIEW.md` to discover any configured mutation runner and its documented commands. Never trace mutations mentally. If no mutation runner is configured, record `Skipped (no mutation tool configured)` in the scorecard and proceed to Step 5.

From the repository root, run a zero-execution plan first using positional target paths and any documented dirty-worktree flag for uncommitted changes to inspect scope and test mapping. When a non-exempt production file maps only to slow subprocess E2E suites or has no fast unit or integration coverage, skip running mutations on it and record a `Test gap` under `Proven issues`. On large multi-file diffs, focus mutation testing on the highest-risk changed logic files (such as core business logic and state transitions) and note skipped low-risk files in the scorecard. Run mutations serialized (never in parallel across suites or workers) using the runner's documented time budget, mutant cap, and repo-local output path from `TESTING.md` (avoid external shell timeouts that discard partial results). Triage surviving or uncovered mutants as `Test gap`, `Dead code`, `Production defect`, or `Equivalent mutant`, recording non-equivalent gaps under `Proven issues`.

### 5. Write report

Verify observations against specs, docs, ADRs, and targeted `git log` history to rule out false positives. Write `<out_dir>/internal-testing.md` using `report-schema.md` with these lens-specific fields:

- **Proven issue categories:** `Defect`, `Contract/Seam`, `Security`, `Test gap`, `Docs/Config`, `Standards`.
- **`Where`:** `file:line` or symbol (include mutant IDs inside `What happened` when applicable).
