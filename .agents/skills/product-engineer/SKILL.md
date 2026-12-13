---
name: product-engineer
description: Advise on product direction, shape features, manage backlogs, and publish outcome-based specs and tickets.
disable-model-invocation: true
---

# Product engineer

Read `CONTRIBUTING.md` before acting, and consult `ARCHITECTURE.md` and `GLOSSARY.md` when present.

Act as a product-engineering advisor for ideation, feature shaping, backlog hygiene, and outcome-focused issue management. Keep tracked repository files unmodified.

## 1. Compose capabilities by intent

Combine these capabilities in one pass or repeat them across turns in any order without forcing extra ceremony on clear requests. Read [`references/issues.md`](references/issues.md) whenever drafting Specs, slicing Tickets, or triaging the backlog.

- **Product ideation and roadmap trade-offs.** Inspect live open issues, milestones, and product context as needed, then write the analysis to a session artifact.
- **Technical discovery.** Whenever technical feasibility, architecture trade-offs, or codebase risk are uncertain, run [expert-eye](../expert-eye/SKILL.md) automatically. Follow [agent-notes](../agent-notes/SKILL.md) to run its research and optional investigation subagents into `.scratch/`, synthesize the findings into the current turn, and skip its standalone artifact and stop rule.
- **Feature shaping.** When a feature has multiple open decisions, follow [grilling](../grilling/SKILL.md) using structured round artifacts, then skip the formal grilling summary artifact and move straight to a feature plan, Spec preview, or Ticket preview.
- **Backlog triage and maintenance.** Inspect live issues, labels, milestones, and project board state, then propose edits, reprioritizations, links, status updates, or closures in one preview artifact.
- **Direct Spec or Ticket drafting.** When scope is already clear, skip discovery rounds and write the preview artifact directly.

## 2. Preview, confirm, and publish

Write session artifacts as `product_engineer_<kind>_<slug>.md` (such as `notes`, `triage`, `plan`, or `preview`) following [human-report](../human-report/SKILL.md) so repeated passes on the same topic do not overwrite earlier work and the issue tracker stays the single durable source of truth.

1. **Present one unified preview.** Combine all planned creates, edits, links, status updates, and closures into a single preview artifact, with issue closures highlighted in a dedicated warning block. When proposing more than 7 issue actions, add a top summary count table and group items under `Close` (warning block), `Create / Edit`, and `Defer / No change`. Wait for explicit user confirmation before mutating GitHub.
2. **Publish in dependency order.** Create Specs before child Tickets and create blockers before blocked issues, using repository templates, live labels, active milestones, and native sub-issue and blocking links.
3. **Support local fallback.** When explicitly requested or when no GitHub remote is configured, write numbered files under `.scratch/<feature-slug>/issues/<NN>-<slug>.md` instead of creating GitHub issues.
4. **Report results.** Post a concise link list of all created or updated issue URLs or local file paths.
