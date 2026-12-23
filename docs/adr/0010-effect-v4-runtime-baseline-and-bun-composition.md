---
status: accepted
date: 2026-12-22
---

# Effect v4 runtime baseline and Bun composition

Empirical compilation under `bun@1.4.5` confirms that `effect@4.2.1` and `@effect/platform-bun@4.2.1` compile and run cleanly as standalone bytecode ESM binaries using the flags from [ADR 0008](0008-standalone-binary-packaging-and-release-verification.md) (`minify: true`, `bytecode: true`, `format: "esm"`, `/$bunfs/root/` asset embedding, and all four `autoload*` flags set to `false`). DevTools adopts Effect v4.2+ with GA subpath imports only, explicit `ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true })` injection, single-port `BunHttpServer` composition with a custom static catch-all route, native `bun:test` with `effect/testing/TestClock`, and lockstep caret-range upgrades.

## Decisions

- **GA subpaths and stability tiers.** Import only GA subpaths (`effect/Schema`, `effect/cli`, `effect/http`, `effect/sql`, `effect/FileSystem`, `effect/Path`, `effect/testing/TestClock`) and use `Context.Service`. Never import beta/RC paths (`effect/unstable/*` or `ServiceMap`), which do not exist in Effect 4.0+ GA. Treat `effect/Schema`, `effect/Context`, `effect/ConfigProvider`, `effect/Layer`, `effect/Scope`, and `effect/testing/TestClock` as `@stability stable` (major-only breaks). Treat `effect/cli`, `effect/http`, `effect/http-api`, `effect/sql`, `effect/FileSystem`, `effect/Path`, and `@effect/platform-bun` as `@stability unstable` (minor-release breaks permitted).
- **Single-port HTTP and static serving.** In production, `BunHttpServer` owns the loopback Daemon port and mounts `/api/*` routes alongside a custom Effect catch-all route that resolves the asset directory via `resolveStaticDir` (preserving `--static-dir`, `DEVTOOLS_STATIC_DIR`, and embedded `/$bunfs/root/out`) and delegates serving to `serveStaticAsset`. `BunServerRequest.remoteAddress` and `.peerAddress` expose `Option.fromNullishOr(bunServer.requestIP(source)?.address)`, while `isTrustedLoopbackPeer` retains local network interface matching for container and gVisor NAT addresses. Keep route handlers interruptible so client disconnects abort the request fiber and trigger `Stream.onExit` SSE cleanup. In portless API integration tests, use `HttpRouter.toWebHandler` (`disableLogger: true`) and inject test peer addresses via `req.modify({ remoteAddress: Option.some(...) })`.
- **Explicit environment injection.** Always build config providers with `ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true })` (`@stability stable`) instead of ambient `ConfigProvider.fromEnv()`. Passing `{ preserveEmptyStrings: true }` keeps literal empty strings as explicit values instead of treating them as missing, preserving existing `PORT`, `HOST`, and `DEVTOOLS_STATIC_DIR` empty-string validation failures rather than silently falling back to defaults. Ambient `fromEnv()` falls back to `{ ...globalThis.process?.env, ...import.meta?.env }`, which preserves literal `import.meta?.env` in Bun builds (`oven-sh/bun#21084`, `oven-sh/bun#21097`, `Effect-TS/effect#11922`, `Effect-TS/effect#11974`) and violates the `node/no-process-env` seam rule.
- **Native test runner.** Run Effect tests under `bun:test` with `effect/testing/TestClock` rather than `@effect/vitest`, which has open `bun test` incompatibilities (`oven-sh/bun#50504`, `oven-sh/bun#49496`, `oven-sh/bun#50473`).
- **Lockstep caret-range upgrades.** Declare synchronized caret ranges (`^4.2.1`) across `effect` and `@effect/*`. When Effect packages are added, configure a dedicated `effect` group in `.github/dependabot.yml` (`patterns: ["effect", "@effect/*"]`, `update-types: ["minor", "patch"]`) ahead of the general `dependencies` group so Dependabot's first-match-wins ordering keeps lockstep Effect updates separate from unrelated dependency pull requests.

## Considered options

- **`HttpStaticServer` from `effect/http`:** Rejected because it lacks `<path>.html` clean-URL resolution, `404.html` fallback response bodies, and per-path `Cache-Control` headers (`no-cache` for HTML versus `public, max-age=31536000, immutable` for `/_next/static/*`).
- **Ambient `ConfigProvider.fromEnv()`:** Rejected because optional chaining over `import.meta?.env` is left un-inlined by Bun's bundler, creating classic-script syntax errors and breaking explicit environment seam injection.
- **`@effect/vitest`:** Rejected because open `bun test` incompatibilities break `@effect/vitest` modifiers and lifecycle hooks.
- **Exact or tilde pins for Effect packages:** Rejected in favor of synchronized caret ranges grouped in Dependabot so minor-release updates on `@stability unstable` modules land together cleanly rather than stalling behind manual pin bumps.
- **Updating `CODING_STANDARDS.md` immediately:** Rejected so `CODING_STANDARDS.md` continues documenting the live Zod, Hono, and Commander stack until downstream migration slices replace each layer.

## Consequences

- This spike does not install `effect` or `@effect/platform-bun` in the repository or commit throwaway scripts, preserving `.fallowrc.json` `unusedDependencies: 0`.
- Downstream migration slices adopt Effect incrementally: schema and tooling setup (including the `AGENTS.md` pointer to `node_modules/effect/AGENTS.md` and the Dependabot `effect` group), `BunHttpServer` HTTP mounting and `HttpRouter.toWebHandler` tests, and `effect/cli`.
- Drizzle synchronous transaction constraints and updates to [ADR 0006](0006-embedded-sqlite-lifecycle-and-scoped-teardown.md) and [ADR 0009](0009-cli-database-preflight-and-backup-backed-upgrades.md) remain separate from this ADR.
- `BunHttpServer.make` defaults `idleTimeout: 0` globally on the loopback server so SSE streams do not time out, which also leaves idle keep-alive connections open until closed.
- Typechecking stays on `tsc --noEmit` rather than `bun check`, which has an open generic `Effect.fn` inference defect (`oven-sh/bun#51410`).
- Cross-OS compiled binary checks (macOS `codesign`, Linux arm64) and full `devtools` bundle measurements run through the existing Tier 1 and Tier 2 binary verification pipelines in [ADR 0008](0008-standalone-binary-packaging-and-release-verification.md) once Effect replaces live application code.
