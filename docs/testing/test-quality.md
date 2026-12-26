# Test quality and refactoring

Prohibited test anti-patterns, false-positive guards, and safe refactoring steps for improving existing suites. Read this guide alongside [`TESTING.md`](../../TESTING.md), [`integration-tests.md`](integration-tests.md), and [`REVIEW.md`](../../REVIEW.md).

## Prohibited testing anti-patterns

Reject these prohibited anti-patterns across all workspaces:

| Anti-pattern                        | Why it fails                                                                                                                     | What to assert instead                                                                                           |
| :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| **1. Static copy and prose**        | Breaks on wording edits and tests zero logic                                                                                     | Semantic HTML landmarks (`<header>`, `<main>`, `<nav>`, `<footer>`) or structured schema fields                  |
| **2. Hardcoded content counts**     | `expect(pages.length).toBe(13)` breaks whenever content is added                                                                 | Non-empty collection (`length > 0`) plus per-item schema validation                                              |
| **3. Exact nav or heading strings** | Couples tests to information architecture labels                                                                                 | Query symmetry (`source.getPage(slug)` resolves the same page as `source.getPageByUrl(url)`)                     |
| **4. Utility CSS classes**          | `expect(html).toContain("bg-primary")` couples tests to Tailwind tokens                                                          | Accessible ARIA roles (`getByRole`), semantic elements, or `data-slot` attributes                                |
| **5. Weak coverage padding**        | Calls functions with `expect(res).toBeDefined()` only for LCOV hits                                                              | Exact domain properties, error codes, and mutation-killing boundary values                                       |
| **6. Tautological assertions**      | Recomputes expected values with the production formula, or asserts mocked return values or trivial truthiness with zero behavior | Independent known-good expected values alongside concrete domain outcomes and state transitions from real inputs |
| **7. Implementation-coupled mocks** | Stubs internal helpers or private calls instead of external boundaries                                                           | Real collaborators behind public seams or `:memory:` / socketless adapters                                       |
| **8. Unverified snapshots**         | Accepts large opaque snapshots without asserting contract invariants                                                             | Explicit structural fields, schema validation, or targeted assertions                                            |

### False-positive guards

Apply these checks before flagging a test during review:

- **Behavioral counts.** Exact counts that encode a contract (such as spawn counts, stream or reconnect counts, or pagination limits) are not Anti-pattern #2. Reject only counts used as content inventories.

- **CLI `--help` output vs. decorative UI prose.** Asserting command descriptions and flag names in `apps/cli/tests/cli.e2e.test.ts` verifies a public CLI contract and is not Anti-pattern #1.
- **Interactive vs. stateless portable stories.** Stateful interactive components require `play()` interaction tests; stateless presentational components require only visual render stories per [`stories.md`](stories.md).
- **Barrel export smoke checks and repository self-checks.** Evaluate full test files and sibling suites before flagging `index.unit.test.ts` barrel checks alongside behavioral tests, or repository self-checks in `scripts/**/*.unit.test.ts`.
- **Duplication triage.** Filter `fallow:dupes` output to ignore idiomatic boilerplate (TSDoc comments, distinct domain error subclasses, declarative Drizzle ORM column definitions). See [`REVIEW.md`](../../REVIEW.md#handling-fallowcheck-failures) for baseline rules.

## Overmocked unit suites

When a `*.unit.test.ts` file mocks three or more internal modules to simulate a workflow, promote it to a `*.integration.test.ts` suite per [`integration-tests.md`](integration-tests.md).

## Plan-first mutation testing

From the repository root, run a zero-execution plan first to inspect mutant scope and test mapping before executing mutants:

```bash
bunx fallow mutation <target-src> --allow-dirty --plan
```

Run bounded mutations against unit-covered and integration-covered files using the same positional paths and `--allow-dirty` (adding `--max-mutants <N>` or `--mutants-per-line <N>` on large diffs), then triage surviving or uncovered mutants using the table below.

## Safe test refactoring workflow

1. **Triage.** Read production public seams before judging tests. Classify findings against the anti-patterns and false-positive guards above.
2. **Capture a protection baseline.** Create a unique temporary baseline path and save a `fallow mutation` JSON baseline before editing tests:
   ```bash
   MUTATION_BASELINE="$(mktemp "${TMPDIR:-/tmp}/mutation-before.XXXXXX.json")"
   bunx fallow mutation <target-src> --allow-dirty --format json --quiet -o "$MUTATION_BASELINE"
   ```
   Use `--kill-matrix` or `--kill-matrix-for <test-file-or-id>` before deleting tests to confirm whether another test already kills the same mutants.
3. **Remediate.** Delete redundant change-detector tests, promote overmocked unit tests to integration suites, replace weak assertions with known-good literals, and isolate shared fixtures.
4. **Verify no regression.** Re-run the scoped test suite, check diff coverage (`bun run verify:diff-coverage`), and compare against the saved baseline without `--recheck` (since `--recheck` skips previously killed mutants):
   ```bash
   bunx fallow mutation <target-src> --compare "$MUTATION_BASELINE" --allow-dirty
   ```

| Mutation outcome      | Action                                                                                         |
| :-------------------- | :--------------------------------------------------------------------------------------------- |
| **Test gap**          | Add or strengthen an assertion with a concrete distinguishing input                            |
| **Equivalent mutant** | Leave untested when the mutation is semantically identical to the original code                |
| **Dead code**         | Delete the unreachable branch or symbol via `bun run fallow:dead-code` instead of adding tests |
| **Production defect** | Fix the production bug and add a regression test at the public seam                            |
