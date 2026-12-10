---
name: quality-assurance
description: Run a black-box and internal (gray + white) quality assurance review. Use when verifying runtime code, tests, CI or build configs, Engineering Docs, or Product Docs, auditing test quality, or running a QA workflow.
---

Read `TESTING.md`, `REVIEW.md`, `CODING_STANDARDS.md`, and `ARCHITECTURE.md` as required by each selected subagent.

Run a quality assurance review across black-box and internal (gray-box plus white-box) lenses while keeping tracked repository files untouched. Select subagents automatically from the in-scope changes by default, or run the exact set requested when the user asks for both lenses or a specific lens. Dispatch at most two subagents (**Black-box** and **Internal**), and never split **Internal** into multiple subagents.

## Coordinator workflow

### 1. Resolve scope, subagents, and context

Identify the review scope and exact in-scope files or entrypoints using read-only, non-interactive commands (diff against a base ref, working tree edits, target directory, or full repository, including existing tracked files on a clean checkout). Keep the coordinator thin and diff-scoped: do not read untouched blast-radius files or `references/` playbooks in coordinator context unless running lenses sequentially.

Select subagents and execution mode automatically from the in-scope files unless the user explicitly requested specific lenses:

- **Skip QA:** When the scope contains only agent instructions, pure formatting, pure renames, or trivial chores with no runtime, CI/config, Engineering Docs, or Product Docs impact, skip QA, state the skip reason in chat, and stop.
- **Engineering Docs or CI/config only:** Select **Internal** only in **fast static mode** (skip unit/integration suites, coverage, and mutation testing).
- **Product Docs only:** Select **Black-box** (outside-in usability audit) and **Internal** in **fast static mode** (factual cross-check against live code, links, and navigation).
- **Runtime code or tests:** Select **Internal** in **full mode** (seams, contracts, security, blast-radius discovery, missing-failure-mode audit, test/branch/comment quality, coverage, and plan-first mutation testing), plus **Black-box** whenever user-facing CLI commands or flags, UI views or routes, external HTTP contracts, packaged binary behavior, or Product Docs are affected.

Choose one output directory such as `.scratch/qa/<timestamp>-<slug>/` using UTC `YYYY-MM-DDTHH-MM-SSZ` and a kebab-case slug, or an isolated OS temporary directory when `.scratch/` is not used.

- For **Internal** (when selected), write `<out_dir>/context.md` with the review scope mode, execution mode (`full` or `fast static`), base ref (when diff- or working-tree-scoped), `git status -s -uall`, exact in-scope file list (for diff or working-tree reviews: `git diff --name-status <base-ref>` plus untracked files enumerated individually via `git ls-files --others --exclude-standard`; for directory or full-repository reviews: the enumerated tracked and untracked files under the target scope), issue or PR context, and relevant `GLOSSARY.md` terms and `ARCHITECTURE.md` ADRs.
- For **Black-box** (when selected), write a separate `<out_dir>/black-box-context.md` containing only plain-language in-scope user-facing behavior or Product Docs pages (changed or existing), public entrypoints (CLI commands, UI routes, HTTP endpoints), acceptance criteria, and E2E, UI, or binary test commands. Exclude internal source paths, build configs, test file internals, and ADR references.

### 2. Dispatch selected subagents

Assign non-overlapping commands and files by lens so shared artifact-mutating steps (such as full coverage or binary builds) have one owner:

| Lens          | Playbook                                                           | Assigned inputs and report path                                                                                                                                                                               |
| :------------ | :----------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Black-box** | [references/black-box-testing.md](references/black-box-testing.md) | `black-box-context.md`, public entrypoints, Product Docs usability scope, and E2E, UI, or binary commands; writes `<out_dir>/black-box-testing.md`                                                            |
| **Internal**  | [references/internal-testing.md](references/internal-testing.md)   | `context.md`, execution mode (`full` or `fast static`), seams, blast-radius discovery, failure-mode audit, unit/integration/coverage/mutation checks, and docs review; writes `<out_dir>/internal-testing.md` |

Launch selected subagents in parallel (or run each selected playbook sequentially if parallel delegation is unavailable). Pass each subagent [the shared protocol](references/subagent-protocol.md), its playbook, its assigned context file, target scope, execution mode, owned commands, and exact target report path `<out_dir>/<lens>-testing.md`. Wait for all selected subagents to finish, verify every expected `<out_dir>/<lens>-testing.md` file exists, and run any sequential post-coverage binary smoke check after parallel runs complete.

### 3. Synthesize and report in chat

Read all subagent handoffs and written reports in parallel, and deduplicate findings across subagents under their primary owner. Do not write a separate combined summary file on disk.

Reply in chat with a clean, scannable combined dashboard:

- **Overall verdict:** `Pass`, `Pass with notes`, or `Action required`.
- **Scorecard table:** One row per subagent that ran (`Lens`, `Verdict`, `Checks`, `Proven issues`, `Second-look hints`).
- **Proven issues:** Deduplicated list of confirmed defects, UX error defects, doc/config contradictions, blast-radius omissions, missing failure-mode guards, missing tests, surviving mutants, or standards violations (omit if none).
- **Worth a second look:** Combined list of strictly subjective design, readability, or style doubts worth human review (omit if none).
- **Human checks needed:** Copy-pasteable manual checks when automated checks cannot verify sensory or credentialed behavior (omit completely when automated checks verified everything).
- **Reports:** Links to all written `<out_dir>/<lens>-testing.md` files.
