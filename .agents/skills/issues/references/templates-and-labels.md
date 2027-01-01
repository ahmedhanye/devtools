# Issue templates, labels, and fallback structure

Repository mapping for Spec, Ticket, and Retro issues used with [`issues`](../SKILL.md).

## Internal issue templates

Three internal templates live in [`.github/ISSUE_TEMPLATE/`](../../../../.github/ISSUE_TEMPLATE/):

| Kind       | Template                                                      | Native type                                | Labels                                                          | Milestone                                | Role                                                                                 |
| :--------- | :------------------------------------------------------------ | :----------------------------------------- | :-------------------------------------------------------------- | :--------------------------------------- | :----------------------------------------------------------------------------------- |
| **Spec**   | [`spec.yml`](../../../../.github/ISSUE_TEMPLATE/spec.yml)     | `Feature`                                  | `type:spec`                                                     | Active `Now` or `Next` release Spec only | Tracks a capability or multi-slice effort and owns child sub-issues.                 |
| **Ticket** | [`ticket.yml`](../../../../.github/ISSUE_TEMPLATE/ticket.yml) | `Task` (`Bug` / `Feature` when overridden) | Matching `type:*` & `area:*`                                    | None                                     | Delivers one actionable slice (`feat`, `bug`, `docs`, `infra`, `research`, or task). |
| **Retro**  | [`retro.yml`](../../../../.github/ISSUE_TEMPLATE/retro.yml)   | `Task`                                     | `type:infra`, `area:docs`, `area:tooling`, `priority:p2-medium` | None                                     | Tracks periodic documentation, skill, tooling, and ergonomics refinements.           |

## Public issue forms

Blank issues remain disabled (`blank_issues_enabled: false` in [`config.yml`](../../../../.github/ISSUE_TEMPLATE/config.yml)). Two public YAML forms sit alongside the internal templates:

| Kind                | Template                                                                        | Native type | Labels      |
| :------------------ | :------------------------------------------------------------------------------ | :---------- | :---------- |
| **Bug report**      | [`bug_report.yml`](../../../../.github/ISSUE_TEMPLATE/bug_report.yml)           | `Bug`       | `type:bug`  |
| **Feature request** | [`feature_request.yml`](../../../../.github/ISSUE_TEMPLATE/feature_request.yml) | `Feature`   | `type:feat` |

## Area labels

Discover live labels (including `area:*` and `type:*`) and open milestones with `just issue meta [--json]`.

## Section headings and fallback structure

- **Spec (`spec.yml`).** `Overview and problem`, `Expected outcome and acceptance criteria`, optional `Scope and boundaries`.
- **Ticket (`ticket.yml`).** `Problem`, `Expected outcome`, `Acceptance criteria` (omit empty optional sections when drafting without templates).
