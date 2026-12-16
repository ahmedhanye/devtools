# Pull request plan format

Use this layout when authoring `pull_request_<slug>.md` following [human-report](../../human-report/SKILL.md) for PR body updates or new pull request plans (without switching branches or running heavy verification yet). On execution failure recovery, write a self-contained replacement `pull_request_<slug>.md` explaining the blocker alongside the updated plan.

## Strategy selection (new PR plans)

Choose the single matching strategy per `CONTRIBUTING.md`:

- Single pull request by default.
- Independent pull requests targeting the default branch for unrelated zero-dependency scopes.
- A short dependent stack only when all repository stacking criteria hold.

## Required sections

- **Executive summary.** Chosen strategy and rationale, any non-blocking platform-limit or scope warnings, planned tracking-issue updates, and one validated overview table (`base`, `head`, validated title with character count, labels, assignee, issue link).
- **Draft descriptions.** One clearly separated section per planned pull request showing the exact final body matching `.github/PULL_REQUEST_TEMPLATE.md` and repository visual rules.
