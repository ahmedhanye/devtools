---
name: writing-docs
description: "Write, structure, and update Engineering Docs and Product Docs. Use when writing, editing, restructuring, or syncing contributor guides, architecture, standards, testing, review, security, or end-user product documentation, including doc updates after code, CI, or workflow changes."
---

# Writing documentation

Authoring guide for both **Engineering Docs** (contributor guides across root `*.md`, `docs/**`, and package or app READMEs) and **Product Docs** (end-user documentation pages and navigation manifests).

## Choose the documentation track

Load the track reference that matches the files you are editing:

| Track                | Audience                          | Reference                                                        |
| :------------------- | :-------------------------------- | :--------------------------------------------------------------- |
| **Engineering Docs** | Contributors and coding agents    | [references/engineering-docs.md](references/engineering-docs.md) |
| **Product Docs**     | End users and external tool users | [references/product-docs.md](references/product-docs.md)         |

## Shared authoring rules

- **Lead with a summary.** Open every page or guide with one or two sentences stating what it covers and when it applies.
- **Verify facts against live code first.** Read live source files, manifests, configs, and CLI `--help` output before writing or updating claims. Ban volatile literals that silently rot, such as patch version strings, hardcoded CI check counts, terminal directory listings, or file-by-file ASCII trees.
- **Keep one source of truth.** Record each contract, table, diagram, or procedure in one canonical file and link to it elsewhere instead of duplicating prose across pages.
- **Use canonical domain language.** Reuse exact terms from `GLOSSARY.md` and replace synonyms listed under `_Avoid_`. Reserve Title Case for canonical `GLOSSARY.md` terms and proper nouns; write general implementation patterns in lowercase prose.
- **Maintain link and anchor hygiene.** When creating, renaming, splitting, merging, or deleting any page or heading, update every incoming link, `#heading` anchor, and navigation manifest entry.

## Visuals and formatting

- **Format structured data in tables.** Put CLI commands, flags, environment variables, folder responsibilities, status codes, schemas, and commit matrices in Markdown tables instead of prose lists.
- **Use GitHub Flavored Markdown features purposefully.** Use language-tagged fenced code blocks, task lists (`- [ ]`, `- [x]`) for checklists, relative or route links with `#heading` anchors, footnotes for secondary citations, and collapsible `<details>` sections only for optional reference details while keeping required rules visible inline. Use callouts or GitHub Alerts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`) sparingly, never nested or stacked consecutively.
- **Express flows in Mermaid.** Use `flowchart` for topology and decisions, `sequenceDiagram` for protocols and lifecycles, and `stateDiagram-v2` for state machines. Keep diagrams readable (~10 to 12 nodes maximum), quote labels containing special characters (`()`, `[]`, `/`, `:`), and never duplicate the same diagram across two files.

## Verification

Before finishing any documentation edit, confirm all of the following:

1. Every documented fact, CLI flag, default, script name, file path, symbol, internal link, and `#heading` anchor is verified against live files in the repository.
2. Engineering Docs pass [`/unslop`](../unslop/SKILL.md) and contain zero agent-harness leakage or orphan documents under `docs/**`.
3. Product Docs keep navigation manifests synchronized, include required user prerequisites (such as `PATH` activation or external runtime requirements), and have balanced code fences with zero leaked machine paths.
4. The repository's docs linter (`lint:docs`), Markdown formatter, and docs site build (when Product Docs changed) exit `0`.
