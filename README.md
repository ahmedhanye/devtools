# DevTools

Developer tooling monorepo providing local workflows across CLI, Daemon, HTTP API, and web dashboard interfaces.

## Installation

Install the standalone `devtools` binary without cloning the repository or installing Bun:

```bash
curl -fsSL https://ahmedhanye.github.io/devtools/install.sh | sh
```

| Platform          | Architecture            |
| :---------------- | :---------------------- |
| **macOS**         | Apple Silicon (`arm64`) |
| **macOS**         | Intel (`x64`)           |
| **Linux (glibc)** | `x64`, `arm64`          |

Windows and Alpine/musl Linux are not currently supported. Uninstall with `rm -f ~/.local/bin/devtools` (or `$DEVTOOLS_INSTALL_DIR/devtools`); delete local data and reports with `rm -rf ~/.devtools`. For `devtools update`, browser setup, and CLI reference, see the [Product Docs](https://ahmedhanye.github.io/devtools/).

## Workspaces

| Directory             | Package                | Responsibility                                                                               |
| :-------------------- | :--------------------- | :------------------------------------------------------------------------------------------- |
| `apps/cli`            | `@devtools/cli`        | CLI and local Daemon host (`devtools web`, `browser`, `lighthouse`, `update`).               |
| `apps/api`            | `@devtools/api`        | In-process Effect HTTP API mounted under `/api/*`.                                           |
| `apps/frontend`       | `@devtools/frontend`   | Next.js static web dashboard built with Feature-Sliced Design v2.1.                          |
| `packages/core`       | `@devtools/core`       | Browser-safe domain schemas/errors (`.`) and Node/Bun host utilities (`./node`).             |
| `packages/db`         | `@devtools/db`         | Embedded SQLite (`bun:sqlite`), Drizzle ORM schemas, and bundled baseline migrations.        |
| `packages/browser`    | `@devtools/browser`    | Chromium Browser Resolution Waterfall, Managed Browser Cache, and headless Chrome sessions.  |
| `packages/lighthouse` | `@devtools/lighthouse` | In-process Lighthouse engine, Representative Run selection, diffing, and 3-tier persistence. |
| `site`                | `@devtools/site`       | Product Docs site built with Fumadocs (see [site/README.md](site/README.md)).                |

## Quick start

Requires [Bun](https://bun.sh) (see `packageManager` in [`package.json`](package.json)). For full contributor tooling (Mise, Python, `gh`, Playwright), see [Local setup](CONTRIBUTING.md#local-setup).

```bash
bun install       # Install workspace dependencies and Git hooks
bun run dev       # Start web dashboard (:3000) and API server (:4000)
bun run dev:site  # Start Product Docs site (:3001)
bun run fix       # Auto-fix safe lint rules and format files
bun run check     # Run full read-only verification suite
```

## Engineering Docs

| Document                                   | Read when                                                                              |
| :----------------------------------------- | :------------------------------------------------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)         | System topology, subsystem internals, or ADRs (`docs/adr/`).                           |
| [CODING_STANDARDS.md](CODING_STANDARDS.md) | TypeScript, package, CLI, API, frontend, or comment rules.                             |
| [TESTING.md](TESTING.md)                   | Unit, integration, E2E, Storybook tests, or test quality rules.                        |
| [REVIEW.md](REVIEW.md)                     | Verification commands, Git hooks, failure rules, and baseline triage.                  |
| [CONTRIBUTING.md](CONTRIBUTING.md)         | Local setup, contribution workflow, branches, worktrees, and AI-assisted contributing. |
| [GLOSSARY.md](GLOSSARY.md)                 | Canonical domain vocabulary and avoided synonyms.                                      |
| [SECURITY.md](SECURITY.md)                 | Vulnerability reporting, supported release lines, and automated security.              |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)   | Community participation and conduct expectations.                                      |

## License

MIT License. See [LICENSE](LICENSE).
