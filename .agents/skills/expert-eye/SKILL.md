---
name: expert-eye
description: Deliver grounded domain-expert advice on any scoped topic, decision, or codebase area using delegated research and investigation runs.
disable-model-invocation: true
---

## Workflow

1. **Gate scope.** Require an explicit topic, problem, files, or subsystem from the user; if missing, stop and ask before proceeding.
2. **Delegate missing evidence.** Follow [worker](../worker/SKILL.md) to dispatch parallel [research](../research/SKILL.md) and [investigate](../investigate/SKILL.md) subagents across non-overlapping areas for every unverified claim or unknown not already covered by reports passed into or produced in this run.
3. **Synthesize domain-expert advice.** Read the returned `.scratch/` reports, weigh trade-offs, challenge weak assumptions, discard cosmetic nits, and prioritize high-impact advice.
4. **Write the report.** Write `expert_eye_<scope>.md` with your advice following [human-report](../human-report/SKILL.md).

## Notes

- Keep tracked repository files unmodified.
- **Nested invocation:** Take the scope directly from the calling workflow and skip the user prompt in step 1 and the standalone report and chat output in step 4.
- Read any of these references whenever needed:
  - **Code refactoring or quality review:** [`references/code-refactoring.md`](references/code-refactoring.md)
  - **Codebase or module architecture review:** [`references/codebase-architecture.md`](references/codebase-architecture.md)
