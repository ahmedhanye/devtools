import type { EnvMap } from "@devtools/core";
import type { OutputPort } from "@devtools/core/node";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import { InvalidArgumentError, Option, type Command } from "commander";
import type {
  LighthouseAuditCommandDeps,
  LighthouseAuditCommandOptions,
  LighthouseDiffCommandDeps,
  LighthouseDiffCommandOptions,
  LighthouseListCommandDeps,
  LighthouseListCommandOptions,
  LighthouseOpenCommandDeps,
  LighthouseOpenCommandOptions,
} from "./types";

/**
 * Injectable action handlers and composition-root host dependencies for testing
 * Commander argument parsing and DB/signal wiring.
 */
export interface LighthouseCommandHandlers {
  openStore?: (options?: {
    env?: EnvMap;
  }) => Promise<LighthouseStore> | LighthouseStore;
  closeStore?: () => void;
  signal?: AbortSignal;
  output?: OutputPort;
  exit?: (code: number) => void;
  env?: EnvMap;
  runAudit?: (
    url: string,
    options?: LighthouseAuditCommandOptions,
    deps?: LighthouseAuditCommandDeps,
  ) => Promise<void>;
  runList?: (
    options: LighthouseListCommandOptions,
    deps?: LighthouseListCommandDeps,
  ) => Promise<void>;
  runDiff?: (
    id1: string,
    id2: string,
    options: LighthouseDiffCommandOptions,
    deps?: LighthouseDiffCommandDeps,
  ) => Promise<void>;
  runOpen?: (
    id?: string,
    options?: LighthouseOpenCommandOptions,
    deps?: LighthouseOpenCommandDeps,
  ) => Promise<void>;
}

function buildActionDeps(
  handlers: LighthouseCommandHandlers,
): LighthouseAuditCommandDeps | undefined {
  const { openStore, closeStore, signal, output, exit } = handlers;
  if (!openStore && !closeStore && !signal && !output && !exit) {
    return undefined;
  }
  return { openStore, closeStore, signal, output, exit };
}

function mergeEnvOption<TOpts extends { env?: EnvMap }>(
  options: TOpts,
  env?: EnvMap,
): TOpts {
  return env && !options.env ? { ...options, env } : options;
}

function resolveSubcommandOptions<TOpts extends { env?: EnvMap }>(
  options: TOpts,
  cmd: Command,
  env?: EnvMap,
): TOpts {
  return mergeEnvOption({ ...cmd.parent?.opts(), ...options }, env);
}

async function runWithOptionalDeps<TDeps>(
  run: (deps?: TDeps) => Promise<void>,
  deps: TDeps | undefined,
): Promise<void> {
  await (deps ? run(deps) : run());
}

function collectRules(val: string, memo: string[] = []): string[] {
  memo.push(val);
  return memo;
}

/**
 * Registers the `devtools lighthouse` subcommand suite (`<url>`, `list`, `diff`, `open`)
 * on the Commander program using lazy dynamic imports inside action handlers.
 *
 * @param program - Root Commander `Command` instance.
 * @param handlers - Optional action handler overrides for hermetic testing.
 * @returns Configured `lighthouse` subcommand instance.
 */
