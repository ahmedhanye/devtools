# Black-box testing playbook

Follow [the shared protocol](subagent-protocol.md) and these steps to create `<out_dir>/black-box-testing.md`.

**Strict outside-in boundary.** Read only `<out_dir>/black-box-context.md`, user-facing documentation, and public CLI `--help` or rendered UI outputs. Never read production source files, build configurations, ADRs, or test source files. Write strictly in plain user-visible terms: never mention internal file paths, config filenames, cookie or storage keys, CSS/DOM selectors, internal schema names, or ADR numbers in the report. Leave internal seams, code quality, and code-level doc verification to Internal.

## Black-box workflow

### 1. Map user-facing behavior partitions and Product Docs journeys

From `<out_dir>/black-box-context.md`, user-facing documentation, and public CLI `--help` or UI entrypoints, map expected external behavior using specification-based techniques:

- **Equivalence partitioning:** Group flags, arguments, environment variables, and UI controls into valid and invalid partitions, testing invalid partitions individually so early rejection does not mask another validation bug.
- **Three-value boundary analysis:** For integer bounds `min` and `max`, check `min - 1`, `min`, `min + 1`, `max - 1`, `max`, and `max + 1`; for decimals, check the smallest precision step around each edge.
- **Decision tables and state transitions:** Map combinations of flags and runtime conditions against expected outcomes, exit codes, and UI states.
- **Process and stream contracts:** Verify happy and recovery paths, termination signals (`SIGINT`, `SIGTERM`) where supported, non-zero exit codes, and `stdout` vs. `stderr` separation.
- **Product Docs usability audit (when Product Docs are in scope):** Walk through installation, quickstart, command, and configuration guides as a naive first-time user. Flag missing prerequisites (such as `PATH` activation, shell profile reloads, or external runtime dependencies), broken step ordering, or dead-end workflows.

### 2. Run assigned external suites

When runtime external suites are assigned, execute only the assigned end-to-end, UI story, and binary smoke commands. Record user-visible pass/fail outcomes, interactive state behaviors, and any environment blockers without inspecting test source code. Skip this step when auditing Product Docs only.

### 3. Probe uncovered external gaps

Run delta-only outside-in exploratory probes on public boundaries and adversarial inputs missing from automated runs:

- **Boundary edges:** Probe numeric flags, limits, and environment variables near in-scope bounds.
- **Adversarial inputs and environment defaults:** Probe partial numeric strings, wrong types, malformed numbers, empty strings, invalid paths, and minimal or unset environment variables where user-facing install or CLI flows depend on them.
- **Error-message clarity:** Verify that failure outputs show plain-language diagnostics and actionable guidance rather than raw HTTP status codes, unhandled tracebacks, or misleading error text.

### 4. Classify findings and write report

Promote concrete UX error flaws (such as raw HTTP status codes or opaque failure messages shown to end users) and missing user-facing documentation prerequisites to `Proven issues`. Reserve `Worth a second look` strictly for subjective UX, layout, or wording doubts that pass functional expectations.

Write `<out_dir>/black-box-testing.md` per [the shared protocol](subagent-protocol.md) using these `Proven issues` categories: `Defect`, `UX error defect`, `Docs usability gap`, `Spec mismatch`, `Missing E2E coverage`, `Missing UI coverage`. Return the full technical handoff (exact commands, exit codes, and probe transcripts) to the coordinator.
