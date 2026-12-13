# Codebase architecture checklist

Apply this checklist inside [expert-eye](../SKILL.md) when advising on subsystem structure, module boundaries, or architectural deepening.

## Vocabulary and design rules

- Read [codebase-design](../../codebase-design/SKILL.md) and [DEEPENING.md](../../codebase-design/DEEPENING.md) alongside `ARCHITECTURE.md`, `GLOSSARY.md`, and ADRs covering the scope, applying `codebase-design`'s canonical vocabulary, deletion test, and dependency labels.
- Ground domain names in `GLOSSARY.md` and respect settled decisions in `ARCHITECTURE.md` and linked ADRs. Flag ADR conflicts explicitly (`Contradicts ADR-NNNN, but worth reopening because...`) only when real friction justifies revisiting the decision.

## Exploration criteria

Inspect complete module implementations, callers, and tests inside delegated subagents rather than skimming headers or sorting for tiny files. Look for:

- Domain concepts fragmented across files that force jumping to trace one flow.
- Shallow modules whose interface approaches their implementation in complexity.
- Helpers extracted solely for unit testing while bugs hide in caller wiring.
- Coupled modules leaking policy or internal state across a seam.
- Behavior that is untested or awkward to test through its current interface.

Filter candidates with the deletion test and dependency labels from `codebase-design`, discarding trivial helper merges with no cross-module friction.

## Report additions

- Keep 1 **Big picture** Mermaid `flowchart LR` map visible alongside the candidate table (`#`, `Candidate`, `Strength`, `Dependency`, `Area`), and collapse per-candidate `Before`/`After` `flowchart LR` or `sequenceDiagram` diagrams inside `<details>` using plain 2 to 4 glossary word labels.
- Describe each candidate's **Problem** and **Deepening direction** in plain glossary terms without symbol soup, omit premature code signatures, list concrete wins, and place file paths only on the `Files` line at the bottom of each candidate.
