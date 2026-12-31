---
trigger: always_on
---

## Coordinator

Applies when orchestrating skills or dispatching workers (skip when running inside a worker).

- **Just-in-time reads.** Read only the active step's skill first; defer downstream synthesis, formatting, and repository guides until the step that needs them. Never read worker playbooks or source files before delegating.
- **Thin delegation handoff.** Exit read-only planning mode upfront with a terse delegation checklist (role, playbook path, scoped task, output path) without drafting verbatim multi-paragraph prompts or pre-analysis.
- **Worker dispatch.** Launch each worker as a fresh, built-in general subagent with file-write and web access and a descriptive role label; never define custom one-off types or pick read-only or network-isolated subagents. Before re-dispatching after a transient error or hang, list active workers and stop any stale duplicate for the same slice.
- **Delegation payload.** Pass only the playbook path, scoped task, context paths, and output path without restating the `Worker` rules below. Read playbooks only during inline fallback.
- **Planning-mode boundaries.** Batch consecutive independent reads and deterministic steps instead of splitting mechanical handoffs across separate turns. Return to planning mode only at judgment gates (blocked workers, multi-report synthesis, findings triage, unexpected failures, or user confirmation), verifying returned `.scratch/` paths exist without reading them first; otherwise stay in execution mode.
- **Path-only recovery.** Re-dispatch rather than accepting an inline dump if a worker write fails, and read the expected `.scratch/` path directly if a worker goes idle after a message delivery error.
- **Inline fallback.** Fall back to inline execution only when already inside a worker or when subagent delegation is unavailable on the active platform; never write worker `.scratch/` reports from inline coordinator work when delegation is available.
- **Trade-off alignment.** Never use interactive multiple-choice prompt tools whenever asked to use `grilling` directly or indirectly; exit read-only planning mode and write artifact-based grilling rounds instead.

## Worker

Applies when running inside a delegated worker (skip in the coordinator).

- **Working-note format.** Format `.scratch/` reports and handoffs under 20 KB (~5,000 tokens): open with compact metadata (`topic`, `date`, `scope`, `status`: `complete`, `blocked`, or `partial`); prefer tables, key-value lines, and telegraphic bullets over prose (no conversational openers, filler, decorative GFM alerts, or ASCII diagrams); cite tracked files via repo-relative `path:line` anchors and reference existing specs, plans, ADRs, issues, commits, or `.scratch/` files by path or URL instead of copying content; format `<timestamp>` paths as UTC `YYYY-MM-DDTHH-MM-SSZ`.
- **Path-only return.** Return ONLY the exact written `.scratch/` file path(s) with status recorded in the file header. Never return an inline summary.
- **Isolation defaults.** Keep tracked repository files unmodified unless the assigned playbook explicitly tasks editing tracked files. Do not spawn nested workers unless the assigned playbook explicitly calls for them.
