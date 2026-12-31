import { LighthouseFormFactorSchema } from "@devtools/lighthouse/schemas";
import * as Schema from "effect/Schema";

import {
  connectRequiredLighthouseStore,
  createLighthouseCliContext,
  type LighthouseCliContext,
} from "./context";
import { formatJson } from "./formatters/json";
import { formatTerminalList } from "./formatters/terminal";
import type {
  LighthouseListCommandDeps,
  LighthouseListCommandOptions,
} from "./types";

function validateListOptions(
  options: LighthouseListCommandOptions,
  ctx: LighthouseCliContext,
): boolean {
  const rawFormFactor: string | undefined = options.formFactor;
  if (
    rawFormFactor !== undefined &&
    !Schema.is(LighthouseFormFactorSchema)(rawFormFactor)
  ) {
    ctx.error(
      ctx.pc.red(
        `Invalid form-factor "${rawFormFactor}": must be "mobile" or "desktop"`,
      ),
    );
    return false;
  }

  if (
    options.limit !== undefined &&
    (!Number.isInteger(options.limit) || options.limit < 0)
  ) {
    ctx.error(
      ctx.pc.red(
        `Invalid limit "${options.limit}": must be a non-negative integer`,
      ),
    );
    return false;
  }

  return true;
}

/**
 * Executes the `devtools lighthouse list` command, returning the numeric exit code.
 */
export async function runLighthouseListCommand(
  options: LighthouseListCommandOptions = {},
  deps: LighthouseListCommandDeps = {},
): Promise<number> {
  const ctx = createLighthouseCliContext(options, deps);

  if (!validateListOptions(options, ctx)) {
    return 1;
  }

  const store = await connectRequiredLighthouseStore(ctx);
  if (!store) {
    return 1;
  }

  try {
    const runs = await store.listRuns({
      ...(options.url !== undefined ? { url: options.url } : {}),
      ...(options.formFactor !== undefined
        ? { formFactor: options.formFactor }
        : {}),
      limit: options.limit ?? 10,
    });

    ctx.log(
      options.json === true
        ? formatJson(runs)
        : formatTerminalList(runs, {
            env: options.env,
            isTTY: deps.isStdoutTTY ?? deps.isTTY ?? false,
          }),
    );
    return 0;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.error(ctx.pc.red(`Error retrieving audit runs: ${message}`));
    return 1;
  }
}
