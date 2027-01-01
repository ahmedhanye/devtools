# Test quality and refactoring

Prohibited test anti-patterns, false-positive guards, plan-first mutation testing, and safe test refactoring steps. Read alongside [`TESTING.md`](../../TESTING.md), [`integration-tests.md`](integration-tests.md), and [`REVIEW.md`](../../REVIEW.md).

## Prohibited testing anti-patterns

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

- **Behavioral counts.** Exact counts encoding a contract (spawn counts, stream/reconnect counts, pagination limits) are not Anti-pattern #2.
- **CLI `--help` output.** Asserting command descriptions and flags in `apps/cli/tests/cli.e2e.test.ts` checks a public CLI contract, not Anti-pattern #1.
- **Interactive vs. static stories.** Interactive behavior (pointer, keyboard, focus, and async flows) needs `play()` regardless of state ownership; static presentation needs render-only stories ([`stories.md`](stories.md)).
- **Barrel checks and self-checks.** Check full files and sibling suites before flagging `index.unit.test.ts` barrel checks or `scripts/**/*.unit.test.ts` self-checks.
- **Duplication triage.** Ignore idiomatic boilerplate in `bunx fallow dupes` per [`REVIEW.md`](../../REVIEW.md#handling-fallowcheck-failures).

## Overmocked unit suites

When a `*.unit.test.ts` file mocks three or more internal modules to simulate a workflow, promote it to `*.integration.test.ts` per [`integration-tests.md`](integration-tests.md).

## Plan-first mutation testing

Plan first to inspect mutant scope and test mapping before executing mutants:

```bash
bunx fallow mutation <target-src> --allow-dirty --plan
```

Run bounded mutations serially (one `fallow mutation` process at a time; never run parallel invocations) against unit-covered and integration-covered files using the same positional paths and `--allow-dirty`:

```bash
bunx fallow mutation <target-src> --allow-dirty --time-budget 90s --max-mutants 30 --retry-scope covering
```

- **Root caps.** [`.fallowrc.json`](../../.fallowrc.json) caps `mutation` at `concurrency: 2`, `mutantsPerLine: 2`, and `mutantTimeCap: "60s"`.
- **Valid flags.** Pass `--time-budget <DURATION>` (exits `0` with partial JSON when the budget expires), `--max-mutants <N>`, and `--retry-scope <file|covering>` (`covering` is faster for spot-checks; `file` is the stronger default). There is no `--no-retry` flag.
- **Output paths.** Keep `-o` / `--output-file <PATH>` inside the repository root (for example, `coverage/mutation-before.json`), since external paths are rejected outside the project root, work tree, CI workspace, or temp directory.
- **Frontend scoping.** In `apps/frontend`, [`apps/frontend/.fallowrc.json`](../../apps/frontend/.fallowrc.json) scopes mutation testing to `runnerProjects: ["unit"]`.

| Mutation outcome      | Action                                                                                                   |
| :-------------------- | :------------------------------------------------------------------------------------------------------- |
| **Test gap**          | Add or strengthen an assertion with a concrete distinguishing input                                      |
| **Equivalent mutant** | Leave untested when the mutation is semantically identical to the original code                          |
| **Dead code**         | Delete the unreachable branch or symbol via `bunx fallow dead-code --type-aware` instead of adding tests |
| **Production defect** | Fix the production bug and add a regression test at the public seam                                      |

## Safe test refactoring workflow

1. **Triage.** Read production public seams before judging tests; apply the tables above.
2. **Capture a baseline.** Save a `fallow mutation` JSON baseline to a repo-local path before editing (use `--kill-matrix` or `--kill-matrix-for <test-file-or-id>` before deleting tests):
   ```bash
   MUTATION_BASELINE="coverage/mutation-before.json"
   bunx fallow mutation <target-src> --allow-dirty --time-budget 90s --max-mutants 30 --format json --quiet -o "$MUTATION_BASELINE"
   ```
3. **Remediate.** Delete redundant change-detector tests, promote overmocked unit tests, replace weak assertions with known-good literals, and isolate shared fixtures.
4. **Verify no regression.** Run scoped tests, `bun run verify:diff-coverage`, and compare without `--recheck` (since `--recheck` skips previously killed mutants):
   ```bash
   bunx fallow mutation <target-src> --compare "$MUTATION_BASELINE" --allow-dirty
   ```
