---
name: implement
description: Implement requirements in worker subagents with grilling escalations and smart QA.
disable-model-invocation: true
---

## Workflow

1. **Dispatch the implementation worker.** Dispatch one write-capable worker subagent with this prompt, then read its returned handoff path for exit status and details:

   ```text
   Read .agents/skills/implement/references/playbook.md and implement <user request>.
   Context paths (optional, scoped to active PR/layer): <spec, ticket, investigation, grilling summary, or prior handoff paths>.
   ```

2. **Handle `blocked` exits until completion.** When the worker exits `blocked`, run [`expert-eye`](../expert-eye/SKILL.md) if needed, then run [`grill-with-docs`](../grill-with-docs/SKILL.md) with the user to settle what to do next. Once the grilling summary is confirmed, either halt if agreed or resume implementation (continuing the paused worker when supported, or dispatching a fresh worker with the confirmed summary and prior handoff paths) and repeat until exit status is `completed`.
3. **Run smart diff-scoped QA.** Run [`quality-assurance`](../quality-assurance/SKILL.md) in diff-scoped mode across the changed files, passing through any explicit lens override from the user prompt.
4. **Resolve proven QA issues.** When QA reports `Proven issues`:
   - If any proven issue has multiple viable fixes or architectural trade-offs, run `grill-with-docs` with the user and wait for grilling summary confirmation before fixing.
   - Dispatch one fresh worker subagent using the prompt in step 1 to fix all unambiguous proven issues and settled trade-off fixes (passing the QA report paths, prior handoff, and confirmed decisions as context paths) through full verification and documentation updates. Do not re-run QA automatically after the fix worker exits `completed`. If it returns `blocked`, handle it with step 2.
5. **Write the summary.** Read [`references/summary.md`](references/summary.md) and follow it.

## Notes

- Act as a thin coordinator: delegate all tracked repository file edits, [tdd](../tdd/SKILL.md), and verification to worker subagents while leaving implementation source files unread in coordinator context.
- **Nested invocation:** Skip the summary artifact and chat recap in step 5, and return the worker handoff, QA report, and grilling summary paths plus any `- [ ]` manual checks to the calling skill.
- Never bypass this workflow by dispatching `references/playbook.md` directly without running all coordinator steps, regardless of diff size.
- Fall back to inline execution of [`references/playbook.md`](references/playbook.md) only when the active platform does not support subagents.
