# Integration testing

Patterns for authoring gray-box integration tests (`*.integration.test.ts` via `test:integration`) across portless Effect HTTP routes, ephemeral Daemons, `:memory:` SQLite stores, and cross-package adapter seams. See [`TESTING.md`](../../TESTING.md#test-level-separation-and-file-naming) for test level rules and [`README.md`](../../README.md#workspaces) for workspace paths.

## 1. Portless HTTP routes and security middleware (`apps/api`)

Instantiate isolated apps via `createApp()` from `apps/api/src/index.ts` and invoke `executeApiRequest(app.httpEffect, ...)` (`apps/api/tests/http-test-helper.ts`) directly in memory without binding TCP ports. `executeApiRequest` runs `HttpEffect.toHandled` with `HttpServerRequest.fromWeb(req).modify({ remoteAddress })` instead of `HttpRouter.toWebHandler` so simulated peer IPs are preserved (see [ADR 0010](../adr/0010-effect-v4-runtime-baseline-and-bun-composition.md)). Validate all payloads with Effect v4 schemas (`HealthResponseSchema`, `ApiErrorResponseSchema`, `@devtools/lighthouse/schemas`) and `STRICT_DECODE_OPTIONS`:

```ts
const app = createApp();
const res = await executeApiRequest(app.httpEffect, "/api/health");
expect(res.status).toBe(200);
expect(
  Schema.decodeUnknownSync(
    HealthResponseSchema,
    STRICT_DECODE_OPTIONS,
  )(await res.json()).status,
).toBe("ok");
```

- **Raw wire probes:** `executeApiRequest()`, `fetch()`, and default `curl` normalize URL paths and restrict headers client-side. Use raw `node:http` sockets or `curl --path-as-is` when probing encoded path traversal (`/%2e%2e/`, `/%252e%252e/`), malformed percent-encoding, or spoofed `Host`/`Origin` headers so the payload reaches the server unmodified.
- **Reference suites:** `apps/api/tests/health.integration.test.ts`, `apps/api/tests/db-compatibility.integration.test.ts`, `apps/api/tests/lighthouse.integration.test.ts`, `apps/api/tests/lighthouse-sse.integration.test.ts`, `apps/api/tests/routes-db-free.integration.test.ts`, `apps/api/tests/server.integration.test.ts`.

## 2. Ephemeral Daemon lifecycle (`apps/cli`)

Start the Daemon via `startDaemon({ port: 0, host: "127.0.0.1" })` so the OS assigns a free ephemeral port (`daemon.port`), and always call `await activeDaemon.stop()` in `afterEach`:

```ts
afterEach(async () => {
  await activeDaemon?.stop();
  activeDaemon = null;
});
```

- **Reference suites:** `apps/cli/tests/daemon.integration.test.ts`, `apps/cli/tests/lighthouse.integration.test.ts`.

## 3. In-memory SQLite database handles (`packages/db`)

Use `createManagedDatabase({ memory: true })` (disposed via `await managed.dispose()`) or `Database.live({ memory: true })` inside `Effect.scoped` to verify lazy schema initialization, rollback on throwing `db.write()` transactions, guarded nested savepoints, and scope disposal with zero disk side effects:

```ts
const managed = createManagedDatabase({ memory: true });
try {
  await expect(
    Effect.runPromise(
      managed.db.write((tx) => {
        tx.insert(systemMetadata)
          .values({ key: "k", value: "v", updatedAt: new Date() })
          .run();
        throw new Error("Abort");
      }),
    ),
  ).rejects.toThrow("Abort");
  const row = await Effect.runPromise(
    managed.db.read((db) =>
      db.select().from(systemMetadata).where(eq(systemMetadata.key, "k")).get(),
    ),
  );
  expect(row).toBeUndefined();
} finally {
  await managed.dispose();
}
```

- **Reference suite:** `packages/db/tests/db.integration.test.ts`.

## 4. Cross-package adapter and store seams (`packages/browser`, `packages/lighthouse`)

- **Injectable external seams.** Inject fake probes, HTTP fetchers, or Chrome launch/iteration ports at adapter boundaries (`packages/browser/src/detector.ts`, `packages/browser/src/installer.ts`, `packages/lighthouse/src/application/execute-batch.ts`, `packages/lighthouse/src/infra/runtime/iteration.ts`) rather than downloading browser archives or launching real Chrome during integration runs.
- **Store round-trips.** Exercise `createLighthouseStore({ db, artifactsDir })` over `createManagedDatabase({ memory: true })` (`insertRun`, `getRun`, `listRunsWithTotal`, `diffRuns`, `resolveReportHtmlPath`, `persistBatch`) against an isolated `:memory:` database and temporary `artifactsDir` to verify short-ID prefix range lookups, warm Audit Summaries, and cold Report Artifact rollback on failure.
- **Reference suites:** `packages/browser/tests/detector.integration.test.ts`, `packages/browser/tests/installer.integration.test.ts`, `packages/lighthouse/tests/runner.integration.test.ts`, `packages/lighthouse/tests/runs.integration.test.ts`.
