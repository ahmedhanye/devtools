---
name: investigate
description: Investigate a bug, anomaly, or claim in one subagent and write an evidence-backed root-cause report without proposing solutions.
disable-model-invocation: true
---

## Workflow

1. **Dispatch one subagent immediately.** Follow [worker](../worker/SKILL.md) without reading implementation source files or running main-session debugging, and dispatch one background subagent with this prompt:

   ```text
   Read .agents/skills/investigate/references/playbook.md and investigate <question, symptoms, or claims>.
   Write the report to .scratch/investigate/<topic>.md.
   Return ONLY the exact written report file path with status in the file header. No inline summary.
   ```

2. **Deliver on direct user invocation.** Read `.scratch/investigate/<topic>.md` and reply concisely in chat with confirmed findings or refuted premises plus clickable links to `.scratch/investigate/<topic>.md` and any linked `.scratch/research/` files.

## Notes

- Prove what is wrong or true with direct evidence without proposing fixes, workarounds, or solutions.
- Keep tracked repository files and git state unmodified.
