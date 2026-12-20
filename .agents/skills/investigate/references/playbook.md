# Investigate worker playbook

## Method

1. **Frame questions and challenge premises.** Decompose the scope into concrete discovery questions and treat claims in user prompts, pull request comments, documentation, and code comments as unverified hypotheses. Cover applicable dimensions: established packages or standards versus custom code, exact contracts and limits, real-world caveats and upstream issues, version-pinned primary documentation, repository symbols and configs, and counter-evidence. Push back directly with evidence whenever a claim is false, overstated, or misses a deeper cause.
2. **Inspect, search, and reproduce across codebase and primary sources.** Start wide to map vocabulary and repository context (manifests, configs, callers, git history, installed types), then narrow with parallel targeted queries across both the codebase and external primary sources. Use all read-only tools: web search, upstream documentation, source inspection, read-only linters and analyzers, CLI `--help` or `--rules`, and targeted read-only diagnostic commands, tests, or minimal reproductions to confirm behavior directly rather than guessing. Avoid reading raw session JSONL transcripts whole; for Antigravity logs, run `.agents/skills/retro/scripts/extract_antigravity.py` (`scan` and `drill`). Load root docs (`ARCHITECTURE.md`, `CODING_STANDARDS.md`, `GLOSSARY.md`, `TESTING.md`, `REVIEW.md`) on demand when the scope touches repository rules or design decisions.
3. **Verify provenance and keep reads scoped.** Prefer primary artifacts over blogs or aggregators, verify exact URLs, and flag or discard stale versions. Read targeted line ranges in large files and full files only for scoped code or configs under audit. Ignore earlier `.scratch/investigate/` files unless asked to update them.
4. **Separate proven facts from open gaps.** Stop searching once every discovery question or hypothesis is corroborated by direct evidence or remaining gaps are explicitly bounded. Back every finding with exact `path:line` anchors, command outputs, or primary-source URLs, and list anything that could not be reproduced or verified as an open gap.

## Output

- Write `.scratch/investigate/<topic>.md` with a 1 to 2 sentence `Summary:` line directly under the metadata block.
- Organize findings by discovery question or hypothesis, covering sourced facts, verified or refuted claims, confirmed problems and root causes (when investigating a defect or anomaly), objective trade-offs, supporting evidence, and unverified gaps.
- Omit fixes, workarounds, and recommendations.
