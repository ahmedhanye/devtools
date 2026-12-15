---
name: research
description: Gather neutral sourced facts from external primary sources and the codebase in a single background subagent. Use when researching packages, docs, APIs, known issues, or codebase facts.
---

## Workflow

1. **Dispatch one subagent immediately.** Before running any main-session searches, dispatch a single fresh, write-capable background subagent with this prompt:

   ```text
   Read .agents/skills/research/references/playbook.md and research <scoped topic>.
   Write the report to .scratch/research/<topic>.md.
   ```

2. **Execute inline only as fallback.** When already inside a subagent or when delegation is unavailable, read [`references/playbook.md`](references/playbook.md) and follow it directly.
3. **Deliver on direct user invocation.** Read only the top metadata and `Summary:` header from `.scratch/research/<topic>.md` and reply concisely in chat with a clickable link to the file.

## Notes

- Gather neutral, sourced facts only, without root-cause diagnosis, recommendations, or tracked file edits.
