# Issue templates, labels, and fallback structure

Repository mapping for Spec, Ticket, and Retro issues used with [`issues`](../SKILL.md).

## Internal issue templates

Three internal templates live in [`.github/ISSUE_TEMPLATE/`](../../../../.github/ISSUE_TEMPLATE/) alongside public `bug_report.md` and `feature_request.md`:

| Kind       | Template                                                      | Native type                                | Labels                                                          | Milestone                                | Role                                                                                 |
| :--------- | :------------------------------------------------------------ | :----------------------------------------- | :-------------------------------------------------------------- | :--------------------------------------- | :----------------------------------------------------------------------------------- |
| **Spec**   | [`spec.yml`](../../../../.github/ISSUE_TEMPLATE/spec.yml)     | `Feature`                                  | `type:spec`                                                     | Active `Now` or `Next` release Spec only | Tracks a capability or multi-slice effort and owns child sub-issues.                 |
| **Ticket** | [`ticket.yml`](../../../../.github/ISSUE_TEMPLATE/ticket.yml) | `Task` (`Bug` / `Feature` when overridden) | Matching `type:*` & `area:*`                                    | None                                     | Delivers one actionable slice (`feat`, `bug`, `docs`, `infra`, `research`, or task). |
| **Retro**  | [`retro.yml`](../../../../.github/ISSUE_TEMPLATE/retro.yml)   | `Task`                                     | `type:infra`, `area:docs`, `area:tooling`, `priority:p2-medium` | None                                     | Tracks periodic documentation, skill, tooling, and ergonomics refinements.           |

## Area labels

Check live labels and open milestones with `just issue meta [--json]`.

| Label           | Covers                                       |
| :-------------- | :------------------------------------------- |
| `area:backend`  | `api`, `core`, `db`, `browser`, `lighthouse` |
| `area:cli`      | `cli`                                        |
| `area:frontend` | `frontend`                                   |
| `area:docs`     | `docs`, `site`                               |
| `area:tooling`  | `.github`, `scripts`, `.agents`              |

## Section headings and fallback structure

- **Spec (`spec.yml`).** `Overview and problem`, `Expected outcome and acceptance criteria`, optional `Scope and boundaries`.
- **Ticket (`ticket.yml`).** `Problem`, `Expected outcome`, `Acceptance criteria` (omit empty optional sections when drafting without templates).
