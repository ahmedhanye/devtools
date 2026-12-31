---
name: grilling
description: Interview the user in rounds to settle open decisions in a plan, design, or idea. Use when resolving design trade-offs, stress-testing a plan, or asked to grill an idea.
---

## Workflow

1. **Await prerequisites and gather facts.** Complete pending tasks, file reads, tool calls, and background investigations before drafting questions so no question asks for a discoverable fact or relies on a guess. Rely on caller-supplied or background investigation reports when present; otherwise verify small codebase facts directly (checking call sites, not just manifests). Drop or verify any option before presenting it; never offer an unverified or untested option.
2. **Compute the round frontier.** Model the problem as a design tree and include every unsettled decision whose prerequisites are answered, deferring only decisions that depend on answers from this round. Settle user-facing scope (who uses it, core actions, inputs, outputs) before internals; follow any newly introduced surface until its behavior and edge cases are settled.
3. **Publish the round and wait.** Write `grilling_round_<N>_<topic>.md` using [`references/round-format.md`](references/round-format.md) and wait for the user's reply (answering follow-up questions concisely in chat).
4. **Iterate until settled, then confirm.** Update the design tree from each reply. Whenever feedback, a follow-up question, or a verification probe overturns a draft or introduces an unsettled decision, publish Round `N+1` instead of jumping to the summary. Once the frontier is empty and verified, write the settled decisions to `grilling_summary_<topic>.md` and wait for explicit user confirmation before proceeding.

## Notes

- Format all session artifacts following [human-report](../human-report/SKILL.md).
- Keep tracked repository files unmodified.
