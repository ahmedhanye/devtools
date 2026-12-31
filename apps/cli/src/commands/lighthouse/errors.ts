import * as Schema from "effect/Schema";

/**
 * CLI-specific command errors for the Lighthouse subcommand suite.
 */

/**
 * Tagged error raised when a performance budget rule fails parsing or validation.
 */
export class InvalidBudgetRuleError extends Schema.TaggedError<
  InvalidBudgetRuleError,
  { readonly brand: unique symbol }
>()("InvalidBudgetRuleError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"INVALID_BUDGET_RULE"`). */
  readonly code = "INVALID_BUDGET_RULE" as const;
}

/**
 * Tagged error raised when spawning the system viewer to open an HTML report fails.
 */
export class LighthouseOpenerError extends Schema.TaggedError<
  LighthouseOpenerError,
  { readonly brand: unique symbol }
>()("LighthouseOpenerError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"LIGHTHOUSE_OPENER_ERROR"`). */
  readonly code = "LIGHTHOUSE_OPENER_ERROR" as const;
}
