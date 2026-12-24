---
name: quality-assurance
description: Run a read-only black-box and internal quality assurance review.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and select lenses.** Identify the review scope and exact in-scope files or entrypoints using read-only commands. Select lenses independently unless the user requested specific lenses:
   - **Internal:** Dispatch when the scope affects runtime code, executable scripts (including repository or `.agents/` helper scripts), tests, CI, or config.
   - **Black-box:** Dispatch when the scope changes shipped end-user behavior (end-user CLI commands or flags, UI views or routes, HTTP contracts, or packaged binaries). Skip Black-box for internal repository or CI scripts, contributor workflow CLIs, developer test or workbench tools, and behavior-preserving internal refactors whose external contracts stay unchanged.
   - If neither matches (such as documentation-only changes, prose agent instructions, lockfile-only updates, pure formatting, pure renames, or trivial chores), skip QA (state the reason in chat on direct user invocation).
   - Create one output directory at `.scratch/qa/<timestamp>-<slug>/` (UTC `YYYY-MM-DDTHH-MM-SSZ`).
2. **Dispatch selected workers.** Assign non-overlapping read-only commands (never auto-formatting or file-mutating commands). When both lenses run, **Internal** owns the read-only verification suite exclusively and **Black-box** runs isolated behavioral probes without rebuilding shared outputs. Pass all scope inputs inline without writing context files:
   - **Black-box:** Dispatch with this prompt (excluding internal file paths, repository script paths, and ADRs):

     ```text
     Read .agents/skills/quality-assurance/references/black-box-testing.md and .agents/skills/quality-assurance/references/report-schema.md.
     Scope: <plain-language user-facing scope, public entrypoints, acceptance criteria>. Commands: <assigned E2E, UI, or binary commands>.
     Write the report to <out_dir>/black-box-testing.md.
     ```

   - **Internal:** Dispatch with this prompt:

     ```text
     Read .agents/skills/quality-assurance/references/internal-testing.md and .agents/skills/quality-assurance/references/report-schema.md.
     Scope: <scope mode, base ref or target paths, exact in-scope file list, issue or PR context>. Commands: <assigned check commands>.
     Write the report to <out_dir>/internal-testing.md.
     ```
3. **Synthesize and deliver.** Read the written lens report files, deduplicate findings under their primary owner, then read [`references/direct-report.md`](references/direct-report.md) and follow it.

## Notes

- Act as a thin coordinator running a read-only review without reading untouched blast-radius files in coordinator context.
- **Nested invocation:** Read the written lens reports and deduplicate findings (including any `Proven issues`) in step 3, then skip `references/direct-report.md` and chat delivery.
- Dispatch at most two workers and never split **Internal** into multiple workers.
