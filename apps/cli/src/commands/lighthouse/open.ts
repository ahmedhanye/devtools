import type { EnvMap } from "@devtools/core";
import type { LighthouseRunRecord } from "@devtools/lighthouse/contracts";
import { BunServices } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  connectRequiredLighthouseStore,
  createLighthouseCliContext,
} from "./context";
import { LighthouseOpenerError } from "./errors";
import type {
  LighthouseOpenCommandDeps,
  LighthouseOpenCommandOptions,
} from "./types";

/**
 * Detects whether the current execution context is a headless environment (CI or Linux without display server).
 */
export function defaultIsHeadless(
  env: EnvMap = {},
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (env.CI === "true" || env.CONTINUOUS_INTEGRATION === "true") {
    return true;
  }
  if (platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
    return true;
  }
  return false;
}

function selectOpenerCommand(
  filePath: string,
  platform: NodeJS.Platform,
): readonly [string, readonly string[]] {
  if (platform === "darwin") {
    return ["open", [filePath]];
  }
  if (platform === "win32") {
    return ["cmd.exe", ["/c", "start", "", filePath]];
  }
  return ["xdg-open", [filePath]];
}

/**
 * Spawns the appropriate OS-specific browser opener detached subprocess via `ChildProcessSpawner`.
 */
export const defaultSpawnOpenerEffect = (
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): Effect.Effect<
  void,
  LighthouseOpenerError,
  ChildProcessSpawner.ChildProcessSpawner
> => {
  const [cmd, args] = selectOpenerCommand(filePath, platform);
  return Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const command = ChildProcess.make(cmd, [...args], {
        detached: true,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      const handle = yield* spawner.spawn(command);
      yield* handle.unref;
    }),
  ).pipe(
    Effect.mapError(
      (err) =>
        new LighthouseOpenerError(
          `Failed to open report with ${cmd}: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        ),
    ),
  );
};

/**
 * Checks whether a report exists via custom seam or Effect `FileSystem`.
 */
function checkReportExistsEffect(
  reportPath: string,
  customExists: ((path: string) => boolean) | undefined,
): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  if (customExists) {
    return Effect.succeed(customExists(reportPath));
  }
  return Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.exists(reportPath).pipe(Effect.catch(() => Effect.succeed(false))),
  );
}

function invokeOpenerEffect(
  reportPath: string,
  customSpawnOpener: ((path: string) => void | Promise<void>) | undefined,
): Effect.Effect<
  void,
  LighthouseOpenerError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const attempt: Effect.Effect<
    void,
    unknown,
    ChildProcessSpawner.ChildProcessSpawner
  > = customSpawnOpener
    ? Effect.tryPromise({
        try: async () => {
          await customSpawnOpener(reportPath);
        },
        catch: (err) => err,
      })
    : defaultSpawnOpenerEffect(reportPath);
  return attempt.pipe(
    Effect.mapError((err) => {
      const cause = err instanceof Error ? err : undefined;
      return new LighthouseOpenerError(
        `Failed to launch browser viewer: ${cause ? cause.message : String(err)}`,
        cause ? { cause } : undefined,
      );
    }),
  );
}

/**
 * Effectful `devtools lighthouse open [id]` command returning numeric exit code.
 */
export const runLighthouseOpenCommandEffect = (
  id: string | undefined,
  options: LighthouseOpenCommandOptions = {},
  deps: LighthouseOpenCommandDeps = {},
): Effect.Effect<
  number,
  never,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const ctx = createLighthouseCliContext(options, deps);
    const { pc, pcStdout, log, error } = ctx;
    const isHeadless = deps.isHeadless ?? defaultIsHeadless;

    const store = yield* Effect.promise(() =>
      connectRequiredLighthouseStore(ctx),
    );
    if (!store) {
      return 1;
    }

    const runResult = yield* Effect.tryPromise({
      try: () => store.getRun(id),
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
    }).pipe(Effect.result);

    if (runResult._tag === "Failure") {
      error(pc.red(runResult.failure.message));
      return 1;
    }
    const run: LighthouseRunRecord = runResult.success;

    const reportExists = yield* checkReportExistsEffect(
      run.htmlReportPath,
      deps.fileExists,
    );
    if (!reportExists) {
      error(
        pc.red(
          `Report artifact file not found at: ${run.htmlReportPath}. The file may have been moved or cleaned up.`,
        ),
      );
      return 1;
    }

    if (isHeadless(options.env)) {
      log(`file://${run.htmlReportPath}`);
      return 0;
    }

    const openResult = yield* invokeOpenerEffect(
      run.htmlReportPath,
      deps.spawnOpener,
    ).pipe(Effect.result);

    if (openResult._tag === "Failure") {
      error(pc.red(openResult.failure.message));
      return openResult.failure.exitCode;
    }

    log(
      pcStdout.green(
        `Opening Lighthouse HTML report at:\n  ${run.htmlReportPath}`,
      ),
    );
    return 0;
  });

/**
 * Executes the `devtools lighthouse open [id]` command, returning the exit code.
 */
export async function runLighthouseOpenCommand(
  id: string | undefined,
  options: LighthouseOpenCommandOptions = {},
  deps: LighthouseOpenCommandDeps = {},
): Promise<number> {
  return Effect.runPromise(
    runLighthouseOpenCommandEffect(id, options, deps).pipe(
      Effect.provide(BunServices.layer),
    ),
  );
}
