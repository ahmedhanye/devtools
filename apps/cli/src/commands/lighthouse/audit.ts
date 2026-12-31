import type { RunLighthouseAuditOptions } from "@devtools/lighthouse/application";
import type {
  LighthouseAuditExecutionResult,
  LighthouseProgressEvent,
} from "@devtools/lighthouse/contracts";

import {
  evaluateBudgets,
  formatBudgetEvaluationMarkdown,
  formatBudgetEvaluationTerminal,
  parseBudgetRules,
} from "./budgets";
import {
  connectRequiredLighthouseStore,
  createLighthouseCliContext,
} from "./context";
import { formatAgentMarkdown } from "./formatters/agent";
import { formatJson } from "./formatters/json";
import { formatTerminalSummary } from "./formatters/terminal";
import type {
  LighthouseAuditCommandDeps,
  LighthouseAuditCommandOptions,
} from "./types";

function formatAuditOutput(
  auditOutput: LighthouseAuditExecutionResult,
  options: LighthouseAuditCommandOptions,
  formFactor: NonNullable<LighthouseAuditCommandOptions["formFactor"]>,
  budgetResult: ReturnType<typeof evaluateBudgets> | undefined,
  pcStdout: { env?: LighthouseAuditCommandOptions["env"]; isTTY?: boolean },
): string {
  const { normalized: run, previousRun } = auditOutput;
  if (options.json === true) {
    return formatJson(budgetResult ? { ...run, budget: budgetResult } : run);
  }
  if (options.agent === true) {
    const md = formatAgentMarkdown(run, formFactor);
    return budgetResult
      ? `${md}\n\n## Performance Budget\n\n${formatBudgetEvaluationMarkdown(budgetResult)}`
      : md;
  }
  const summary = formatTerminalSummary(run, previousRun ?? null, pcStdout);
  return budgetResult
    ? `${summary}\n${formatBudgetEvaluationTerminal(budgetResult, pcStdout)}`
    : summary;
}

function parseCategoriesOption(
  raw: string | undefined,
): RunLighthouseAuditOptions["categories"] {
  if (raw === undefined || raw.length === 0) return undefined;
  return raw
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
}

function tryParseBudgetOption(
  failUnder: LighthouseAuditCommandOptions["failUnder"],
  ctx: ReturnType<typeof createLighthouseCliContext>,
):
  | { readonly ok: true; readonly rules?: ReturnType<typeof parseBudgetRules> }
  | { readonly ok: false } {
  if (
    failUnder === undefined ||
    (typeof failUnder === "string" && failUnder.length === 0)
  ) {
    return { ok: true };
  }
  try {
    return { ok: true, rules: parseBudgetRules(failUnder) };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.writeStderr(ctx.pc.red(`Error parsing budget rules: ${message}\n`));
    return { ok: false };
  }
}

function createProgressReporter(
  ctx: ReturnType<typeof createLighthouseCliContext>,
): (event: LighthouseProgressEvent) => void {
  return (event) => {
    const runProgress =
      event.totalRuns !== undefined &&
      event.totalRuns > 1 &&
      event.runIndex !== undefined
        ? ` (run ${event.runIndex + 1}/${event.totalRuns})`
        : "";
    ctx.writeStderr(
      ctx.pc.dim(
        `[lighthouse] [${event.stage}] ${event.message}${runProgress}\n`,
      ),
    );
  };
}

function resolveDisableSandbox(
  options: LighthouseAuditCommandOptions,
): boolean | undefined {
  return (
    options.disableSandbox ?? (options.sandbox === false ? true : undefined)
  );
}

async function executeAuditWithErrorHandling(
  runAudit: (
    opts: RunLighthouseAuditOptions,
  ) => Promise<LighthouseAuditExecutionResult>,
  params: RunLighthouseAuditOptions,
  ctx: ReturnType<typeof createLighthouseCliContext>,
): Promise<
  | { readonly ok: true; readonly output: LighthouseAuditExecutionResult }
  | { readonly ok: false; readonly exitCode: number }
> {
  try {
    return { ok: true, output: await runAudit(params) };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.writeStderr(ctx.pc.red(`Error running Lighthouse audit: ${message}\n`));
    return { ok: false, exitCode: params.signal?.aborted === true ? 130 : 1 };
  }
}

/**
 * Executes the `devtools lighthouse <url>` command, returning the numeric exit code.
 */
export async function runLighthouseAuditCommand(
  url: string,
  options: LighthouseAuditCommandOptions = {},
  deps: LighthouseAuditCommandDeps = {},
): Promise<number> {
  const ctx = createLighthouseCliContext(options, deps);
  const formFactor = options.formFactor ?? "mobile";
  const parsedBudgets = tryParseBudgetOption(options.failUnder, ctx);
  if (!parsedBudgets.ok) return 1;

  let runAudit = deps.runAudit;
  if (!runAudit) {
    const store = await connectRequiredLighthouseStore(ctx);
    if (!store) return 1;
    runAudit = (opts: RunLighthouseAuditOptions) => store.runAudit(opts);
  }

  const auditSignal = options.signal ?? deps.signal;
  const execution = await executeAuditWithErrorHandling(
    runAudit,
    {
      url,
      formFactor,
      throttlingMethod: options.throttlingMethod ?? "simulate",
      runs: options.runs,
      categories: parseCategoriesOption(options.categories),
      chromePath: options.chromePath,
      disableSandbox: resolveDisableSandbox(options),
      artifactsDir: options.artifactsDir,
      env: options.env,
      ...(auditSignal ? { signal: auditSignal } : {}),
      onProgress: createProgressReporter(ctx),
      executor: deps.executor,
    },
    ctx,
  );
  if (!execution.ok) return execution.exitCode;

  const auditOutput = execution.output;
  const budgetResult =
    parsedBudgets.rules && parsedBudgets.rules.length > 0
      ? evaluateBudgets(
          auditOutput.normalized.scores,
          auditOutput.normalized.metrics,
          parsedBudgets.rules,
        )
      : undefined;

  ctx.log(
    formatAuditOutput(auditOutput, options, formFactor, budgetResult, {
      env: options.env,
      isTTY: deps.isStdoutTTY ?? deps.isTTY ?? false,
    }),
  );

  return budgetResult ? (budgetResult.passed ? 0 : 1) : 0;
}
