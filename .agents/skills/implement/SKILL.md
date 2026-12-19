---
name: implement
description: Implement requirements in worker subagents with grilling escalations and smart QA.
disable-model-invocation: true
---

## Workflow

1. **Dispatch the implementation worker.** Follow [worker](../worker/SKILL.md) to dispatch one worker subagent with this prompt and read its returned handoff path for exit status and details:

   ```text
   Read .agents/skills/implement/references/playbook.md and implement <user request>.
   Context paths (optional, scoped to active PR/layer): <spec, ticket, investigation, grilling summary, or prior handoff paths>.
   Return ONLY the exact written handoff file path(s) with status in the file header. No inline summary.
   ```

2. **Handle `blocked` exits until completion.** When the worker exits `blocked`, run [`expert-eye`](../expert-eye/SKILL.md) if needed, then read and run [`grill-with-docs`](../grill-with-docs/SKILL.md) (never interactive multiple-choice prompt tools) with the user to settle what to do next. Once the grilling summary is confirmed, either halt if agreed or resume implementation (continuing the paused worker when supported, or dispatching a fresh worker with the confirmed summary and prior handoff paths) and repeat until exit status is `completed`.
3. **Run smart diff-scoped QA.** Run [`quality-assurance`](../quality-assurance/SKILL.md) in diff-scoped mode across the changed files, passing through any explicit lens override from the user prompt.
4. **Resolve proven QA issues.** When QA reports `Proven issues`:
   - If any proven issue has multiple viable fixes or architectural trade-offs, read and run `grill-with-docs` (never interactive multiple-choice prompt tools) with the user and wait for grilling summary confirmation before fixing.
   - Dispatch one fresh worker subagent using the prompt in step 1 to fix all unambiguous proven issues and settled trade-off fixes (passing the QA report paths, prior handoff, and confirmed decisions as context paths) through full verification and documentation updates. Do not re-run QA automatically after the fix worker exits `completed`. If it returns `blocked`, handle it with step 2.
5. **Write the summary.** Read [`references/summary.md`](references/summary.md) and follow it.

## Notes

- Never edit tracked repository files directly, run code verification in the coordinator, or bypass steps 1 to 5 by dispatching `references/playbook.md` directly, regardless of diff size. Delegate all tracked repository file edits (code, tests, config, and docs), the tdd skill, and verification to worker subagents while leaving implementation source files unread in coordinator context.
- Leave verified changes uncommitted in both the coordinator and workers.
- **Nested invocation:** Skip step 5 and return the run outcomes and artifact paths to the calling skill.
