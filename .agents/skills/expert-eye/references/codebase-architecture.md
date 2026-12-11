# Codebase architecture checklist

Apply this checklist inside [expert-eye](../SKILL.md) when advising on subsystem structure, module boundaries, or architectural deepening.

## Vocabulary and design rules

- Read [codebase-design](../../codebase-design/SKILL.md) and [DEEPENING.md](../../codebase-design/DEEPENING.md) alongside `ARCHITECTURE.md`, `GLOSSARY.md`, and ADRs covering the scope.
- Use the exact vocabulary from `codebase-design` (**module**, **interface**, **implementation**, **depth**, **seam**, **adapter**, **leverage**, **locality**) rather than substitutes like "component", "service", "API", or "boundary".
- Ground domain names in `GLOSSARY.md` and respect settled decisions in `ARCHITECTURE.md` and linked ADRs. Flag ADR conflicts explicitly (`Contradicts ADR-NNNN, but worth reopening because...`) only when real friction justifies revisiting the decision.

## Exploration criteria

Inspect complete module implementations, callers, and tests inside delegated subagents rather than skimming headers or sorting for tiny files. Look for:

- Domain concepts fragmented across files that force jumping to trace one flow.
- Shallow modules whose interface approaches their implementation in complexity.
- Helpers extracted solely for unit testing while bugs hide in caller wiring.
- Coupled modules leaking policy or internal state across a seam.
- Behavior that is untested or awkward to test through its current interface.

Filter candidates with the **deletion test** from `codebase-design`. Discard trivial small helper merges with no cross-module friction, and classify each candidate's dependencies (`in-process`, `local-substitutable`, `ports & adapters`, or `mock`).

## Report additions

- Include a **Big picture** Mermaid `flowchart LR` map, a candidate table (`#`, `Candidate`, `Strength`, `Dependency`, `Area`), and a Mermaid `flowchart LR` (with `Before` and `After` subgraphs) or `sequenceDiagram` per candidate. Never fall back to ASCII boxes or text-only candidates.
- Keep diagram node labels plain and short (2 to 4 glossary words, quoted when containing special characters, with no code symbols or HTML tags).
- Describe each candidate's **Problem** and **Deepening direction** in plain glossary terms without symbol soup, omit premature code signatures, list concrete wins, and place file paths only on the `Files` line at the bottom of each candidate.
