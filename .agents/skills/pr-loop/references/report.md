# PR loop report layout

Write `pr_loop_<slug>.md` following [change-summary](../../change-summary/SKILL.md) using a distinct `<slug>` per pull request or stack. Derive the net shipped outcome from prior implementation handoffs, the pull request description, and loop-fix handoffs without reading implementation source files. Apply these pull request loop deltas:

- **Headline and status strip override.** Open with 1 to 2 plain sentences stating whether the pull request or stack is ready to merge or halted early, the core end-to-end outcome that ships, and whether review-loop fixes changed behavior. Replace the verification strip with:
  - **Single pull request:** One compact 1-row GFM table (`PR | Cycles | CI | Threads | Verify & QA`, adding `Docs` when docs changed).
  - **Stacked pull requests:** `## Pull requests`, with one compact bottom-up GFM table (`Pull request | Order | Branches | Cycles | CI | Threads`) and one compact `flowchart LR` Mermaid diagram (at most 8 nodes) showing merge order and ready or blocked status.
- **Outcome section (`## What ships`).** Replace `## What changed` and always include `## What ships` (never omit on cycle-1 green or guided-shipping runs). Present the final net outcome of the entire pull request or stack (incorporating any behavior changes made during the loop so it is never stale), using one carousel slide per outcome area or stack layer when 2 or more exist.
- **Review-loop delta (`## Changed during review loop`, optional, directly after `## What ships`).** Omit when green on cycle 1 with no loop edits. Write 1 plain sentence when loop fixes were strictly lint, formatting, typing, or CI-only polish with no behavior change. Use short plain-language outcome bullets only when loop fixes altered behavior or involved a judgment call.
- **Additional `## Worth checking` items.**
  - Add pending human-review gate URLs and safe-to-resolve bot-thread hints (threads verified fixed, outdated, or false positives awaiting manual resolution) to the GFM task checklist.
  - Add halting blockers (naming blocker, owner, and next step) and unconfirmed author-last thread warnings to the `> [!WARNING]` callout. When a multi-PR stack halts across layers, place a compact `PR / Layer | Blocker | Owner | Next step` table directly above the callout.
- **Additional `<details>` drill-downs.**
  - `<details><summary>Loop history (<N> cycles)</summary>` with one compact GFM table (`Cycle | Trigger | Resolution`, adding a leading `PR` column for stacks; omit when green on cycle 1 with zero findings).
  - `<details><summary>Decisions and declined threads (<N>)</summary>` with one compact GFM table (`Item | Choice | Why`) when `decide` settled choices or dropped verified false positives.
  - Under `Linked artifacts`, include investigation reports and one-line cycle commit entries when commits were pushed during the loop.
