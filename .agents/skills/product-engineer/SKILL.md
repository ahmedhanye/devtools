---
name: product-engineer
description: Shape features, triage backlogs, plan roadmaps, and explore product directions through evidence-backed decisions.
argument-hint: "[shape | triage | roadmap | explore] [topic-or-scope]"
disable-model-invocation: true
---

## Workflow

1. **Select mode and scope.** Require a topic, goal, or backlog scope (stop and ask if missing). Route to the matching mode, or run modes sequentially when a request spans more than one (for example, `Triage` before `Roadmap`, or `Explore` before `Shape`), and read the mode playbook before gathering context:
   - **Shape** (new features, refactors, or re-scoping existing Specs): [`references/shape.md`](references/shape.md)
   - **Triage** (auditing open issues, incoming requests, duplicates, stale items, or board drift): [`references/triage.md`](references/triage.md)
   - **Roadmap** (release and milestone planning, prioritization, sequencing, and scope cuts): [`references/roadmap.md`](references/roadmap.md)
   - **Explore** (read-only product discovery, UX or public-interface critique, and comparing directions without tracker writes): [`references/explore.md`](references/explore.md)
2. **Gather live context.** Read relevant root hub docs (`README.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md`, `GLOSSARY.md`, and any issue-tracking or release guides linked from `CONTRIBUTING.md`) when present, and inspect live issue tracker state (open issues, labels, milestones, pull requests, and board status) using the repository's documented tooling when a tracker is configured.
3. **Settle decisions with `decide`.** Pass the gathered context and product criteria (user value, smallest verifiable slice, consistency across public interfaces and domain terms, milestone fit, and reversibility) into [decide](../decide/SKILL.md). When `Shape` or `Explore` involves unsettled UI layouts, flows, or interactive states, run [prototype](../prototype/SKILL.md) for those decisions instead of duplicating grilling rounds.
4. **Emit the report and publish if planned.** Read [`references/plan.md`](references/plan.md) and follow it. Stop after posting the report link when no tracker writes or local drafts are planned; otherwise wait for one explicit user confirmation before mutating the tracker or writing local drafts.

## Notes

- Keep tracked repository files unmodified throughout the run.
- Discover tracker commands, templates, labels, milestones, and release cadence from `CONTRIBUTING.md` and live metadata rather than hardcoding repository conventions.
- Stop before single-issue implementation planning ([issue-to-plan](../issue-to-plan/SKILL.md)) and code execution ([implement](../implement/SKILL.md)).
