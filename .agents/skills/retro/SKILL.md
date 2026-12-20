---
name: retro
description: Conduct a retrospective on targeted sessions to improve agent speed, cut token waste, refine workflows, spot new skill candidates, and coach human habits.
disable-model-invocation: true
---

## Workflow

1. **Gate scope.** Require a target session, branch, PR, or time window from the user; if missing, stop and ask before proceeding.
2. **Dispatch the retro worker.** Dispatch one background worker with this prompt, passing any user notes as additive leads that never narrow the retrospective scope:

   ```text
   Read .agents/skills/retro/references/playbook.md and run a full five-dimension retrospective for <target sessions, branch, PR, or time window>.
   Additive user notes: <user notes or none>.
   Write the report to .scratch/retro/<timestamp>-<slug>/report.md.
   ```

3. **Decide verified fixes.** Read the returned `report.md` (if the header reports `status: blocked` due to no matching sessions or an extraction error, report that message and stop), then read and run [`decide`](../decide/SKILL.md) across all verified repository fixes, passing `report.md` as verified evidence, always writing `decide_<topic>.md`, and halting before any repository edits.

## Notes

- Keep tracked repository files and git state unmodified until the user approves changes after reviewing `decide_<topic>.md`.