export function registerLighthouseCommands(
  program: Command,
  handlers: LighthouseCommandHandlers = {},
): Command {
  const sharedDeps = buildActionDeps(handlers);

  const lighthouse = program
    .command("lighthouse")
    .description(
      "Execute Lighthouse performance audits and query audit history",
    )
    .argument("[url]", "Target URL to audit (http:// or https://)")
    .option(
      "--agent",
      "Format output for AI coding agents (~500 tokens, zero ANSI)",
    )
    .option("--json", "Emit machine-readable JSON output to stdout")
    .option(
      "-f, --fail-under <rules>",
      "Assert performance budgets (e.g. perf:90,lcp:2500)",
      collectRules,
    )
    .option("-r, --runs <number>", "Number of audit runs to perform", (val) => {
      const trimmed = val.trim();
      if (!/^\d+$/.test(trimmed)) {
        throw new InvalidArgumentError(
          `Invalid runs "${val}": must be a positive integer`,
        );
      }
      const parsed = Number.parseInt(trimmed, 10);
      if (parsed < 1) {
        throw new InvalidArgumentError(
          `Invalid runs "${val}": must be a positive integer`,
        );
      }
      return parsed;
    })
    .option(
      "--form-factor <mobile|desktop>",
      "Device emulation form factor (default: mobile)",
    )
    .option(
      "--throttling-method <simulate|devtools|provided>",
      "Network and CPU throttling method (default: simulate)",
    )
    .option("--chrome-path <path>", "Custom Chromium binary path override")
    .option("--no-sandbox", "Disable Chromium sandboxing")
    .option(
      "--artifacts-dir <dir>",
      "Custom directory to store report artifacts",
    )
    .option(
      "--categories <categories>",
      "Comma-separated list of Lighthouse categories to audit",
    )
    .action(
      async (
        url: string | undefined,
        options: LighthouseAuditCommandOptions,
      ) => {
        if (!url) {
          lighthouse.outputHelp();
          return;
        }
        const runAudit =
          handlers.runAudit ??
          (await import("./audit")).runLighthouseAuditCommand;
        await runWithOptionalDeps(
          (d) => runAudit(url, mergeEnvOption(options, handlers.env), d),
          sharedDeps,
        );
      },
    );

  lighthouse
    .command("list")
    .description("List historical Lighthouse audit runs from SQLite")
    .option("-u, --url <url>", "Filter runs by target URL")
    .addOption(
      new Option(
        "-m, --form-factor <mobile|desktop>",
        "Filter runs by emulation form factor",
      ).choices(["mobile", "desktop"]),
    )
    .option(
      "-l, --limit <number>",
      "Maximum number of runs to return (default: 10)",
      (val) => {
        const trimmed = val.trim();
        if (!/^\d+$/.test(trimmed)) {
          throw new InvalidArgumentError(
            `Invalid limit "${val}": must be a non-negative integer`,
          );
        }
        return Number.parseInt(trimmed, 10);
      },
    )
    .option("--json", "Output audit records as JSON")
    .action(async (options: LighthouseListCommandOptions, cmd: Command) => {
      const runList =
        handlers.runList ?? (await import("./list")).runLighthouseListCommand;
      await runWithOptionalDeps(
        (d) => runList(resolveSubcommandOptions(options, cmd, handlers.env), d),
        sharedDeps,
      );
    });

  lighthouse
    .command("diff <id1> <id2>")
    .description(
      "Display score, CWV, and insight deltas between two audit runs",
    )
    .option("--json", "Output pairwise differences as JSON")
    .action(
      async (
        id1: string,
        id2: string,
        options: LighthouseDiffCommandOptions,
        cmd: Command,
      ) => {
        const runDiff =
          handlers.runDiff ?? (await import("./diff")).runLighthouseDiffCommand;
        await runWithOptionalDeps(
          (d) =>
            runDiff(
              id1,
              id2,
              resolveSubcommandOptions(options, cmd, handlers.env),
              d,
            ),
          sharedDeps,
        );
      },
    );

  lighthouse
    .command("open [id]")
    .description(
      "Open the standalone HTML report artifact in the default browser",
    )
    .action(
      async (
        id: string | undefined,
        options: LighthouseOpenCommandOptions,
        cmd: Command,
      ) => {
        const runOpen =
          handlers.runOpen ?? (await import("./open")).runLighthouseOpenCommand;
        await runWithOptionalDeps(
          (d) =>
            runOpen(
              id,
              resolveSubcommandOptions(options, cmd, handlers.env),
              d,
            ),
          sharedDeps,
        );
      },
    );

  return lighthouse;
}
