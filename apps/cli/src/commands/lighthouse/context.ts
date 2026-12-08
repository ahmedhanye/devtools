import type { EnvMap } from "@devtools/core";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import { getColors, isStreamTTY } from "../../shared/terminal";
import type { LighthouseCliContextDeps } from "./types";

/**
 * Resolved I/O, colorization, exit, and lazy store helpers for a Lighthouse CLI command.
 */
export interface LighthouseCliContext {
  pc: ReturnType<typeof getColors>;
  pcStdout: ReturnType<typeof getColors>;
  log: (chunk: string) => void;
  error: (chunk: string) => void;
  writeStderr: (chunk: string) => void;
  exit: (code?: number) => void;
  openStore: () => Promise<LighthouseStore>;
  closeStore: () => void;
}

function resolveOutputStream(
  override: ((chunk: string) => void) | undefined,
  output: LighthouseCliContextDeps["output"],
  method: "writeStdout" | "writeStderr",
  fallback: (chunk: string) => void,
): (chunk: string) => void {
  if (override) {
    return override;
  }
  if (output) {
    return (chunk: string) => output[method](chunk);
  }
  return fallback;
}

function resolveLighthouseIoPorts(deps?: LighthouseCliContextDeps) {
  const { log, error, writeStderr, exit, output } = deps ?? {};
  return {
    log: resolveOutputStream(log, output, "writeStdout", console.log),
    error: resolveOutputStream(error, output, "writeStderr", console.error),
    writeStderr: resolveOutputStream(
      writeStderr,
      output,
      "writeStderr",
      (chunk: string) => process.stderr.write(chunk),
    ),
    exit: (code = 1) => {
      if (exit) {
        exit(code);
        return;
      }
      process.exit(code);
    },
  };
}

/**
 * Resolves terminal colorization, output/error streams, exit handler, and lazy store loader
 * for Lighthouse CLI commands.
 *
 * @param options - Command options carrying optional `env` seam.
 * @param deps - Optional injected dependencies for hermetic testing.
 * @returns Initialized {@link LighthouseCliContext}.
 */
export function createLighthouseCliContext(
  options: { env?: EnvMap } = {},
  deps?: LighthouseCliContextDeps,
): LighthouseCliContext {
  const isStderrTTY =
    deps?.isStderrTTY ?? deps?.isTTY ?? isStreamTTY(process.stderr);
  const isStdoutTTY =
    deps?.isStdoutTTY ?? deps?.isTTY ?? isStreamTTY(process.stdout);
  const pc = getColors({
    env: options.env,
    isTTY: isStderrTTY,
  });
  const pcStdout = getColors({
    env: options.env,
    isTTY: isStdoutTTY,
  });

  return {
    pc,
    pcStdout,
    ...resolveLighthouseIoPorts(deps),
    openStore: async () => {
      if (!deps?.openStore) {
        throw new Error(
          "openStore dependency is required in Lighthouse CLI context",
        );
      }
      return await deps.openStore({ env: options.env });
    },
    closeStore: () => {
      deps?.closeStore?.();
    },
  };
}

/**
 * Opens the lazy {@link LighthouseStore} or prints a formatted connection error and exits with `1`.
 *
 * @param ctx - Active {@link LighthouseCliContext}.
 * @returns Active {@link LighthouseStore} instance or `null` after exiting on error.
 */
export async function connectRequiredLighthouseStore(
  ctx: LighthouseCliContext,
): Promise<LighthouseStore | null> {
  try {
    return await ctx.openStore();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.error(ctx.pc.red(`Error connecting to database: ${message}`));
    ctx.exit(1);
    return null;
  }
}
