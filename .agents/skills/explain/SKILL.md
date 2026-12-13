---
name: explain
description: Explain a concept, codebase area, or question in a clear, human-first Markdown session artifact.
disable-model-invocation: true
---

# Explain

Create `explain_<topic>.md` following [human-report](../human-report/SKILL.md) to answer the user's question directly. Keep tracked repository files and git state unmodified.

## Workflow

1. **Ground the explanation.** Inspect only the codebase files, root documentation, git history, or primary external sources needed to answer the question accurately. Verify every claim, file path, symbol name, and behavior directly instead of assuming.
2. **Write the explanation.** Add only adaptive sections the topic needs (such as how it works, key steps, or trade-offs), skipping a separate `Summary` heading when the opening paragraph carries the takeaway. Target 250 to 500 words for normal questions and stay under 700 words for broad architecture overviews, with 3 to 6 key links inside the end drawer labeled `Key files`.
