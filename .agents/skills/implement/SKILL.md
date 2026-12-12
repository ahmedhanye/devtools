---
name: implement
description: Implement requirements in worker subagents with grilling escalations, smart QA, and a plain-language GFM summary.
disable-model-invocation: true
---

Act as a thin coordinator in the main conversation. Delegate coding, TDD, verification, and documentation updates to worker subagents while leaving `references/worker.md`, `tdd`, and implementation source files unread in coordinator context. Pass specs, ticket references, grilling summaries, prior handoffs, and skill paths by reference. Fall back to inline execution of the worker playbook only when the active agent platform does not support subagents.

## Coordinator workflow

1. **Dispatch the implementation worker.** Launch one worker subagent following [`references/worker.md`](references/worker.md), passing the user request and any spec, ticket, or prior grilling summary paths by reference. Wait for the worker to return its exit status and handoff path, then read the handoff file.
2. **Handle worker escalations until completion.**
   - On `blocked-decision`, run [`grill-with-docs`](../grill-with-docs/SKILL.md) with the user using the verified facts and options from the handoff. Never ask ad-hoc inline chat questions, and never include single-option requirements mandated by repository rules. Wait until the user confirms the grilling summary, then resume implementation. Continue the paused worker subagent when the active platform supports resuming it and the direction remains compatible. Dispatch a fresh worker with the confirmed grilling summary path and prior handoff path when resuming is unsupported or the decision caused a major pivot. Repeat until the worker exits with `completed`.
   - On `blocked-dead-end`, halt and report the exact blocker and handoff path in chat without fabricating grilling options.
3. **Run smart diff-scoped QA.** Unless the user explicitly asked to skip QA, run [`quality-assurance`](../quality-assurance/SKILL.md) in diff-scoped mode across the changed files, passing through any explicit subagent override from the user prompt. Let `quality-assurance` select the matching subagents (Black-box, Internal, or both) or report that QA was skipped.
4. **Resolve proven QA issues.** When QA reports `Proven issues`, handle them before writing the summary:
   - If any proven issue has multiple viable fixes or architectural trade-offs, run `grill-with-docs` with the user and wait for grilling summary confirmation before fixing.
   - Dispatch one fresh worker subagent following the worker playbook to fix all unambiguous proven issues and any settled trade-off fixes, passing the QA report paths, prior handoff, and confirmed decisions by reference, through full verification and documentation updates. Stop after the fix worker exits `completed` without re-running QA automatically. If the fix worker returns `blocked-decision` or `blocked-dead-end`, handle it with step 2.
5. **Write the implement summary or return artifact paths.** When invoked directly by the user, use the worker handoffs, any confirmed grilling summaries, and any QA reports to write one plain-language GitHub Flavored Markdown (GFM) summary as a session artifact following the format below, then post a brief chat recap with the headline outcome, any urgent attention items, and links to the summary artifact, QA reports, and worker handoffs. When invoked by an upper workflow skill, skip the standalone summary artifact and chat recap, and return the worker handoff, QA report, and grilling summary paths to the calling skill.

## Implement summary format

Write for quick human scanning focused on end results, without code walkthroughs or file lists. Omit any optional section that has zero items.

- **End result.** Two to three plain sentences explaining what works now from a user or workflow viewpoint. Include one compact Mermaid diagram (`flowchart TD`, `flowchart LR`, or `sequenceDiagram`, at most 8 nodes) only when multiple areas or flows interact.
- **At a glance.** One compact GFM table with rows for `Verification`, `Documentation`, `QA`, and `QA fixes` showing plain status and concise counts or skip reasons.
- **Decisions settled (optional).** Concise plain-language bullets of any mid-run grilling decisions with links to their grilling summary artifacts.
- **Needs your attention (optional).** One GFM alert callout (`> [!IMPORTANT]` or `> [!WARNING]`) grouping any copy-pasteable manual checks, QA `Worth a second look` hints, and non-blocking out-of-scope discoveries from worker handoffs.
- **Deep-dive links.** Clickable links to all written QA reports and worker handoff files for optional inspection.
