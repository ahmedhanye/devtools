---
name: domain-modeling
description: Build and sharpen a project's domain model. Use when discussing codebase terminology, writing or editing GLOSSARY.md, or recording or editing an ADR.
---

## Workflow

1. **Load domain sources.** Read `GLOSSARY.md` (repository root) and `ARCHITECTURE.md` (which indexes system-wide ADRs).
2. **Challenge and test terms during discussion.**
   - Call out terms conflicting with `GLOSSARY.md` immediately and ask which meaning holds.
   - Propose precise canonical terms when language is vague or overloaded.
   - Invent concrete scenarios to stress-test domain relationships and boundaries, and cross-reference claims against live code.
3. **Update `GLOSSARY.md` inline.** When a term is resolved, read [`references/glossary-format.md`](references/glossary-format.md) and add the term under its matching section heading immediately rather than batching.
4. **Offer ADRs sparingly.** When a hard-to-reverse decision crystallizes, read [`references/adr-format.md`](references/adr-format.md) before offering an ADR.

## Notes

- Use this skill only when changing the domain model, not when merely reading `GLOSSARY.md` or ADRs for vocabulary.
- Create `GLOSSARY.md` or ADR files only when concrete entries are ready to write.
