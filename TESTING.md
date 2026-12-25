# DevTools testing standards

Testing philosophy, hermetic isolation rules, and test level separation across the DevTools monorepo.

## Core testing philosophy and invariants

Compilers and static analyzers enforce structural invariants (`tsc --noEmit`, `oxlint`, `fallow`, `steiger`, `react-doctor`). Reserve runtime test suites for observable behavior, schema boundaries, state transitions, and error handling that static tools cannot verify.

> [!IMPORTANT]
> Pull requests require **100% LCOV line coverage** (`DA:` hits > 0) on modified executable JavaScript and TypeScript lines via [REVIEW.md](REVIEW.md). Every function branching on runtime environment state must test both its injected seam and its omitted-argument default path (seam-pair rule).

- **Hermetic resources.** Test suites run concurrently without shared mutable state. Daemons bind ephemeral port `0`, SQLite suites use `:memory:`, Hono API suites use socketless `app.request()`, and file-writing tests use isolated `fs.mkdtempSync()` directories.
- **Seam-pair rule and call-chain forwarding.** Centralize environment reads in `config.ts` with `env?: Record<string, string | undefined>` per [Monorepo package standards](docs/coding-standards/packages.md#configuration-seams) instead of mutating globals (`process.getuid`, `Bun.stdin`, ambient `process.env`). Functions branching on runtime state (`isTTY`, `process.platform`, `process.getuid`, signals) or external boundaries (`spawnCommand`, browser binaries) accept an optional seam with production defaults, test both the injected seam and the omitted-argument path, and forward the full seam object through intermediate helpers.
- **Vertical TDD slices at agreed seams.** Work in vertical red-green-refactor cycles at public seams.
- **Diff coverage exemptions.** See [`verify-diff-coverage.ts`](scripts/verify-diff-coverage/verify-diff-coverage.ts) for the exact list of exempt file patterns (non-JS/TS files such as Python workflow scripts under `scripts/workflow/`, type-only files, tests, stories, `.storybook/`, configs, `.agents/`, and thin App Router boundary adapters). Python workflow scripts are gated by their standard-library `unittest` suites via `bun run test:workflow` (also `just test-workflow`) in verification and CI. For verification commands, see [REVIEW.md](REVIEW.md).

## Test level separation and file naming

Automated tests are partitioned into three non-overlapping levels by visibility and execution cost:

| Test level                    | Target file pattern              | Package script               | Visibility                       | Scope                                                                                                                            |
| :---------------------------- | :------------------------------- | :--------------------------- | :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- |
| **White-box (Unit)**          | `*.unit.test.ts`, `test_*.py`    | `test:unit`, `test:workflow` | Code internals, AST, branches    | Pure functions, extracted UI helpers, Effect v4 schemas, error classes, non-JSX React hooks (`renderHook`), `scripts/`, coverage |
| **Gray-box (Integration)**    | `*.integration.test.ts`          | `test:integration`           | Module seams, contracts, schemas | Socketless Hono routes, ephemeral Daemons (`port: 0`), `:memory:` SQLite, adapters, loaders                                      |
| **Black-box (E2E & Stories)** | `*.e2e.test.ts`, `*.stories.tsx` | `test:e2e`                   | External observable behavior     | Subprocess CLI binaries (`Bun.spawn`), rendered UI and portable stories (`play()`), binary smoke checks                          |

**Single-level file rule.** Place one test level per file using its matching suffix (`*.unit.test.ts`, `*.integration.test.ts`, `*.e2e.test.ts`, or `*.stories.tsx`). Keep unit, integration, and end-to-end `describe` blocks in separate files.

## Testing guides

| Guide                                                        | Read when                                                                                                                                       |
| :----------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- |
| [Unit testing](docs/testing/unit-tests.md)                   | Writing `*.unit.test.ts` suites for schemas, errors, seam-pair branches, invariants, or React hooks.                                            |
| [Integration testing](docs/testing/integration-tests.md)     | Writing `*.integration.test.ts` suites for Hono routes, ephemeral Daemons, `:memory:` SQLite, or adapters.                                      |
| [Test quality and refactoring](docs/testing/test-quality.md) | Checking prohibited anti-patterns, false-positive guards, test smells, promoting overmocked unit tests, or verifying mutation baselines.        |
| [End-to-end testing](docs/testing/e2e-tests.md)              | Writing `*.e2e.test.ts` suites for `Bun.spawn` CLI binaries, stream separation, and signal teardown.                                            |
| [Storybook component testing](docs/testing/stories.md)       | Authoring CSF Factories stories, writing `play()` interaction tests, running Vitest Chromium and a11y checks, or updating `.storybook/` config. |
