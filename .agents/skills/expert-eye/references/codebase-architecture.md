# Codebase architecture checklist

Checklist for advising on subsystem structure, seams, or architectural deepening.

## Vocabulary and design rules

- Read [codebase-design](../../codebase-design/SKILL.md) and [DEEPENING.md](../../codebase-design/DEEPENING.md). Use `ARCHITECTURE.md` to open only the subsystem guide(s) and ADRs covering the target scope, and check `GLOSSARY.md` only when domain terminology is in scope.
- Ground domain names in `GLOSSARY.md` and respect settled decisions in `ARCHITECTURE.md` and linked ADRs. Flag ADR conflicts explicitly (`Contradicts ADR-NNNN, but worth reopening because...`) only when real friction justifies revisiting the decision.

## Exploration criteria

Inspect complete module implementations, callers, and tests inside delegated workers rather than skimming headers or sorting for tiny files. Alongside the criteria in `codebase-design`, look for:

- Domain concepts fragmented across files that force jumping to trace one flow.
- Coupled modules leaking policy or internal state across a seam.

Discard trivial helper merges with no cross-module friction.
