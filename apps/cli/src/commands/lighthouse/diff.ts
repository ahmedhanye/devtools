import type { LighthouseStore } from "@devtools/lighthouse/application";

import {
  connectRequiredLighthouseStore,
  createLighthouseCliContext,
} from "./context";
import { formatJson } from "./formatters/json";
import { formatTerminalDiff } from "./formatters/terminal-diff";
import type {
  LighthouseDiffCommandDeps,
  LighthouseDiffCommandOptions,
} from "./types";

/**
 * Executes the `devtools lighthouse diff <id1> <id2>` command, returning the numeric exit code.
 */
export async function runLighthouseDiffCommand(
  id1: string,
  id2: string,
  options: LighthouseDiffCommandOptions = {},
  deps: LighthouseDiffCommandDeps = {},
): Promise<number> {
  const ctx = createLighthouseCliContext(options, deps);
  const { pc, log, error } = ctx;

  const store = await connectRequiredLighthouseStore(ctx);
  if (!store) {
    return 1;
  }

  let diffResult: Awaited<ReturnType<LighthouseStore["diffRuns"]>>;
  try {
    diffResult = await store.diffRuns(id1, id2);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    error(pc.red(`Error resolving audit runs: ${message}`));
    return 1;
  }

  const { baseline: run1, comparison: run2, deltas } = diffResult;

  if (options.json === true) {
    log(formatJson({ baseline: run1, comparison: run2, deltas }));
  } else {
    log(
      formatTerminalDiff(run1, run2, deltas.insights, {
        env: options.env,
        isTTY: deps.isStdoutTTY ?? deps.isTTY ?? false,
      }),
    );
  }
  return 0;
}
