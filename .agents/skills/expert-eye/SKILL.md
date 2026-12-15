---
name: expert-eye
description: Deliver grounded domain-expert advice on any scoped topic, decision, or codebase area using optional research and investigation runs.
disable-model-invocation: true
---

## Workflow

1. **Gate scope.** Require an explicit topic, problem, files, or subsystem from the user; if missing, stop and ask before proceeding.
2. **Gather evidence as needed.** Decide which evidence is missing and run zero, one, or more parallel [research](../research/SKILL.md) and [investigate](../investigate/SKILL.md) runs across non-overlapping areas as needed.
3. **Synthesize domain-expert advice.** Review any returned `.scratch/` reports, weigh trade-offs, challenge weak assumptions, discard cosmetic nits, and prioritize high-impact advice.
4. **Write the report.** Write `expert_eye_<scope>.md` with your advice following [human-report](../human-report/SKILL.md).

## Notes

- Keep tracked repository files unmodified.
- **Nested invocation:** Skip the standalone report and chat output in step 4, and return synthesized findings with their `.scratch/` report paths to the calling skill.
- Read any of these references whenever needed:
  - **Code refactoring or quality review:** [`references/code-refactoring.md`](references/code-refactoring.md)
  - **Codebase or module architecture review:** [`references/codebase-architecture.md`](references/codebase-architecture.md)
