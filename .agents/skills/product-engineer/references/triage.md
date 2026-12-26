# Triage

Audit open issues, incoming requests, and board state against the live codebase before proposing tracker hygiene changes.

- **Inspect tracker and live code.** Read `CONTRIBUTING.md` (and any linked tracker or board guides) plus live labels, issue types, open milestones, open pull requests, and project board statuses when configured. Verify claims against the live codebase and git history before proposing actions: check whether bugs still reproduce, whether requested capabilities already exist, whether issues duplicate or supersede each other, and whether board statuses drifted from actual issue or PR state.
- **Assign one disposition per item.** Classify audited items into one clear action: `Close (completed)`, `Close (not planned)`, `Supersede / Merge`, `Edit / Re-label`, `Split`, `Promote to Spec`, `Sync board status`, `Defer`, or `Keep`.
- **Escalate only real judgment calls.** Send ambiguous priorities, borderline closures, and scope splits to `decide`. Batch straightforward verified hygiene fixes into the report preview without extra grilling, while holding all tracker mutations, board updates, and closures behind one explicit user confirmation.
