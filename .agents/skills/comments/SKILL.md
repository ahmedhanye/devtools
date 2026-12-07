---
name: comments
description: Write helpful code comments and audit inline comments and docblocks against bad patterns.
disable-model-invocation: true
---

# Comments

Read `CODING_STANDARDS.md` and `ARCHITECTURE.md` before acting.

Write comments that add non-obvious context for humans and coding agents, and prune comments that add noise, hide hacks, or drift from reality. Follow any repository-specific docblock, directive, or tracking conventions in `CODING_STANDARDS.md`, and follow ADR admission rules in `ARCHITECTURE.md` and [domain-modeling](../domain-modeling/ADR-FORMAT.md).

## Good comments

Keep helpful comments that express what clear names, types, and tests cannot:

- **Why, not what.** Explain ordering invariants, concurrency constraints, platform quirks, or failure modes behind non-obvious code.
- **Public contracts and required directives.** Preserve required public API docblocks and justified linter, type, or scanner directives defined in `CODING_STANDARDS.md`.

## Bad comment patterns

Audit both inline comments and docblock prose against these ten patterns:

| Pattern                               | Signal                                                                              | Action                                                                                                                                                                       |
| :------------------------------------ | :---------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tautology**                         | Restates identifiers, types, or step-by-step control flow                           | Delete the comment; extract named helpers when step comments narrate a long function                                                                                         |
| **Excuse**                            | Rationalizes a hacky implementation so workarounds spread                           | Fix the hack and delete the comment when in scope; when deferred, open a tracking issue and follow repository tracking-marker rules in `CODING_STANDARDS.md`                 |
| **Stale or misleading**               | References removed symbols or contradicts actual behavior                           | Check whether the code or comment is wrong; fix any defect and delete or update the comment                                                                                  |
| **Misplaced Decision Record**         | Buries a hard-to-reverse architectural trade-off in a source comment                | Promote to an ADR with maintainer confirmation when ADR criteria pass and delete the comment; keep a brief local "why" note only for local invariants that fail ADR criteria |
| **Diff or prompt narration**          | Describes what changed in a commit, ticket, or prompt (`Updated to...`, `Fixed...`) | Delete the comment; version control history owns change narratives                                                                                                           |
| **Section banners and brace markers** | Visual dividers (`// === HELPERS ===`) or closing markers (`// end if`)             | Delete the markers; split oversized functions or modules instead                                                                                                             |
| **Unexplained warnings**              | Fear-based notes (`// Do not touch!`, `// Must be 30000`) with no reason            | State the concrete constraint and pin it with a test, or delete the warning                                                                                                  |
| **Commented-out code or tests**       | Dead blocks left in source or test files                                            | Delete them; version control preserves history                                                                                                                               |
| **Unexplained suppressions**          | Bare linter or type-checker disables without rule name and reason                   | Fix the underlying issue or add the required rule name and rationale per `CODING_STANDARDS.md`                                                                               |
| **Untracked `TODO` or `FIXME`**       | Unlinked future work that silently rots                                             | Fix now, delete, or attach a tracking issue per `CODING_STANDARDS.md`                                                                                                        |
