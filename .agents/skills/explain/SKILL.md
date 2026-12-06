---
name: explain
description: Explain a concept, codebase area, or question in a clear, human-first Markdown session artifact.
disable-model-invocation: true
---

# Explain

Create a clear, scannable GitHub Flavored Markdown (GFM) artifact in the session artifact directory that answers the user's question directly. Apply [the unslop rules](../unslop/SKILL.md) to all prose. Keep tracked repository files and git state unmodified.

## Workflow

1. **Ground the explanation.** Inspect only the codebase files, root documentation, git history, or primary external sources needed to answer the question accurately. Verify every claim, file path, symbol name, and behavior directly instead of assuming.

2. **Write the explanation artifact.** Write a GFM document in the session artifact directory designed for human reading:
   - **Lead with the answer.** Open with two to three plain sentences that answer the question or state the mental model directly. Skip a separate `Summary` heading when the opening paragraph already carries the takeaway.
   - **Use adaptive sections.** Add only the sections the topic needs (such as how it works, key steps, or trade-offs). Omit sections that add no new information or repeat the opening answer.
   - **Keep length and density tight.** Target 250 to 500 words for normal questions and stay under 700 words for broad architecture overviews. Keep config tables, raw JSON, command logs, and long lists out of the main prose, or tuck optional detail inside a collapsed `<details>` block.
   - **Use at most one small diagram when it helps.** Include a single Mermaid diagram (`flowchart TD`, `flowchart LR`, `sequenceDiagram`, `stateDiagram-v2`, or `classDiagram`) only when relationships or flow are clearer visually than in prose. Cap it at 8 nodes with short quoted 2 to 5 word plain labels, and keep CLI flags, file paths, and multi-sentence notes out of diagram nodes.
   - **Keep prose free of backtick soup.** Write concepts in plain English, mentioning a file path, command, or symbol inline only when the reader needs it to act or edit. Place three to six key clickable file links inside a collapsed `<details>` block labeled `Key files` at the end instead of listing every inspected file.

3. **Link the explanation in chat.** Share a clickable link to the artifact and a two to three sentence plain-English takeaway without repeating the artifact contents in chat.
