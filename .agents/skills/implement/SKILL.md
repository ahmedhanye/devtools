---
name: implement
description: Implement requirements using TDD, verification, documentation updates, and a visual changes summary.
disable-model-invocation: true
---

Read `CODING_STANDARDS.md`, `TESTING.md`, `ARCHITECTURE.md`, and `REVIEW.md` before acting.

## Workflow

1. **Resolve requirements.** Read the target requirements from the prompt, spec, ticket, handoff, or other source. If the user passes a ticket reference, fetch it from the issue tracker and state its title before editing. Ask only when requirements or public boundaries are genuinely ambiguous.
2. **Build and verify the change.** Read [`tdd`](../tdd/SKILL.md) before writing production code whenever testable behavior exists, and follow [`comments`](../comments/SKILL.md) when writing or editing comments and docblocks. When requirements, grilling decisions, or a handoff already settle the public interfaces and seams, proceed directly into red then green slices without pausing to re-confirm seams, and note any unconfirmed judgment-call seams for the closing report. Run targeted tests during edits, confirm new assertions fail when the guarded behavior breaks, and run canonical verification following `REVIEW.md` after edits finish.
3. **Update documentation.** Inspect the verified diff for changes to public behavior, interfaces, commands, configuration, architecture, or workflows. Skip documentation edits when the requirements explicitly defer docs, such as to a later stacked pull request. Otherwise, when any document needs changes, read [`writing-docs`](../writing-docs/SKILL.md) and update every affected document.
4. **Summarize changes.** Follow [`changes-summary`](../changes-summary/SKILL.md).
