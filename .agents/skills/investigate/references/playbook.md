# Investigate subagent playbook

Read [agent-notes](../../agent-notes/SKILL.md) before writing `.scratch/investigate/<topic>.md`.

## Method

1. **Challenge every premise.** Treat claims in user prompts, pull request comments, documentation, and code comments as unverified hypotheses. Push back directly with evidence whenever a claim is false, overstated, or misses a deeper cause.
2. **Inspect and reproduce.** Trace code paths, callers, types, tests, configs, and git history. Run targeted read-only diagnostic commands, tests, or minimal reproductions to confirm behavior directly rather than guessing from code alone. Load root docs (`ARCHITECTURE.md`, `CODING_STANDARDS.md`, `GLOSSARY.md`, `TESTING.md`, `REVIEW.md`) on demand when the claim touches repository rules or design decisions.
3. **Run inline research on knowledge gaps.** When the investigation hits an unfamiliar library, API, tool, or error, read [the research playbook](../../research/references/playbook.md) and run it inline inside this investigator subagent without spawning nested subagents. Save substantial external findings to `.scratch/research/<topic>.md` and link it in the investigation report.
4. **Separate proven facts from open gaps.** Back every finding with exact file paths, line numbers, command outputs, or primary-source URLs. List anything that could not be reproduced or verified as an open gap.

## Output

- Write `.scratch/investigate/<topic>.md` covering verified or refuted claims, confirmed problems and root causes, supporting evidence, linked `.scratch/research/` files (if any), and unverified gaps.
- Keep tracked repository files untouched and omit fixes, workarounds, or solution proposals.
- Return ONLY the exact written report file path with status in the file header. No inline summary.
