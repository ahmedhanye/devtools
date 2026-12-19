---
name: research
description: Gather neutral sourced facts from external primary sources and the codebase in a single background subagent. Use when researching packages, docs, APIs, known issues, or codebase facts.
---

## Workflow

1. **Dispatch one subagent immediately.** Follow [worker](../worker/SKILL.md) before running any main-session searches, and dispatch one background subagent with this prompt:

   ```text
   Read .agents/skills/research/references/playbook.md and research <scoped topic>.
   Write the report to .scratch/research/<topic>.md.
   Return ONLY the exact written report file path with status in the file header. No inline summary.
   ```

2. **Run inline inside a subagent.** When already inside a subagent (or during inline fallback per `worker`), read [`references/playbook.md`](references/playbook.md) and follow it directly.
3. **Deliver on direct user invocation.** Read only the top metadata and `Summary:` header from `.scratch/research/<topic>.md` and reply concisely in chat with a clickable link to the file.

## Notes

- Gather neutral, sourced facts only, without root-cause diagnosis, recommendations, or tracked file edits.
