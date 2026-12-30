import type { EnvMap } from "@devtools/core";
import type { OutputPort } from "@devtools/core/node";
import type {
  LighthouseIterationExecutor,
  LighthouseStore,
  RunLighthouseAuditOptions,
} from "@devtools/lighthouse/application";
import type {
  LighthouseAuditExecutionResult,
  LighthouseFormFactor,
  LighthouseThrottlingMethod,
} from "@devtools/lighthouse/contracts";

/**
 * Metric polarity determining whether higher or lower values represent improvement.
 */
export type MetricPolarity = "higher-is-better" | "lower-is-better";

/**
 * Standardized metric and category keys evaluated in performance budgets.
 */
export type EvaluatedMetricKey =
  | "performanceScore"
  | "accessibilityScore"
  | "bestPracticesScore"
  | "seoScore"
  | "lcpMs"
  | "cls"
  | "tbtMs"
  | "fcpMs"
  | "siMs"
  | "ttfbMs";

/**
 * Parsed rule item for `--fail-under`.
 */
export interface BudgetRule {
  key: EvaluatedMetricKey;
  label: string;
  threshold: number;
  polarity: MetricPolarity;
}

/**
 * Evaluation record for a single performance budget rule.
 */
export interface BudgetRuleEvaluation {
  key: EvaluatedMetricKey;
  label: string;
  threshold: number;
  actual: number | null;
  polarity: MetricPolarity;
  passed: boolean;
}

/**
 * Aggregate result of performance budget evaluation.
 */
export interface BudgetEvaluationResult {
  passed: boolean;
  failures: BudgetRuleEvaluation[];
  evaluations: BudgetRuleEvaluation[];
}

/**
 * Options for `devtools lighthouse <url>`.
 */
export interface LighthouseAuditCommandOptions {
  agent?: boolean | undefined;
  json?: boolean | undefined;
  failUnder?: string | string[] | undefined;
  runs?: number | undefined;
  formFactor?: LighthouseFormFactor | undefined;
  throttlingMethod?: LighthouseThrottlingMethod | undefined;
  chromePath?: string | undefined;
  sandbox?: boolean | undefined;
  disableSandbox?: boolean | undefined;
  artifactsDir?: string | undefined;
  categories?: string | undefined;
  env?: EnvMap | undefined;
  signal?: AbortSignal | undefined;
}

/**
 * Shared dependency injection seams across Lighthouse CLI commands (`audit`, `diff`, `list`, `open`).
 */
export interface LighthouseCliContextDeps {
  openStore?:
    | ((options?: {
        env?: EnvMap;
      }) => Promise<LighthouseStore> | LighthouseStore)
    | undefined;
  output?: OutputPort | undefined;
  log?: ((chunk: string) => void) | undefined;
  error?: ((chunk: string) => void) | undefined;
  writeStderr?: ((chunk: string) => void) | undefined;
  isStderrTTY?: boolean | undefined;
  isStdoutTTY?: boolean | undefined;
  isTTY?: boolean | undefined;
}

/**
 * Dependency injection seam for `devtools lighthouse <url>`.
 */
export interface LighthouseAuditCommandDeps extends LighthouseCliContextDeps {
  runAudit?:
    | ((
        options: RunLighthouseAuditOptions,
      ) => Promise<LighthouseAuditExecutionResult>)
    | undefined;
  signal?: AbortSignal | undefined;
  executor?: LighthouseIterationExecutor | undefined;
}

/**
 * Options for `devtools lighthouse list`.
 */
export interface LighthouseListCommandOptions {
  url?: string | undefined;
  formFactor?: LighthouseFormFactor | undefined;
  limit?: number | undefined;
  json?: boolean | undefined;
  env?: EnvMap | undefined;
}

/**
 * Dependency injection seam for `devtools lighthouse list`.
 */
export type LighthouseListCommandDeps = LighthouseCliContextDeps;

/**
 * Options for `devtools lighthouse diff <id1> <id2>`.
 */
export interface LighthouseDiffCommandOptions {
  json?: boolean | undefined;
  env?: EnvMap | undefined;
}

/**
 * Dependency injection seam for `devtools lighthouse diff`.
 */
export type LighthouseDiffCommandDeps = LighthouseCliContextDeps;

/**
 * Options for `devtools lighthouse open [id]`.
 */
export interface LighthouseOpenCommandOptions {
  env?: EnvMap | undefined;
}

/**
 * Dependency injection seam for `devtools lighthouse open`.
 */
export interface LighthouseOpenCommandDeps extends LighthouseCliContextDeps {
  spawnOpener?: ((path: string) => void | Promise<void>) | undefined;
  fileExists?: ((path: string) => boolean) | undefined;
  isHeadless?:
    | ((env?: EnvMap, platform?: NodeJS.Platform) => boolean)
    | undefined;
}
