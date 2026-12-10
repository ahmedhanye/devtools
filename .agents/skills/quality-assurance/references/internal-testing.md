# Internal testing playbook

Run a read-only internal review using the coordinator's inline handoff and write `<out_dir>/internal-testing.md` without editing tracked repository files.

**Internal inspection boundary.** Read `TESTING.md`, `REVIEW.md`, `CODING_STANDARDS.md`, `ARCHITECTURE.md`, `GLOSSARY.md`, and project manifests, following relevant linked guides before acting. Halt if a required root doc is missing. Audit integration seams and contracts, blast-radius dependencies, failure modes, internal branches, test and comment quality, mutation gaps, Engineering Docs, and factual Product Docs accuracy against live code. Leave outside-in user journeys and Product Docs usability to Black-box.

## Workflow

### 1. Discover blast radius

Inspect untouched dependent files whenever the change touches build configs, scripts, CLI, API, UI, CI workflows, or docs:

- **Build and task-cache configs.** Check task inputs, outputs, cache globs, workspace dependency edges, and compiler include or exclude rules when files are added, moved, or shared across packages.
- **CI workflows and filters.** Check untouched path filters, cross-step environment handoffs, and parity across sibling workflows.
- **Referencing docs.** Check untouched Engineering Docs and Product Docs that reference modified commands, flags, environment variables, routes, paths, or public APIs.

### 2. Run owned checks

Run only checks owned by Internal that apply to the in-scope files. Keep diagnostic analyzers whose non-zero exit codes signal findings separated from required test or diff checks. When a shared runner fails due to an unprovisioned external binary or another lens's suite, record the blocker without installing global tools or mutating user caches.

Discover and run relevant static validators from project manifests for docs, CI, or config changes. When runtime code or tests are in scope, also run assigned typecheck, lint, boundary, unit, integration, migration, coverage, diff-coverage, code-health, and static security checks. Honor test exemptions in `TESTING.md`, `REVIEW.md`, and coverage config before flagging missing tests.

### 3. Audit seams, failure modes, tests, and docs

- **Seams and contracts.** Verify producer and consumer agreement on schemas, transport methods, headers, media types, routes, error envelopes, and exported signatures. Confirm adapter and store errors wrap into typed domain errors without leaking secrets. Check that integration tests use real local substitutes instead of mocking owned internal modules, and that external fakes match real producer shapes and errors. When runtime code is in scope, run isolated probes in OS temp directories with ephemeral loopback ports and full child-process teardown for uncovered wire and state edges such as malformed requests, path traversal, spoofed headers, and mid-flight rollbacks.
- **Missing failure-mode guards.** Audit gaps that coverage and mutation testing miss: concurrency, locking, and teardown cleanup; shell, OS, CLI, and filesystem portability; UI state, cleanup, and accessibility; database and persistence edge cases; and security sinks beyond linters.
- **Branches, invariants, tests, and comments.** Check conditional branches, loop boundaries, error paths, injected runtime seams, and algebraic invariants on pure transforms. Audit unit, E2E, and UI test files against `TESTING.md` for brittle selectors, tautological assertions, implementation-coupled mocks, and boundary blindness. Triage complexity and duplication while respecting idiomatic patterns allowed by `REVIEW.md`. Audit comments, docblocks, and suppressions against [the comments skill](../../comments/SKILL.md), treating stale or excuse comments as defect signals.
- **Documentation accuracy.** When Engineering Docs are in scope, verify claims against live code and configs, single source of truth, `GLOSSARY.md` terms, link and heading anchors, and orphan guides. When Product Docs are in scope, verify documented commands, flags, defaults, environment variables, config keys, paths, outputs, navigation, and internal links against live code.

### 4. Run plan-first mutation testing

Run this step only when runtime code or tests are in scope. Detect any configured mutation runner, consulting [the fallow skill](../../fallow/SKILL.md) when Fallow is installed. Never trace mutations mentally. If no mutation runner is configured, record `Skipped (no mutation tool configured)` in the scorecard and proceed to Step 5.

Run a zero-execution plan first to inspect scope and test mapping. When a non-exempt production file maps only to slow subprocess E2E suites or has no fast unit or integration coverage, skip running mutations on it and record a `Test gap` under `Proven issues`. Run bounded mutations on unit-covered and integration-covered files, then triage surviving or uncovered mutants as `Test gap`, `Dead code`, `Production defect`, or `Equivalent mutant`, recording non-equivalent gaps under `Proven issues`.

### 5. Write report and return path

Verify observations against specs, docs, ADRs, and targeted `git log` history to rule out false positives. Classify each into **Proven issues** (confirmed defects, failing checks, broken contracts, surviving non-equivalent mutants, factual doc or config contradictions, blast-radius omissions, missing failure-mode guards, or standards violations backed by reproduction, code evidence, or tool output; categories: `Defect`, `Contract/Seam`, `Security`, `Test gap`, `Docs/Config`, `Standards`) or **Worth a second look** (subjective design, readability, or style doubts that pass checks; skip minor nitpicks).

Write `<out_dir>/internal-testing.md` cleanly without raw terminal dumps using these sections in order, omitting empty optional sections:

- **Header.** `# Internal QA Report`, `Verdict` (`Pass`, `Pass with notes`, or `Action required`), and a one-sentence `Scope`.
- **`## At a glance`.** Table with `Check`, `Outcome`, and `Notes`, recording executed commands, exit codes, pass/fail counts, coverage totals, and mutation counts.
- **`## What was reviewed`.** Bullets of modules, seams, configs, or docs audited, with at most one compact Mermaid diagram (`flowchart TD`, `sequenceDiagram`, or `stateDiagram-v2`, at most 8 nodes) only when it clarifies a non-trivial architecture or data flow.
- **`## Proven issues` (optional).** Numbered items with `Category`, `Where` (`file:line` or symbol), `What happened` (including mutant IDs, reproduction inputs, and evidence), and `Fix`.
- **`## Worth a second look` (optional).** Numbered items with `Where`, `What it does`, `Why it feels off`, and `What to check`.
- **`## Human checks needed` (optional).** Prerequisites, copy-pasteable steps with expected outcomes, and any external blockers.

Return only the written report path to the coordinator with no additional message content.
