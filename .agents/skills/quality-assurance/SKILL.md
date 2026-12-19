---
name: quality-assurance
description: Run a read-only black-box and internal quality assurance review.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and select lenses.** Identify the review scope and exact in-scope files or entrypoints using read-only commands. Select lenses independently unless the user requested specific lenses:
   - **Internal:** Dispatch when the scope affects runtime code, tests, CI, config, Engineering Docs, or Product Docs.
   - **Black-box:** Dispatch when the scope affects user-facing behavior (CLI commands or flags, UI views or routes, HTTP contracts, packaged binaries) or Product Docs.
   - If neither matches (such as agent instructions, pure formatting, pure renames, or trivial chores), skip QA and report the reason (in chat on direct invocation, or to the calling skill when nested).
   - Create one output directory at `.scratch/qa/<timestamp>-<slug>/` (UTC `YYYY-MM-DDTHH-MM-SSZ`).
2. **Dispatch selected subagents.** Follow [worker](../worker/SKILL.md). Assign non-overlapping read-only commands (never auto-formatting or file-mutating commands). When both lenses run, **Internal** owns the read-only verification suite exclusively and **Black-box** runs isolated behavioral probes without rebuilding shared outputs. Pass all scope inputs inline without writing context files:
   - **Black-box:** Dispatch with this prompt (excluding internal paths and ADRs):

     ```text
     Read .agents/skills/quality-assurance/references/black-box-testing.md and .agents/skills/quality-assurance/references/report-schema.md.
     Scope: <plain-language user-facing scope, public entrypoints, acceptance criteria>. Commands: <assigned E2E, UI, or binary commands>.
     Write the report to <out_dir>/black-box-testing.md.
     Return ONLY the exact written report file path with status in the file header. No inline summary.
     ```

   - **Internal:** Dispatch with this prompt:

     ```text
     Read .agents/skills/quality-assurance/references/internal-testing.md and .agents/skills/quality-assurance/references/report-schema.md.
     Scope: <scope mode, base ref or target paths, exact in-scope file list, issue or PR context>. Commands: <assigned check commands>.
     Write the report to <out_dir>/internal-testing.md.
     Return ONLY the exact written report file path with status in the file header. No inline summary.
     ```
3. **Synthesize and deliver.** Read the written lens report files, deduplicate findings under their primary owner, then read [`references/direct-report.md`](references/direct-report.md) and follow it.

## Notes

- Act as a thin coordinator running a read-only review without reading untouched blast-radius files in coordinator context.
- **Nested invocation:** Skip step 3 report delivery and return the `<out_dir>/<lens>-testing.md` paths and deduplicated findings (including any `Proven issues`) to the calling skill.
- Dispatch at most two subagents and never split **Internal** into multiple subagents.
