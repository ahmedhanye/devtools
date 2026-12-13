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

Windows and Alpine/musl Linux are not currently supported. To uninstall the binary, run `rm -f ~/.local/bin/devtools` (or `rm -f "$DEVTOOLS_INSTALL_DIR/devtools"` if you customized the install directory). Optionally run `rm -rf ~/.devtools`. Warning: this permanently deletes your local database and saved Lighthouse reports. For updates (`devtools update`), browser setup, and CLI command references, see the [Product Docs](https://ahmedhanye.github.io/devtools/).

## Workspaces

| Directory             | Package                | Responsibility                                                                                       |
| :-------------------- | :--------------------- | :--------------------------------------------------------------------------------------------------- |
| `apps/cli`            | `@devtools/cli`        | Command-line interface and local Daemon host (`devtools web`, `browser`, `lighthouse`, `update`).    |
| `apps/api`            | `@devtools/api`        | In-process Hono HTTP API mounted under `/api/*`.                                                     |
| `apps/frontend`       | `@devtools/frontend`   | Next.js web dashboard built with Feature-Sliced Design v2.1 and exported as static assets.           |
| `packages/core`       | `@devtools/core`       | Browser-safe domain schemas and error constants (`.`) plus Node/Bun host utilities (`./node`).       |
| `packages/db`         | `@devtools/db`         | Embedded SQLite (`bun:sqlite`) handle pool, Drizzle ORM schemas, and bundled baseline migrations.    |
| `packages/browser`    | `@devtools/browser`    | Chromium Browser Resolution Waterfall, Managed Browser Cache, and headless Chrome session ownership. |
| `packages/lighthouse` | `@devtools/lighthouse` | In-process Lighthouse audit engine, Representative Run selection, diffing, and 3-tier persistence.   |
| `site`                | `@devtools/site`       | Product Docs platform built with Fumadocs.                                                           |

## Quick start

### Prerequisites

- [Bun](https://bun.sh) (see `packageManager` in [`package.json`](package.json))

### Setup and verification

```bash
# Install workspace dependencies and Git hooks
bun install

# Start the web dashboard (:3000) and API dev server (:4000) together
bun run dev

# Start the Product Docs site (:3001)
bun run dev:site

# Run linters, boundary checks, typechecks, architecture gates, coverage, and binary smoke checks
bun run verify
```

## Engineering Docs

| Document                                   | Read when                                                                              |
| :----------------------------------------- | :------------------------------------------------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)         | Navigating system design, monorepo layout, subsystem internals, or ADRs (`docs/adr/`). |
| [CODING_STANDARDS.md](CODING_STANDARDS.md) | Writing TypeScript, packages, CLI commands, API routes, frontend code, or TSDoc.       |
| [TESTING.md](TESTING.md)                   | Authoring unit, integration, E2E, or Storybook tests and checking test anti-patterns.  |
| [REVIEW.md](REVIEW.md)                     | Running path-scoped verification commands, commit hooks, or Fallow baseline checks.    |
| [CONTRIBUTING.md](CONTRIBUTING.md)         | Managing issues, commits, pull requests, pushes, review replies, or releases.          |
| [GLOSSARY.md](GLOSSARY.md)                 | Checking canonical domain terms and avoided synonyms across bounded contexts.          |
| [SECURITY.md](SECURITY.md)                 | Reporting a security vulnerability or checking supported release lines.                |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)   | Reviewing community participation and conduct expectations.                            |

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
