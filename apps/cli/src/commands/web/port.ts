import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

/**
 * Probes whether a TCP port is currently available for binding on the specified hostname
 * using `BunHttpServer.make` inside a scoped Effect that awaits listener shutdown.
 *
 * @remarks
 * Port `0` (ephemeral OS-assigned port) is always treated as available.
 * Ports outside the valid `1–65535` range return `false`.
 *
 * @param port - TCP port number to probe.
 * @param hostname - Interface hostname or IP address to test binding against. Defaults to `"127.0.0.1"`.
 * @returns Promise resolving to `true` if a temporary socket can bind to `hostname:port`, `false` otherwise.
 */
export async function isPortAvailable(
  port: number,
  hostname: string = "127.0.0.1",
): Promise<boolean> {
  if (port === 0) {
    return true;
  }
  if (port < 1 || port > 65535) {
    return false;
  }
  const probe = Effect.gen(function* () {
    const scope = yield* Scope.make();
    const result = yield* BunHttpServer.make({
      port,
      hostname,
      gracefulShutdownTimeout: Duration.zero,
    }).pipe(Effect.provideService(Scope.Scope, scope), Effect.exit);
    yield* Scope.close(scope, Exit.void);
    return Exit.isSuccess(result);
  }).pipe(Effect.provide(BunHttpServer.layerHttpServices));
  return Effect.runPromise(probe);
}

/**
 * Scans sequentially upward from `startPort + 1` to locate the next available TCP port.
 *
 * @param startPort - Occupied port number from which the upward scan begins.
 * @param hostname - Interface hostname or IP address to test binding against. Defaults to `"127.0.0.1"`.
 * @param maxAttempts - Maximum number of sequential ports to probe. Defaults to `100`.
 * @returns Promise resolving to the first available TCP port number, or `null` if none is found within range.
 */
export async function findNextAvailablePort(
  startPort: number,
  hostname: string = "127.0.0.1",
  maxAttempts: number = 100,
): Promise<number | null> {
  if (startPort < 1 || startPort >= 65535) {
    return null;
  }
  const maxPort = Math.min(startPort + maxAttempts, 65535);
  for (let candidate = startPort + 1; candidate <= maxPort; candidate++) {
    // oxlint-disable-next-line no-await-in-loop -- Must probe candidate ports sequentially and return the first available
    if (await isPortAvailable(candidate, hostname)) {
      return candidate;
    }
  }
  return null;
}
