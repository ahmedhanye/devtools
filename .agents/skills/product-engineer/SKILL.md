---
name: product-engineer
description: Advise on product direction, shape features, manage backlogs, and publish outcome-based specs and tickets.
disable-model-invocation: true
---

## Workflow

1. **Load context and match capabilities by intent.** Read `CONTRIBUTING.md`, and consult `ARCHITECTURE.md` and `GLOSSARY.md` when present. Combine capabilities in one pass or repeat across turns in any order without forcing extra ceremony on clear requests; read [`references/issues.md`](references/issues.md) whenever drafting Specs, slicing Tickets, or triaging the backlog:
   - **Product ideation and roadmap trade-offs:** Inspect live open issues, milestones, and product context, then write the analysis to a session artifact.
   - **Technical discovery:** Whenever feasibility, architecture trade-offs, or codebase risk are uncertain, run [expert-eye](../expert-eye/SKILL.md) automatically, synthesizing its `.scratch/` findings into the current turn and skipping its standalone artifact.
   - **Feature shaping:** When a feature has multiple open decisions, follow [grilling](../grilling/SKILL.md) rounds, then skip its formal summary artifact and move straight to a feature plan, Spec preview, or Ticket preview.
   - **Backlog triage and maintenance:** Inspect live issues, labels, milestones, and project board state, then propose edits, links, status updates, or closures in one preview artifact.
   - **Direct Spec or Ticket drafting:** When scope is clear, skip discovery rounds and write the preview artifact directly.
2. **Preview, confirm, and publish.** Write session artifacts as `product_engineer_<kind>_<slug>.md` (such as `notes`, `triage`, `plan`, or `preview`) following [human-report](../human-report/SKILL.md):
   - Combine all planned creates, edits, links, status updates, and closures into one preview artifact, highlighting closures in a dedicated warning block (add a top summary count table and group under `Close`, `Create / Edit`, and `Defer / No change` when proposing >7 actions). Wait for explicit user confirmation before mutating GitHub.
   - Publish Specs before child Tickets and blockers before blocked issues using repository templates, live labels, active milestones, and native sub-issue and blocking links.
   - When requested or when no GitHub remote is configured, write numbered files under `.scratch/<feature-slug>/issues/<NN>-<slug>.md` instead of creating GitHub issues, then post a concise link list of created or updated URLs or paths.

## Notes

- Keep tracked repository files unmodified.
- Keep the issue tracker as the single durable source of truth and avoid overwriting earlier topic passes.
