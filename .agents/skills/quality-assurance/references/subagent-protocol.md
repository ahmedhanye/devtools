# Shared QA subagent protocol

Follow these four steps alongside your assigned lens playbook to produce `<out_dir>/<lens>-testing.md` while keeping tracked repository files untouched.

## 1. Load lens scope and run owned checks

Read this protocol, your assigned playbook, and your assigned context file (`<out_dir>/black-box-context.md` for Black-box; `<out_dir>/context.md` for Internal). Internal also reads `TESTING.md`, `REVIEW.md`, `CODING_STANDARDS.md`, and `ARCHITECTURE.md` alongside package manifests, and follows every relevant linked guide inside them before acting. Halt if any required doc is missing.

Run only checks owned by your lens and execution mode using non-interactive flags and explicit outer `timeout` wrappers (such as `timeout 20s` for probes). Follow these CLI safety rules:

- Place environment overrides after the duration inside `timeout` (for example, `timeout 20s env BASE_REF=origin/main ...`), never before the command name without `env`.
- Discover the repository's package runner (such as `bunx` or package scripts) from project manifests instead of invoking bare local binary names.
- Keep any tool `--output-file` inside the repository, active worktree, or OS temporary directory.

Keep diagnostic analyzers whose non-zero exit codes report findings separated from required test or diff checks. If a shared runner fails due to an unprovisioned external binary or another lens's suite, record the blocker without installing global tools or mutating user home caches.

Keep exploratory probes isolated in OS temporary directories with ephemeral loopback ports (port `0`), sanitized host and port environment variables, and full child-process teardown before finishing.

## 2. Separate proven issues from second-look hints

Classify every candidate observation into one of two buckets before writing the report:

- **Proven issues:** Confirmed observable failures, broken contracts, failing checks, surviving non-equivalent mutants, clear standards violations, concrete user-facing error defects (such as raw HTTP status messages or opaque internal errors shown to end users), factual doc or config contradictions against live code, blast-radius omissions (missing cache inputs, CI path filters, or workflow environment handoffs), and concrete missing failure-mode guards (crash/lock recovery, concurrency/TOCTOU, security sinks, or OS/shell portability defects) backed by a minimal reproduction, code evidence, or tool output. Verify against specs, docs, ADRs, and targeted `git log` history (within your lens's allowed visibility) to eliminate false positives.
- **Worth a second look:** Strictly subjective design, readability, or style doubts that pass automated checks and do not represent a concrete defect or missing guard. Surface only genuine smells with a clear explanation of what it does, why it feels off, and what the human reviewer should verify. Exclude stylistic nitpicks.

## 3. Write the deterministic human-first report

Write `<out_dir>/<lens>-testing.md` using the exact Markdown structure below. Keep heading names and order identical across runs, omit optional sections completely when empty (never write "None" or placeholder bullets), and keep the report clean and human-readable without raw terminal logs or command dumps.

```markdown
# <Lens Name> QA Report

**Verdict:** Pass | Pass with notes | Action required
**Scope:** One-sentence summary of what this lens audited.

## At a glance

| Check        | Outcome               | Notes                       |
| :----------- | :-------------------- | :-------------------------- |
| <Check name> | Pass / Fail / Skipped | <Concise counts or outcome> |

## What was reviewed

- <Concise bullet within this lens's boundary>

## Proven issues

### 1. <Short issue title>

- **Category:** `<Lens category>`
- **Where:** `<Entrypoint, user flow, or file:line per lens boundary>`
- **What happened:** <Clear description of the failure or gap and expected outcome>
- **Fix:** <Actionable fix>

## Worth a second look

### 1. <Short hint title>

- **Where:** `<Entrypoint or file:line per lens boundary>`
- **What it does:** <Plain summary of the current behavior or test>
- **Why it feels off:** <Candid explanation of the subjective smell>
- **What to check:** <Specific question for the human reviewer>

## Human checks needed

- **Prerequisites:** <Required setup>

1. <Actionable step with copy-pasteable command and expected outcome>
```

Add at most one compact Mermaid diagram (`flowchart TD`, `sequenceDiagram`, or `stateDiagram-v2`, 8 nodes max) inside `## What was reviewed` only when it clarifies a non-trivial flow. Omit `## Proven issues`, `## Worth a second look`, and `## Human checks needed` completely whenever they have zero items.

## 4. Return full technical handoff to the coordinator

Return a complete, structured handoff to the coordinator (no artificial word limit) so the main agent can synthesize results and answer follow-up questions without re-running tools:

- Written report path and overall lens verdict.
- Exact commands executed, exit codes, pass/fail counts, coverage totals, and mutation counts.
- Full technical details for every proven issue and second-look hint (file paths, line numbers, mutant IDs, concrete reproduction inputs, and verified citations).
- Any external blockers or required human verification steps.
