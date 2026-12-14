---
name: implement
description: Implement requirements in worker subagents with grilling escalations, smart QA, and a plain-language GFM summary.
disable-model-invocation: true
---

Act as a thin coordinator in the main conversation. Never edit tracked repository files directly regardless of diff size, and never bypass this workflow by dispatching the worker playbook without running the full coordinator steps. Delegate all tracked repository file edits, including code, tests, configuration, and documentation, plus TDD and verification to worker subagents while leaving `references/worker.md`, `tdd`, and implementation source files unread in coordinator context. Read subagent handoffs and pass specs, ticket references, investigation reports, grilling summaries, prior handoffs, and skill paths by reference to the next subagent. Fall back to inline execution of the worker playbook only when the active agent platform does not support subagents.

## Coordinator workflow

1. **Dispatch the implementation worker.** Launch one write-capable worker subagent following [`references/worker.md`](references/worker.md) and [agent-notes](../agent-notes/SKILL.md), passing the user request and any relevant spec, ticket, investigation report, prior grilling summary, or prior handoff paths (scoped to the active pull request or stack layer when running in a loop) by reference. Wait for the worker to return its handoff path, then read the handoff file for exit status and details.
2. **Handle worker escalations until completion.**
   - On `blocked-decision`, run [`grill-with-docs`](../grill-with-docs/SKILL.md) with the user using the verified facts and options from the handoff. Wait until the user confirms the grilling summary, then resume implementation (continuing the paused worker when supported, or dispatching a fresh worker with the confirmed summary and prior handoff paths). Repeat until exit status is `completed`.
   - On `blocked-dead-end`, halt and report the exact blocker and handoff path in chat without fabricating grilling options.
3. **Run smart diff-scoped QA.** Unless the user explicitly asked to skip QA, run [`quality-assurance`](../quality-assurance/SKILL.md) in diff-scoped mode across the changed files, passing through any explicit subagent override from the user prompt. Let `quality-assurance` select the matching subagents (Black-box, Internal, or both) or report that QA was skipped.
4. **Resolve proven QA issues.** When QA reports `Proven issues`, handle them before writing the summary:
   - If any proven issue has multiple viable fixes or architectural trade-offs, run `grill-with-docs` with the user and wait for grilling summary confirmation before fixing.
   - Dispatch one fresh worker subagent following the worker playbook to fix all unambiguous proven issues and any settled trade-off fixes, passing the QA report paths, prior handoff, and confirmed decisions by reference, through full verification and documentation updates. Stop after the fix worker exits `completed` without re-running QA automatically. If the fix worker returns `blocked-decision` or `blocked-dead-end`, handle it with step 2.
5. **Write the implement summary or return artifact paths.** When invoked directly by the user, write `implement_<slug>.md` following [human-report](../human-report/SKILL.md) with the sections below from the worker handoffs, confirmed grilling summaries, and QA reports. When invoked by an upper workflow skill, skip the standalone summary artifact and chat recap, and return the worker handoff, QA report, and grilling summary paths to the calling skill.

## Implement summary format

- **End result.** Two to three plain sentences explaining what works now from a user or workflow viewpoint.
- **At a glance.** One compact GFM table with rows for `Verification`, `Documentation`, `QA`, and `QA fixes` showing plain status and concise counts or skip reasons.
- **Decisions settled (optional).** Concise plain-language bullets of any mid-run grilling decisions with links to their grilling summary artifacts.
- **Action required (optional).** Copy-pasteable `- [ ]` manual verification checklist (UI, visual, accessibility, or smoke checks).
- **FYI / deferred (optional).** Collapsed `<details>` block (or up to 3 short bullets) for QA `Worth a second look` hints and non-blocking out-of-scope discoveries from worker handoffs.
- **Deep-dive links.** Clickable links to all written QA reports and worker handoff files for optional inspection.
