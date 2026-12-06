# Retro analysis rubric

Use this rubric when mining extracted thread batches, filtering candidate findings against current repository truth, and writing `.scratch/retro/<run-id>/report.md`.

## Five analysis dimensions

1. **Agent speed and quality.** Look for wrong approaches, recovered mistakes (the agent went down a wrong path before self-correcting), retry clusters, missed existing helpers or conventions, stale command recipes, and late discovery of project rules. Also check `Top Normalized Error Clusters` in `summary.md` for recurring CLI or script failures across all matched threads and subagents.
2. **Token waste.** Measure fresh input tokens, cache-hit rates, same-model `[CACHE_DROP]` events, `[REREAD]` loops without edits, `unused_reads`, `[BIG]` tool outputs, `[PLAN_BOUNCE]` cycles, and `[SUBAGENT]` token overhead relative to value delivered.
3. **Workflow improvements.** Identify missing non-interactive flags, slow multi-step manual probes that belong in one script, missing lint or type or hook checks, and inaccurate or duplicated instructions in root docs or skills.
4. **New skill candidates.** Scan `prompts.tsv` across all matched threads to cluster semantically similar multi-step user requests that recur across three or more sessions, and flag existing skills that failed to trigger (missed triggers or manual re-explanation).
5. **Human bad habits.** Look for `[CORRECTION]` openers, repeated prompts, late constraints that invalidate earlier work, mixing unrelated tasks into one long conversation instead of starting fresh, under-specified opening prompts, and bypassing existing slash commands.

## Worker digest format (map step)

When analyzing a batch file (`batches/batch_NN.md`) in a fresh lightweight subagent, inspect both timeline `[ERR]` lines and header `[SUBAGENT_ERR]` lines, and return at most 1,200 tokens using this compact format:

```markdown
### Batch <N> digest

- `<conv_id[:8]>` `L<line>` | Dimension: <1..5> | Signal: <err|reread|cache_drop|slow|skill_gap|habit> | Cost: <tokens or turns> | Cause: <1-sentence concrete root cause> | Candidate fix: <1-sentence target>
```

Keep one bullet per distinct issue. Omit passing steps and normal red-green test-driven development cycles.

## Pre-report filtering gate

Before writing `.scratch/retro/<run-id>/report.md` or opening Grilling Round 1, verify every candidate repository finding against live repository truth:

- Current files and directories
- Recent `git log -n 20 --oneline` history
- Current CI or local check output
- Live CLI `--help` output

Drop any finding that is already fixed, obsolete, or normal red-green test-driven development churn. Never carry resolved issues into `report.md` or Grilling.

## Anti-bloat routing ladder

Route each verified, unresolved finding to the lowest-cost fix in this order:

1. **Delete or narrow instructions.** Remove obsolete rules, vague pointers, or broad always-loaded prose that triggers unnecessary file reads.
2. **Automate deterministically.** Fix broken scripts, sharpen CLI `--help` and error text, replace repeated multi-step probes with one script, or add a lint, type, hook, or CI check.
3. **Tighten or add skills.** Fix broken skill recipes, tune missed trigger descriptions, or propose a new skill only when `prompts.tsv` shows a recurring multi-step workflow.
4. **Repair context pointers.** Fix dead links and add concise navigation pointers at root entry docs instead of duplicating policy text.
5. **Update canonical docs.** Fix stale commands once at their canonical doc.

Keep personal-only habit feedback inside the private coaching section of `report.md`. Escalate a human habit to a repository fix proposal only when it exposes a shared workflow problem, such as a confusing skill trigger or unclear command entry point.

## Report layout (`.scratch/retro/<run-id>/report.md`)

Write `report.md` with these sections:

1. **Token and friction dashboard.** Corpus totals from `summary.md` (matched root threads, rolled-up subagents, fresh input vs. cache-read tokens, cache-hit percentage, top wasted reads, plan-bounce counts).
2. **Verified findings by dimension.** Unresolved findings across dimensions 1 through 4, each citing `conv_id`, `L<line>`, verified repository file or command, and routed fix target.
3. **Human habit coaching (private).** Candid observations from dimension 5 with concrete prompting or context-hygiene habits to adjust.
4. **Traceability.** Compact list of inspected session IDs and `L<line>` pointers.
