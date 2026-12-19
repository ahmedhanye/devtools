# Research subagent playbook

Read [agent-notes](../../agent-notes/SKILL.md) before writing `.scratch/research/<topic>.md`.

## Gathering information

- **Frame discovery questions before and during search.** Decompose the topic into concrete questions covering:
  - Established packages, tools, or standards versus custom code, and objective comparison criteria across alternatives.
  - Exact contracts, defaults, limits, security boundaries, and failure or edge-case behavior.
  - Real-world caveats, deprecations, breaking changes, and upstream issues.
  - Primary documentation, specifications, and release notes pinned to the target version, date, and environment.
  - Repository facts when applicable: symbols, callers, configs, manifests, lockfiles, installed package types, tests, and git history or ADRs.
  - Counter-evidence, steel-manned opposing views, and primary sources behind secondary claims.
- **Search wide, then narrow.** Start with short, broad queries to map vocabulary and options, then issue parallel targeted queries. Pivot when marginal new facts drop.
- **Use all read-only tools.** Inspect web search, upstream docs, source code, installed type definitions, package manifests, project read-only linters and analyzers, VCS history, and read-only CLI `--help` or `--rules`.
- **Verify sources laterally and pin provenance.** Prefer primary artifacts over blogs or aggregators. Check publisher reliability and independent coverage before trusting unfamiliar pages, verify exact page URLs, and flag or discard stale versions.
- **Keep reads scoped and isolated.** Read targeted line ranges in large files and full files only for scoped code or configs under audit. Ignore earlier `.scratch/research/` files unless asked to update them, and never spawn nested subagents when running inline.

## Output

- Stop searching once every discovery question is corroborated by primary sources or remaining gaps are explicitly bounded.
- Write sourced findings to `.scratch/research/<topic>.md`, organized by discovery question with direct URLs, repository paths, objective trade-offs, separate observed facts vs. unverified gaps, and a 1 to 2 sentence `Summary:` header under the metadata block.
- Stay strictly non-mutating and neutral without root-cause diagnosis or recommendations.
- Return ONLY the exact written report file path with status in the file header. No inline summary.
