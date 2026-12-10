---
name: qa
description: Run a black-box, gray-box, and white-box quality assurance review. Use when verifying code changes or a repository across all three boxes or a requested subset, auditing test quality, or running a QA workflow.
---

Read `TESTING.md`, `REVIEW.md`, `CODING_STANDARDS.md`, and `ARCHITECTURE.md` as required by each selected box.

Run a quality assurance review across black-box, gray-box, and white-box domains while keeping tracked repository files untouched. Select boxes automatically from the in-scope changes by default, or run the exact set requested when the user asks for all boxes or specific boxes.

## Coordinator workflow

### 1. Resolve scope, boxes, and context

Identify the review scope and exact in-scope files or entrypoints using read-only, non-interactive commands (diff against a base ref, working tree edits, target directory, or full repository, including existing tracked files on a clean checkout).

Select boxes automatically from the in-scope files unless the user explicitly requested all boxes or specific boxes:

- **Skip QA:** When the scope contains only non-runtime files (documentation, agent instructions, formatting, pure renames, or trivial chores with no runtime behavior changes), skip QA, state the skip reason in chat, and stop.
- **Black-box:** Select when user-facing CLI commands or flags, UI views or routes, external HTTP contracts, or packaged binary behavior are in scope.
- **Gray-box:** Select when module seams, public package APIs, transport routes, persistence or migrations, security guards, or integration tests are in scope.
- **White-box:** Select when non-exempt production logic, branching, parsers, algorithms, or unit, E2E, or UI story test files are in scope.

Choose one output directory such as `.scratch/qa/<timestamp>-<slug>/` using UTC `YYYY-MM-DDTHH-MM-SSZ` and a kebab-case slug, or an isolated OS temporary directory when `.scratch/` is not used.

- For **Gray-box** and **White-box** (when selected), write `<out_dir>/context.md` with the review scope mode, base ref (when diff- or working-tree-scoped), `git status -s -uall`, exact in-scope file list (for diff or working-tree reviews: `git diff --name-status <base-ref>` plus untracked files enumerated individually via `git ls-files --others --exclude-standard`; for directory or full-repository reviews: the enumerated tracked and untracked files under the target scope), issue or PR context, and relevant `GLOSSARY.md` terms and `ARCHITECTURE.md` ADRs.
- For **Black-box** (when selected), write a separate `<out_dir>/black-box-context.md` containing only plain-language in-scope user-facing behavior (changed or existing), public entrypoints (CLI commands, UI routes, HTTP endpoints), acceptance criteria, and E2E, UI, or binary test commands. Exclude internal source paths, build configs, test file internals, and ADR references.

### 2. Dispatch selected box subagents

Assign non-overlapping commands and files by lens so shared artifact-mutating steps (such as full coverage or binary builds) have one owner, and keep `references/` playbooks unread by the coordinator unless running boxes sequentially:

| Box           | Playbook                                                           | Assigned inputs and report path                                                                                                                                     |
| :------------ | :----------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Black-box** | [references/black-box-testing.md](references/black-box-testing.md) | `black-box-context.md`, public entrypoints, and E2E, UI, or binary commands; writes `<out_dir>/black-box-testing.md`                                                |
| **Gray-box**  | [references/gray-box-testing.md](references/gray-box-testing.md)   | `context.md`, integration test files, module seams, wire contracts, architecture, and security checks; writes `<out_dir>/gray-box-testing.md`                       |
| **White-box** | [references/white-box-testing.md](references/white-box-testing.md) | `context.md`, non-exempt source files, unit, E2E, and UI story test files, coverage, static analyzers, and mutation runner; writes `<out_dir>/white-box-testing.md` |

Launch selected subagents in parallel (or run each selected playbook sequentially if parallel delegation is unavailable). Pass each subagent [the shared protocol](references/subagent-protocol.md), its box playbook, its assigned context file, target scope, owned commands, and exact target report path `<out_dir>/<box>-testing.md`. Wait for all selected subagents to finish, verify every expected `<out_dir>/<box>-testing.md` file exists, and run any sequential post-coverage binary smoke check after parallel runs complete.

### 3. Synthesize and report in chat

Read all subagent handoffs and written reports in parallel, and deduplicate findings across boxes under their primary owner. Do not write a separate combined summary file on disk.

Reply in chat with a clean, scannable combined dashboard:

- **Overall verdict:** `Pass`, `Pass with notes`, or `Action required`.
- **Scorecard table:** One row per box that ran (`Box`, `Verdict`, `Checks`, `Proven issues`, `Second-look hints`).
- **Proven issues:** Deduplicated list of confirmed defects, missing tests, surviving mutants, or standards violations (omit if none).
- **Worth a second look:** Combined list of suspicious logic, comment mismatches, brittle tests, or UX/contract hints worth human review (omit if none).
- **Human checks needed:** Copy-pasteable manual checks when automated checks cannot verify sensory or credentialed behavior (omit completely when automated checks verified everything).
- **Reports:** Links to all written `<out_dir>/<box>-testing.md` files.
