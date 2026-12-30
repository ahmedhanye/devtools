import * as Schema from "effect/Schema";

/**
 * CLI-specific command errors for the Lighthouse subcommand suite.
 */

/**
 * Tagged error raised when a performance budget rule fails parsing or validation.
 */
export class InvalidBudgetRuleError extends Schema.TaggedError<InvalidBudgetRuleError>()(
  "InvalidBudgetRuleError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  // fallow-ignore-next-line unused-class-member -- Public error contract property consumed by CLI exit handling
  readonly exitCode = 1;
  /** Machine-readable error code (`"INVALID_BUDGET_RULE"`). */
  // fallow-ignore-next-line unused-class-member -- Public error contract code serialized into error envelopes
  readonly code = "INVALID_BUDGET_RULE" as const;
  override readonly name = "InvalidBudgetRuleError";

  /**
   * Creates a new {@link InvalidBudgetRuleError}.
   *
   * @param message - Actionable message explaining why the budget rule string is invalid.
   * @param options - Optional native error options including error cause.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(
      options?.cause !== undefined
        ? { message, cause: options.cause }
        : { message },
    );
  }
}

/**
 * Tagged error raised when spawning the system viewer to open an HTML report fails.
 */
export class LighthouseOpenerError extends Schema.TaggedError<LighthouseOpenerError>()(
  "LighthouseOpenerError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"LIGHTHOUSE_OPENER_ERROR"`). */
  readonly code = "LIGHTHOUSE_OPENER_ERROR" as const;
  override readonly name = "LighthouseOpenerError";

  /**
   * Creates a new {@link LighthouseOpenerError}.
   *
   * @param message - Diagnostic message detailing the spawn failure.
   * @param options - Optional native error options including error cause.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(
      options?.cause !== undefined
        ? { message, cause: options.cause }
        : { message },
    );
  }
}
