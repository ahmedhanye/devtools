# Black-box testing playbook

Run a read-only outside-in review using the coordinator's inline brief and write `<out_dir>/black-box-testing.md` without editing tracked repository files.

**Strict outside-in boundary.** Read only the coordinator's inline brief, user-facing documentation, and public CLI `--help` or rendered UI output. Never inspect `git diff`, production source files, build configs, ADRs, or test source files. Describe everything in plain user-visible terms without naming internal file paths, config filenames, storage keys, DOM selectors, internal schemas, or ADR numbers. Leave seams, code quality, and code-level doc cross-checks to Internal.

## Workflow

### 1. Map user-facing partitions and docs journeys

From the inline brief, user-facing docs, and public entrypoints, map expected external behavior:

- **Equivalence partitions.** Group flags, arguments, environment variables, and UI controls into valid and invalid partitions, testing invalid inputs individually so early rejection does not hide another validation bug.
- **Boundary values.** Check `min - 1`, `min`, `min + 1`, `max - 1`, `max`, and `max + 1` for integer bounds, and the smallest precision step around decimal edges.
- **Decision tables and state transitions.** Map flag combinations and runtime states against expected outcomes, exit codes, and UI states.
- **Process and stream contracts.** Verify happy and recovery paths, termination signals where supported, non-zero exit codes, and `stdout` versus `stderr` separation.
- **Product Docs usability.** When Product Docs are in scope, walk through install, quickstart, command, and configuration guides as a first-time user. Flag missing prerequisites, broken step ordering, or dead-end flows.

### 2. Run assigned external suites

Execute only assigned E2E, UI story, and binary smoke commands. Record user-visible outcomes, interactive state behavior, and environment blockers without reading test source files or installing global tools. Skip this step for Product Docs-only reviews.

### 3. Probe uncovered external gaps

Run delta-only exploratory probes in isolated OS temp directories with ephemeral loopback ports, sanitized host and port environment variables, and full child-process teardown before finishing. Target public boundaries and adversarial inputs missing from automated runs: numeric and limit edges, malformed or empty inputs, invalid paths, minimal or unset environment variables, and error-message clarity. Flag raw HTTP status codes, unhandled tracebacks, or opaque failure text shown to users.

### 4. Write report and return path

Classify each observation into **Proven issues** (confirmed external failures, spec mismatches, missing E2E or UI coverage, raw or misleading error outputs, or Product Docs usability gaps backed by reproduction or command output; categories: `Defect`, `UX/Docs gap`, `Missing coverage`) or **Worth a second look** (subjective UX, layout, or wording doubts that pass functional expectations; skip minor nitpicks).

Write `<out_dir>/black-box-testing.md` cleanly without raw terminal dumps using these sections in order, omitting empty optional sections:

- **Header.** `# Black-box QA Report`, `Verdict` (`Pass`, `Pass with notes`, or `Action required`), and a one-sentence `Scope`.
- **`## At a glance`.** Table with `Check`, `Outcome`, and `Notes`, recording executed commands, exit codes, and pass/fail counts.
- **`## What was reviewed`.** Bullets of user-facing flows or docs audited, with at most one compact Mermaid diagram (`flowchart TD`, `sequenceDiagram`, or `stateDiagram-v2`, at most 8 nodes) only when it clarifies a non-trivial user flow.
- **`## Proven issues` (optional).** Numbered items with `Category`, `Where` (public entrypoint, command, route, or doc page), `What happened` (including reproduction inputs and probe evidence), and `Fix`.
- **`## Worth a second look` (optional).** Numbered items with `Where`, `What it does`, `Why it feels off`, and `What to check`.
- **`## Human checks needed` (optional).** Prerequisites, copy-pasteable steps with expected outcomes, and any environment blockers.

Return only the written report path to the coordinator with no additional message content.
