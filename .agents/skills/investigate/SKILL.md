---
name: investigate
description: Investigate a bug, anomaly, or claim in one subagent and write an evidence-backed root-cause report without proposing solutions.
disable-model-invocation: true
---

## Workflow

1. **Dispatch one subagent immediately.** Exit read-only planning mode upfront without reading implementation source files or running main-session debugging, and dispatch a single fresh, write-capable background subagent with this prompt:

   ```text
   Read .agents/skills/investigate/references/playbook.md and investigate <question, symptoms, or claims>.
   Write the report to .scratch/investigate/<topic>.md.
   ```

2. **Execute inline only as fallback.** When delegation is unavailable, read [`references/playbook.md`](references/playbook.md) and run its method directly.
3. **Deliver on direct user invocation.** Read `.scratch/investigate/<topic>.md` and reply concisely in chat with confirmed findings or refuted premises plus clickable links to `.scratch/investigate/<topic>.md` and any linked `.scratch/research/` files.

## Notes

- Prove what is wrong or true with direct evidence without proposing fixes, workarounds, or solutions.
- Keep tracked repository files and git state unmodified.
