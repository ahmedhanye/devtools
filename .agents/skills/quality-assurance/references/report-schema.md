# QA lens report schema

Shared reporting contract for Black-box and Internal QA subagents. Follow [agent-notes](../../agent-notes/SKILL.md) without raw terminal dumps.

## Isolated probes

Run uncovered-edge probes in isolated OS temp directories with ephemeral loopback ports, sanitized host and port environment variables, and full child-process teardown before finishing.

## Classification

- **Proven issues.** Confirmed failures, mismatches, gaps, or violations backed by reproduction, code evidence, or command output. Use the lens-specific categories defined in the active playbook.
- **Worth a second look.** Subjective UX, design, readability, or wording doubts that pass functional expectations; skip minor nitpicks.

## Sections (omit empty optional sections)

- **Header.** `# <Lens> QA Report`, `Verdict` (`Pass`, `Pass with notes`, or `Action required`), and a one-sentence `Scope`.
- **`## At a glance`.** Table with `Check`, `Outcome`, and `Notes`, recording executed commands, exit codes, and pass/fail counts (plus coverage and mutation counts for Internal).
- **`## What was reviewed`.** Bullets covering audited flows, modules, configs, or docs.
- **`## Proven issues` (optional).** Numbered items with `Category`, `Where` (per playbook), `What happened` (reproduction inputs and evidence), and `Fix`.
- **`## Worth a second look` (optional).** Numbered items with `Where`, `What it does`, `Why it feels off`, and `What to check`.
- **`## Human checks needed` (optional).** Prerequisites, copy-pasteable `- [ ]` manual checks (such as UI, visual, or accessibility checks) with expected outcomes, and any environment blockers.
