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
    ctx.exit(1);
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
    ctx.exit(1);
    return false;
  }

  return true;
}

/**
 * Executes the `devtools lighthouse list` command, listing recent audit runs from SQLite.
 *
 * @param options - Parsed CLI list options.
 * @param deps - Injected dependencies for hermetic testing.
 */
export async function runLighthouseListCommand(
  options: LighthouseListCommandOptions = {},
  deps?: LighthouseListCommandDeps,
): Promise<void> {
  const ctx = createLighthouseCliContext(options, deps);

  if (!validateListOptions(options, ctx)) {
    return;
  }

  const store = await connectRequiredLighthouseStore(ctx);
  if (!store) {
    return;
  }

  let exitCode: number | undefined;
  try {
    const runs = store.listRuns({
      url: options.url,
      formFactor: options.formFactor,
      limit: options.limit ?? 10,
    });

    ctx.log(options.json ? formatJson(runs) : formatTerminalList(runs));
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.error(ctx.pc.red(`Error retrieving audit runs: ${message}`));
    exitCode = 1;
  } finally {
    ctx.closeStore();
  }

  if (exitCode !== undefined) {
    ctx.exit(exitCode);
  }
}
