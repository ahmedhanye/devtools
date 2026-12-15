---
name: writing-docs
description: "Write, structure, and update Engineering Docs and Product Docs. Use when writing or syncing contributor guides, architecture, standards, testing, review, security, or end-user product documentation."
---

- **Track selection.** Load only the matching track reference before drafting, and keep `references/engineering-docs.md` and `references/product-docs.md` strictly separated so contributor internals never leak into Product Docs:
  - **Engineering Docs** (contributor guides across root `*.md`, `docs/**`, and READMEs): Read [`references/engineering-docs.md`](references/engineering-docs.md).
  - **Product Docs** (end-user pages and navigation manifests): Read [`references/product-docs.md`](references/product-docs.md).
- **Shared authoring rules.**
  - **Lead with a summary.** Open every page or guide with one or two sentences stating what it covers and when it applies.
  - **Verify facts against live code first.** Read live source files, manifests, configs, and CLI `--help` output before writing; ban volatile literals (patch versions, hardcoded check counts, terminal directory trees).
  - **Keep one source of truth.** Record each contract, table, diagram, or procedure in one canonical file and link to it elsewhere.
  - **Use canonical domain language.** Reuse exact terms from `GLOSSARY.md` (and replace `_Avoid_` synonyms); keep Title Case for canonical `GLOSSARY.md` terms and proper nouns only.
  - **Maintain link and anchor hygiene.** Update every incoming link, `#heading` anchor, and navigation manifest entry when renaming, splitting, moving, or deleting pages or headings.
- **Visuals and structured data.**
  - Put CLI commands, flags, env vars, folder responsibilities, status codes, schemas, and commit matrices in Markdown tables instead of prose lists.
  - Use language-tagged fenced code blocks, task lists (`- [ ]`, `- [x]`), relative or route links with `#heading` anchors, footnotes for secondary citations, `<details>` only for optional reference details, and GFM alerts sparingly (never nested or stacked).
  - Use Mermaid (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`) capped at 10 nodes with quoted labels containing special characters (`()`, `[]`, `/`, `:`), and never duplicate the same diagram across two files.
- **Docs verification.**
  - Verify every fact, CLI flag, default, script, path, symbol, link, and `#heading` anchor against live files.
  - Run the docs linter, Markdown formatter, and docs site build (when Product Docs changed) from project manifests until all exit `0`.
