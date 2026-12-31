import type { EnvMap } from "@devtools/core";
import type { LighthouseStore } from "@devtools/lighthouse/application";

import { getColors } from "../../shared/terminal";
import type { LighthouseCliContextDeps } from "./types";

/**
 * Resolved I/O, colorization, and lazy store helpers for a Lighthouse CLI command.
 */
export interface LighthouseCliContext {
  pc: ReturnType<typeof getColors>;
  pcStdout: ReturnType<typeof getColors>;
  log: (chunk: string) => void;
  error: (chunk: string) => void;
  writeStderr: (chunk: string) => void;
  openStore: () => Promise<LighthouseStore>;
}

function resolveOutputStream(
  override: ((chunk: string) => void) | undefined,
  output: LighthouseCliContextDeps["output"],
  method: "writeStdout" | "writeStderr",
): (chunk: string) => void {
  if (override) {
    return override;
  }
  if (output) {
    return (chunk: string) => {
      output[method](chunk);
    };
  }
  return () => {};
}

/**
 * Resolves terminal colorization, output/error streams, and lazy store loader
 * for Lighthouse CLI commands.
 */
export function createLighthouseCliContext(
  options: { env?: EnvMap | undefined } = {},
  deps: LighthouseCliContextDeps = {},
): LighthouseCliContext {
  const isStderrTTY = deps.isStderrTTY ?? deps.isTTY ?? false;
  const isStdoutTTY = deps.isStdoutTTY ?? deps.isTTY ?? false;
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
    log: resolveOutputStream(deps.log, deps.output, "writeStdout"),
    error: resolveOutputStream(deps.error, deps.output, "writeStderr"),
    writeStderr: resolveOutputStream(
      deps.writeStderr,
      deps.output,
      "writeStderr",
    ),
    openStore: async () => {
      if (!deps.openStore) {
        throw new Error(
          "openStore dependency is required in Lighthouse CLI context",
        );
      }
      return deps.openStore(
        options.env !== undefined ? { env: options.env } : undefined,
      );
    },
  };
}

/**
 * Opens the lazy {@link LighthouseStore} or prints a formatted connection error and returns `null`.
 */
export async function connectRequiredLighthouseStore(
  ctx: LighthouseCliContext,
): Promise<LighthouseStore | null> {
  try {
    return await ctx.openStore();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.error(ctx.pc.red(`Error connecting to database: ${message}`));
    return null;
  }
}
