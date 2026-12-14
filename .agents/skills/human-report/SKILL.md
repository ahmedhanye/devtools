---
name: human-report
description: Format human-facing Markdown session artifacts for fast scanning, visual clarity, and concise chat delivery.
disable-model-invocation: true
---

# Human report

Format any Markdown artifact written for a human reader so it is fast to scan, clear, and free of noise. Apply [unslop](../unslop/SKILL.md) to all prose.

## Storage and naming

- **Read-only mode handoff.** Writing the session artifact is write work: unless the invoking skill is listed under `Chat-only fast paths`, transition out of read-only planning mode upfront with a scoped handoff that writes only the session artifact while keeping tracked repository files untouched, even for explanations, reviews, or side threads such as `/btw`. Only if the active runtime mode prevents exiting read-only mode, answer inline with an explicit note stating the session artifact could not be written in that mode instead of silently skipping it.
- Write to the platform's native session artifact directory using `<skill>_<slug>.md` (or `<topic>.md` when invoked directly).
- Keep repository files and `.scratch/` working notes out of the artifact body except as links.

## Structure and scannability

- **Lead with the verdict.** Open with the headline verdict, answer, or decision gate in 2 to 3 plain sentences.
- **Length and item caps.** Target 700 words or fewer and at most 7 items per table or section. Link deeper lists in `.scratch/` or defer overflow to a follow-up round.
- **Action line and recommendation marker.** Use `**Next:** <single reply or command>` for the action the reader must take, and plain `**Recommended:** <choice>` when proposing a default.
- **Keep only useful sections.** Include only sections that add new value and omit empty optional sections.
- **Keep lines short.** Split dense paragraphs and bullets instead of writing walls of text over 400 characters. State each piece of metadata once rather than repeating it across headers, tables, and prose.

## Visuals and GFM

- **Tables.** Use compact GFM tables for comparisons, statuses, and inventories.
- **Alerts.** Use GFM alerts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`) sparingly for real warnings or decision callouts, never nested or stacked consecutively.
- **Diagrams.** Include at most one compact Mermaid diagram (`flowchart TD`, `flowchart LR`, `sequenceDiagram`, `stateDiagram-v2`, or `classDiagram`) only when visual flow beats prose. Cap it at 8 nodes with short quoted 2 to 5 word plain labels. Keep CLI flags, file paths, code symbols, HTML tags, and multi-sentence notes out of diagram nodes, and never fall back to ASCII boxes.

## Raw detail and noise boundary

- Keep raw code dumps, full diffs, terminal traces, JSON payloads, and long file lists out of main prose.
- Write concepts in plain English free of backtick soup, naming paths or symbols inline only when the reader must act on them.
- Put optional proof or key clickable file links inside at most one collapsed `<details>` block at the end, and link `.scratch/` files when deep evidence already exists there.

## Chat delivery

After writing the artifact, post only a clickable link and 1 to 2 plain sentences stating the headline verdict or next action. Never restate tables, bullets, questions, or options from the artifact in chat.

## Declared exceptions

- **`grilling`.** Keeps `❓` and `➡️` visual markers on question headings and recommendation callouts.
- **`teach`.** Uses multiple progressive-reveal `<details>` blocks (drills and sources) and persistent `.scratch/teach/` storage with `file://` links.
- **`expert-eye`.** Keeps 1 top-level overview Mermaid diagram visible and places per-candidate Before/After diagrams inside `<details>`.
- **Chat-only fast paths.** `ask`, direct `research`, direct `investigate`, `pull-request` metadata-only updates, and `pr-loop` halts reply directly in chat with a verdict-first summary (at most 3 sentences or 12 lines plus at most 1 compact table and any report link).
