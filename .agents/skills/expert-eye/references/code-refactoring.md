# Code refactoring checklist

Apply this checklist inside [expert-eye](../SKILL.md) when advising on production code quality or refactoring.

## Scope focus

- Prioritize production runtime code that directly affects behavior. Exclude tests, generated files, and non-production build or helper scripts unless the user explicitly scopes them.
- Inspect project manifests, linter and static-analysis configs, and debt baselines alongside `CODING_STANDARDS.md` and `REVIEW.md`.
- Run existing read-only linters and static analyzers (complexity, duplication, dead code, suppressions) inside research or investigation subagents, and read scoped production files, inline comments, docblocks, and suppression comments in full.

## Evaluation lenses

1. **Simplification and over-engineering.** Flag convoluted control flow, speculative abstractions, unnecessary indirection, or verbose logic that can achieve the same behavior with less code and lower overhead while keeping clarity over cleverness.
2. **Design patterns and mistakes.** Flag language or framework anti-patterns, subtle bugs, redundant work, or drift from `CODING_STANDARDS.md` and repository docs.
3. **Packages to install or uninstall.** Identify unused, overlapping, or under-used production dependencies to remove, and hand-rolled infrastructure (such as caching, retries, state sync, or parsing) where an established package lowers maintenance cost. Prefer already-installed workspace dependencies first, and verify external package claims against live primary sources.
4. **Lint rules, comments, and suppressions.** Identify missing high-value lint rules, installed plugins not wired into verification, production lint or type suppressions removable by fixing the underlying code, and comments that violate [`code-comments`](../../code-comments/SKILL.md) (including hacks hidden behind excuse comments and decisions that warrant an ADR).
5. **Baselined debt.** Highlight baselined complexity or duplication hotspots in production code that are worth paying down now.

## Report additions

- Discard cosmetic nits, speculative rewrites, and findings confined to non-production helpers. Keep only findings backed by exact file paths and clear value.
- Include a summary table (`#`, `Improvement`, `Category`, `Impact`, `Effort`) using categories `Simplification`, `Pattern`, `Package`, `Lint`, and `Debt`, plus `Gap`, `Improvement`, and `Files` bullets per item and a `Top recommendation` callout.
