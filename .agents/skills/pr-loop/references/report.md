# PR loop report layout

Write `pr_loop_<slug>.md` following [human-report](../../human-report/SKILL.md) using a distinct `<slug>` per pull request or stack, with these sections in order (omit empty optional sections and add no extra sections). Describe only the net end result of loop changes in the main walkthrough, never intermediate edits or reverted attempts.

1. **Headline readiness and metrics strip (under `# <Short title>`).**
   - Open directly with 1 to 2 plain sentences stating whether the pull request or stack is ready to merge or halted early, what the loop resolved, the net loop file footprint (`+added`, `-deleted`, `~modified`) when tracked files changed, and any manual checks, blockers, or warnings needing attention. Do not wrap the summary in an alert box.
   - **Single pull request:** Follow immediately with a compact 1-row GitHub Flavored Markdown metrics table summarizing only applicable signals (`PR | Cycles | CI | Threads | Verify & QA`, adding `Docs` when docs changed).
   - **Stacked pull requests:** Follow with `## Pull requests`, containing one compact bottom-up GFM table (`Pull request | Order | Branches | Cycles | CI | Threads`) and one compact `flowchart LR` Mermaid diagram (at most 8 nodes) showing merge order and ready or blocked status.
2. **Visual overview (optional).** When loop fixes altered architecture, module boundaries, or control flow on a single pull request, add `## Architecture at a glance` or `## Flow at a glance` with one compact Mermaid diagram (at most 8 nodes). Omit when no code changed or for small fixes.
3. **Net loop changes (`## What changed`, optional).** Omit when the loop edited no tracked files.
   - Keep net code, config, test, and doc fixes visible rather than collapsed in `<details>`. Use short scannable bullets with clickable file links and any changed runnable usage or test commands, avoiding multi-clause prose paragraphs.
   - For 2 or more logical change areas (or layers in a stack), put each area on its own slide inside a four-backtick `carousel` block separated by `<!-- slide -->` comments (`### <N> / <Total>: <Area>`) when supported by the viewer, or separate `###` subsections otherwise. For a single area, use a flat bullet list directly under `## What changed`.
4. **Action items and watch-outs (`## Action items and watch-outs`, optional).** Include only when manual checks, remaining blockers, unconfirmed open threads, operational caveats, or high-impact follow-ups exist:
   - List deduplicated manual checks from loop fix runs and reviewer notes as a GFM task checklist (`- [ ]`).
   - Put halting blockers (naming the blocker, owner, and next step), unconfirmed author-last thread warnings, usage caveats, or notable non-blocking out-of-scope discoveries in a single `> [!WARNING]` callout. When a multi-PR stack halts across layers, add a compact `PR / Layer | Blocker | Owner | Next step` table directly above the callout.
5. **Optional `<details>` drill-downs (separated by `---`).** Include only non-empty blocks for secondary reference:
   - `<details><summary>Loop history (<N> cycles)</summary>` with one compact GFM table (`Cycle | Trigger | Resolution`, adding a leading `PR` column for stacks) covering CI fixes, review fixes, replied false positives or outdated threads, and metadata patches. Omit when green on cycle 1 with zero findings.
   - `<details><summary>Decisions and declined threads (<N>)</summary>` with one compact GFM table (`Item | Choice | Why`) when `decide` settled choices or dropped verified false positives.
   - `<details><summary>QA fixes applied (<N>)</summary>` summarizing concrete defects caught and fixed during loop QA passes.
   - `<details><summary>Minor QA notes (<N>)</summary>` listing unresolved `Worth a second look` QA hints from loop runs.
   - `<details><summary>Linked artifacts</summary>` with clickable links to `grilling_summary_<topic>.md`, investigation reports, QA reports, worker handoffs, and one-line cycle commit entries when commits were pushed during the loop.
