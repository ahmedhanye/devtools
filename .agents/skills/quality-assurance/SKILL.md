---
name: quality-assurance
description: Run a black-box and internal quality assurance review.
disable-model-invocation: true
---

Read `TESTING.md`, `REVIEW.md`, `CODING_STANDARDS.md`, and `ARCHITECTURE.md` as required by each selected subagent.

Run a read-only quality assurance review across **Black-box** and **Internal** lenses. Select subagents automatically from in-scope changes by default, or run the exact lenses requested by the user. Dispatch at most two subagents, and never split **Internal** into multiple subagents.

## Coordinator workflow

### 1. Resolve scope and select lenses

Identify the review scope and exact in-scope files or entrypoints using read-only commands. Keep the coordinator thin: leave untouched blast-radius files and `references/` playbooks unread in coordinator context.

Select lenses independently from the in-scope files unless the user requested specific lenses:

- **Internal.** Dispatch when the scope affects runtime code, tests, CI, config, Engineering Docs, or Product Docs.
- **Black-box.** Dispatch when the scope affects user-facing behavior (CLI commands or flags, UI views or routes, HTTP contracts, packaged binaries) or Product Docs.

If neither condition matches, such as agent instructions, pure formatting, pure renames, or trivial chores, skip QA, state the reason in chat, and stop.

Create one output directory at `.scratch/qa/<timestamp>-<slug>/` following [agent-notes](../agent-notes/SKILL.md) using a kebab-case slug.

### 2. Dispatch selected subagents

Assign non-overlapping read-only commands so shared artifact-mutating steps such as coverage or binary builds have one owner. Always assign read-only verification (never auto-formatting or file-mutating commands). When both lenses run, **Internal** owns the read-only verification suite exclusively and **Black-box** runs isolated behavioral probes without rebuilding shared outputs. Pass all scope inputs inline in each subagent's launch prompt without writing context files on disk:

| Lens          | Playbook                                                           | Inline handoff and report path                                                                                                                                                                  |
| :------------ | :----------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Black-box** | [references/black-box-testing.md](references/black-box-testing.md) | Plain-language user-facing scope, public entrypoints, acceptance criteria, and assigned E2E, UI, or binary commands, excluding internal paths and ADRs; writes `<out_dir>/black-box-testing.md` |
| **Internal**  | [references/internal-testing.md](references/internal-testing.md)   | Scope mode, base ref or target paths, exact in-scope file list, issue or PR context, and assigned check commands; writes `<out_dir>/internal-testing.md`                                        |

Launch each selected subagent with its playbook, [`references/report-schema.md`](references/report-schema.md), inline handoff, and target report path `<out_dir>/<lens>-testing.md`. Confirm every expected report file exists before synthesizing.

### 3. Synthesize and deliver

Read the written report files and deduplicate findings under their primary owner.

- **Direct invocation.** Write `qa_<slug>.md` following [human-report](../human-report/SKILL.md) with:
  - **Overall verdict.** `Pass`, `Pass with notes`, or `Action required`.
  - **Scorecard table.** One row per lens that ran (`Lens`, `Verdict`, `Checks`, `Proven issues`, `Second-look hints`).
  - **Proven issues (optional).** Deduplicated confirmed defects and gaps.
  - **Human checks needed (optional).** Copy-pasteable `- [ ]` manual verification checklist (UI, visual, accessibility, or smoke checks automated tools cannot verify).
  - **FYI / deferred (optional).** Collapsed `<details>` block containing `Worth a second look` hints and links to every `<out_dir>/<lens>-testing.md` file.
  - Post only a compact verdict-first scorecard in chat (12 lines or fewer) plus a clickable link to `qa_<slug>.md`.
- **Nested invocation (`implement` or `guided-ship`).** Skip `qa_<slug>.md` and chat output, and return the `<out_dir>/<lens>-testing.md` paths alongside deduplicated `Proven issues`, `Worth a second look` hints, and `- [ ]` manual checks to the calling workflow skill.
