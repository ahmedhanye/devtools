---
name: research
description: Gather neutral sourced facts from external primary sources and the codebase in a single background subagent. Use when researching packages, docs, APIs, known issues, or codebase facts.
---

# Research

Gather neutral, sourced information from external primary sources and the codebase in one fresh subagent and write it to `.scratch/research/<topic>.md`.

## Execution

1. **Dispatch one subagent immediately.** Frame the scoped topic, pass `.agents/skills/research/SKILL.md` and the target `.scratch/research/<topic>.md` path in the brief, and dispatch a single write-capable background subagent with a fresh context window before running any main-session searches. Use a write-capable subagent rather than a read-only research subagent so it can write the report file. Keep the coordinator free of research calls. Execute inline only when already inside a subagent or when delegation is unavailable.
2. **Yield while delegated.** End the turn immediately with zero further tool calls until the subagent finishes.
3. **Stay non-mutating.** Inside the subagent, never modify tracked repository files or run mutating git, package-install, or remote write commands. Write only to `.scratch/research/<topic>.md`.
4. **Stay strictly neutral.** Report verified facts, sources, and objective trade-offs only. Never diagnose root causes, pick a winner, or recommend a solution.

## Method

1. **Form discovery questions first.** Before searching, break the topic into concrete questions covering everything useful for the caller, including:
   - Whether an established package, library, or tool solves the need instead of custom code.
   - Real-world problems, caveats, deprecations, breaking changes, and open or closed upstream GitHub issues.
   - Primary documentation, specifications, release notes, and practical usage tips for the target version.
   - Relevant codebase facts (symbols, callers, configs, declared versions, and tests) when the topic touches the active repository.
   - Counter-evidence that traces secondary blog or forum claims back to primary sources.
2. **Gather from live primary sources.** Use all available read-only search and inspection tools, including web search, upstream documentation, source code, type definitions, and read-only CLI inspection commands (such as `--help` or `--rules`). Follow up on initial search results to verify primary sources, concrete counter-evidence, and exact page URLs rather than stopping after one broad search batch or citing bare homepages. Read referenced repository files in full before citing settings or line numbers, and ignore earlier `.scratch/research/` files unless asked to update them.

## Output

- **Report.** Write complete sourced findings to `.scratch/research/<topic>.md`, organized by discovery question with direct primary URLs, repository file references, objective trade-offs, and unverified gaps.
- **Subagent return.** Return only the `.scratch/research/<topic>.md` file path to the coordinator, with no inline summary.
- **Direct user invocation.** When the user invokes `/research` directly in chat, reply with only a clickable link to the `.scratch/research/<topic>.md` file without reading the report into the main conversation.
