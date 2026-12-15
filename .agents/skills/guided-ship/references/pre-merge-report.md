# Pre-merge report layout

Write `guided_ship_<slug>.md` following [human-report](../../human-report/SKILL.md) with these single-layer sections:

- **Readiness status.** Open with a clear ready-to-merge line when green with zero unaddressed threads (including any PR-loop warnings such as unconfirmed open threads or slow non-required checks), or a warning listing every remaining failure, open thread, and blocker when stopped early.
- **Outcome.** Two to three plain sentences describing what changed and what works now from a user or workflow viewpoint.
- **Pull requests.** One compact GFM table with each pull request link, merge order for stacks, base and head branches, CI status, and review thread status.
- **Human checks needed (optional).** Copy-pasteable `- [ ]` manual checks collected from implementation and PR-loop runs.
- **Linked artifacts.** Clickable links to the PR plan, worker handoffs, QA reports, and grilling summaries from the run.
