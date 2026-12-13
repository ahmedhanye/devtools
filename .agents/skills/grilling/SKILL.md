---
name: grilling
description: Interview the user in rounds along a design tree to settle every open decision in a plan, design, or idea. Use when stress-testing thinking, resolving design trade-offs, or asked to grill an idea.
---

Interview the user in rounds along a design tree until every open decision has an explicit answer. During the interview, write only session artifacts and never edit repository files.

## Workflow

1. **Await prerequisites and gather facts.** Complete all pending tasks, file reads, tool calls, and background investigations before thinking about questions and decisions. Gather every discoverable fact from the codebase or tools (checking actual call sites, not just package manifests) so no question asks for a fact or relies on a guess.
2. **Compute the round frontier.** Model the problem as a design tree where each decision unlocks dependent decisions. Select up to **5 unsettled decisions** whose prerequisites are already answered as this round's frontier, deferring overflow to the next round. Settle who uses it, core actions, inputs, and outputs before asking about storage, architecture, or internals. When an answer adds a new surface such as a UI, API, or package, follow that branch until its user-facing behavior and edge cases are settled.
3. **Author the round artifact.** Write the round as a non-executable discussion draft (never mark round artifacts for one-click plan execution) to `grilling_round_<N>_<topic>.md` following [human-report](../human-report/SKILL.md) and [`references/round-format.md`](references/round-format.md).
4. **Point to the round in chat.** Deliver the link per `human-report`, omitting reply-format boilerplate, internal artifact filenames, and previews of upcoming rounds or summaries. Answer follow-up questions concisely in chat and end your turn without calling interactive multiple-choice prompt tools, dialogs, or popup widgets.
5. **Iterate until settled, then confirm.** Update the design tree from each reply and repeat steps 1 to 4 until the frontier is empty. Write the settled decisions to `grilling_summary_<topic>.md` in the session artifact directory, link it in chat, and wait for explicit user confirmation before implementing.

## Plain language and question rules

- **Ask one decision per question.** Split multi-part choices into separate numbered questions, and commit each option to one concrete behavior (never bundle `"X or Y"` inside one option).
- **Explain behavior, not internals.** Write short, simple sentences that describe what changes for the user or system. Replace low-level flags, library APIs, and protocol jargon with plain words.
- **Keep code details out of question text.** Omit file paths, symbol names, and line numbers from the main question unless the decision is about naming or moving that file. Place optional file references on a separate `Code refs:` line at the bottom.
- **Show neutral choices and grounded reasons.** State each option's practical upside and downside on separate lines without leading wording, using `None` only when no real upside or cost exists. Pair every recommendation with why it wins, what cost or risk it adds, and an observed source such as an ADR, repo file, tool check, or user rule. If no repo source backs it, state "General practice (not verified in repo)".
