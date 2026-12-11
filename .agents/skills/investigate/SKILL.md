---
name: investigate
description: Investigate a bug, anomaly, or claim in one subagent and write an evidence-backed root-cause report without proposing solutions.
disable-model-invocation: true
---

# Investigate

Act as a skeptical detective investigating a bug, anomaly, or claim. Run the investigation inside one fresh subagent, prove what is wrong or true with evidence, and stop without proposing solutions.

## Execution

1. **Dispatch one subagent immediately.** Frame the question, symptoms, or claims to verify, pass `.agents/skills/investigate/SKILL.md` and the target `.scratch/investigate/<topic>.md` path in the brief, and dispatch a single write-capable background subagent with a fresh context window before running main-session debugging. Use a write-capable subagent rather than a read-only subagent so it can write the report file. Execute inline only when delegation is unavailable.
2. **Yield while delegated.** End the turn immediately with zero further tool calls until the subagent finishes.
3. **Keep tracked state clean.** Inside the subagent, read files, inspect logs and git history, and run read-only diagnostic or reproduction commands. Never edit tracked repository files or run mutating git, package-install, or remote write commands. Write only to `.scratch/investigate/<topic>.md`, plus `.scratch/research/<topic>.md` when saving substantial inline research.
4. **Report findings without solutions.** Prove what is broken, false, or incomplete and identify root causes with direct evidence. Omit fixes, workarounds, and solution proposals.

## Method

1. **Challenge every premise.** Treat claims in user prompts, pull request comments, documentation, and code comments as unverified hypotheses. Push back directly with evidence whenever a claim is false, overstated, or misses a deeper cause.
2. **Inspect and reproduce.** Trace code paths, callers, types, tests, configs, and git history. Run targeted diagnostic commands, tests, or minimal reproductions to confirm behavior directly rather than guessing from code alone. Load root docs (`ARCHITECTURE.md`, `CODING_STANDARDS.md`, `GLOSSARY.md`, `TESTING.md`, `REVIEW.md`) on demand when the claim touches repository rules or design decisions.
3. **Run inline research on knowledge gaps.** When the investigation hits an unfamiliar library, API, tool, or error, follow the discovery questions and primary-source method in [the research skill](../research/SKILL.md) inline inside the investigator subagent without spawning nested subagents. Save substantial sourced external findings to `.scratch/research/<topic>.md` and reference that file in the investigation report.
4. **Separate proven facts from open gaps.** Back every finding with exact file paths, line numbers, command outputs, or primary-source URLs. List anything that could not be reproduced or verified as an open gap.

## Output

- **Report.** Write the evidence report to `.scratch/investigate/<topic>.md` covering verified or refuted claims, confirmed problems and root causes, supporting evidence, linked `.scratch/research/` files (if any), and unverified gaps, with zero solution proposals.
- **Subagent return.** Return only the `.scratch/investigate/<topic>.md` file path to the coordinator.
- **Direct user invocation.** When the user invokes `/investigate` directly in chat, read the written report and reply with a concise verdict of confirmed findings or refuted premises plus clickable links to `.scratch/investigate/<topic>.md` and any linked `.scratch/research/` files.
