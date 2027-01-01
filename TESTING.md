# DevTools testing standards

Test philosophy, isolation invariants, and level routing across the DevTools monorepo.

## Testing guides

| Guide                                                        | Read when                                                                                                                   |
| :----------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- |
| [Unit testing](docs/testing/unit-tests.md)                   | Writing `*.unit.test.ts` for schemas, errors, seam-pair branches, invariants, or hooks.                                     |
| [Integration testing](docs/testing/integration-tests.md)     | Writing `*.integration.test.ts` for HTTP routes, Daemons, `:memory:` SQLite, or stores.                                     |
| [End-to-end testing](docs/testing/e2e-tests.md)              | Writing `*.e2e.test.ts` for `Bun.spawn` CLI binaries, streams, or signal teardown.                                          |
| [Storybook component testing](docs/testing/stories.md)       | Writing CSF Factories `*.stories.tsx`, `play()` tests, anti-flakiness and determinism rules, a11y checks, or `.storybook/`. |
| [Test quality and refactoring](docs/testing/test-quality.md) | Checking anti-patterns, false-positive guards, overmocked units, or mutation testing.                                       |

## Test level separation and file naming

| Test level                    | Target pattern                   | Script                       | Scope                                                                                             |
| :---------------------------- | :------------------------------- | :--------------------------- | :------------------------------------------------------------------------------------------------ |
| **White-box (Unit)**          | `*.unit.test.ts`, `test_*.py`    | `test:unit`, `test:workflow` | Pure functions, helpers, schemas, errors, non-JSX hooks (`renderHook`), `scripts/`, coverage.     |
| **Gray-box (Integration)**    | `*.integration.test.ts`          | `test:integration`           | Portless Effect HTTP routes, ephemeral Daemons (`port: 0`), `:memory:` SQLite, adapters, loaders. |
| **Black-box (E2E & Stories)** | `*.e2e.test.ts`, `*.stories.tsx` | `test:e2e`                   | `Bun.spawn` CLI executables, rendered UI and portable stories (`play()`), binary smoke checks.    |

**Single-level file rule.** Place one test level per file using its matching suffix; keep unit, integration, and E2E suites separate. Invoke workspace scripts via `bun --filter <pkg> <script>` or `bunx turbo run <script>`.

## Core invariants

- **Behavioral scope.** Static tools (`tsc --noEmit`, `oxlint`, `effect-tsgo`, `fallow`, `steiger`, `oxlint-plugin-react-doctor`) enforce structure; runtime tests cover observable behavior, schemas, state transitions, and failure paths using vertical TDD cycles. See [REVIEW.md](REVIEW.md) for verification commands, hooks, and failure rules.
- **Coverage thresholds.** Pull requests require 100% LCOV line coverage on modified executable JS/TS lines ([REVIEW.md](REVIEW.md)). Baseline settings live in [`bunfig.toml`](bunfig.toml) (`coverageSkipTestFiles = true`), aggregate Bun + merged LCOV thresholds (`lines >= 60%`, `functions >= 60%`) are enforced by [`merge-coverage.ts`](scripts/merge-coverage/merge-coverage.ts) (avoiding Bun's per-file threshold failure on transitively imported files), and frontend Vitest thresholds live in [`apps/frontend/vitest.config.ts`](apps/frontend/vitest.config.ts) (`coverage.thresholds`). See [`verify-diff-coverage.ts`](scripts/verify-diff-coverage/verify-diff-coverage.ts) for exemptions; Python workflow scripts use `bun run test:workflow` (`just test-workflow`).
- **Hermetic resources.** Tests run concurrently with zero shared mutable state: ephemeral `port: 0`, `:memory:` SQLite, portless `executeApiRequest()`, and `fs.mkdtempSync()` temp dirs.
- **Seam-pair rule.** Centralize env reads in `config.ts` ([Configuration seams](docs/coding-standards/packages.md#configuration-seams)), accept optional seams for runtime branches (`isTTY`, `process.platform`, `process.getuid`, signals, `spawnCommand`), forward the full seam object, and test both injected and omitted-argument paths ([Unit testing](docs/testing/unit-tests.md#3-seam-pair-pattern-for-configuration-seams)).
