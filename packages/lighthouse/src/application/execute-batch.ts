import { STRICT_DECODE_OPTIONS, extractSchemaIssues } from "@devtools/core";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  InvalidAuditOptionsError,
  normalizeLighthouseAuditRequest,
  TriggerLighthouseAuditRequestSchema,
  type LighthouseBatchExecutionResult,
  type LighthouseCategoryId,
  type LighthouseFormFactor,
  type LighthouseThrottlingMethod,
  type SingleIterationResult,
} from "../contracts";
import {
  computeRepresentativeRun,
  failIfAborted,
  normalizeLhr,
  runWithAbortCheck,
} from "../domain";
import type {
  ExecuteBatchPorts,
  ExecuteIterationParams,
  ExecuteLighthouseBatchOptions,
  LighthouseIterationExecutor,
} from "./ports";

function runPromiseExecutorInterruptibly(
  executor: LighthouseIterationExecutor,
  params: ExecuteIterationParams,
): Effect.Effect<SingleIterationResult, unknown> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const linked = new AbortController();
      const parentSignal = params.signal;
      const onParentAbort = (): void => {
        linked.abort(parentSignal?.reason);
      };
      parentSignal?.addEventListener("abort", onParentAbort, { once: true });

      const executionPromise = (() => {
        try {
          return Promise.resolve(
            executor({ ...params, signal: linked.signal }),
          );
        } catch (err) {
          return Promise.reject(err);
        }
      })();

      return yield* restore(
        Effect.tryPromise({
          try: () => executionPromise,
          catch: (err) => err,
        }),
      ).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            linked.abort();
          }).pipe(
            Effect.andThen(
              Effect.promise(() => executionPromise.catch(() => undefined)),
            ),
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            parentSignal?.removeEventListener("abort", onParentAbort);
          }),
        ),
      );
    }),
  );
}

function compactDefined(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Validates and normalizes audit execution options via {@link TriggerLighthouseAuditRequestSchema},
 * throwing {@link InvalidAuditOptionsError} on schema violation.
 */
function validateAuditOptions(options: ExecuteLighthouseBatchOptions): {
  url: string;
  formFactor: LighthouseFormFactor;
  throttlingMethod: LighthouseThrottlingMethod;
  runs: number;
  categories: LighthouseCategoryId[];
} {
  const categories =
    options.categories && options.categories.length > 0
      ? options.categories
      : undefined;

  const parsed = Schema.decodeUnknownResult(
    TriggerLighthouseAuditRequestSchema,
    STRICT_DECODE_OPTIONS,
  )(
    compactDefined({
      url: options.url,
      formFactor: options.formFactor,
      throttlingMethod: options.throttlingMethod,
      runs: options.runs,
      categories,
    }),
  );

  if (parsed._tag === "Failure") {
    const firstIssue = extractSchemaIssues(parsed.failure)[0];
    throw new InvalidAuditOptionsError(
      firstIssue?.message ?? "Invalid Lighthouse audit options",
      { cause: parsed.failure },
    );
  }

  return normalizeLighthouseAuditRequest(parsed.success);
}

/**
 * Effect-native multi-run Lighthouse batch executor using injected runtime ports,
 * sequential `Effect.forEach`, and `devtools.lighthouse.batch` tracing spans.
 */
export const executeBatchWithPortsEffect = Effect.fn(
  "devtools.lighthouse.batch",
)(function* (options: ExecuteLighthouseBatchOptions, ports: ExecuteBatchPorts) {
  const startTime = performance.now();
  yield* failIfAborted(options.signal);
  const validated = yield* Effect.try({
    try: () => validateAuditOptions(options),
    catch: (err) => err,
  });
  yield* Effect.annotateCurrentSpan({
    formFactor: validated.formFactor,
    throttlingMethod: validated.throttlingMethod,
    runs: validated.runs,
  });
  yield* Effect.logDebug("Starting Lighthouse batch").pipe(
    Effect.annotateLogs({
      runs: validated.runs,
      formFactor: validated.formFactor,
      throttlingMethod: validated.throttlingMethod,
    }),
  );

  const executor = options.executor ?? ports.executeIteration;
  let resolvedBrowser = options.browser;
  if (!resolvedBrowser && (!options.executor || options.resolveBrowser)) {
    options.onProgress?.({
      stage: "locating_browser",
      message: "Resolving Chromium executable",
      runIndex: 0,
      totalRuns: validated.runs,
    });
    const resolveBrowser = options.resolveBrowser ?? ports.resolveBrowser;
    resolvedBrowser = yield* runWithAbortCheck(
      () =>
        resolveBrowser({
          chromePath: options.chromePath,
          env: options.env,
          ...(options.signal ? { signal: options.signal } : {}),
        }),
      options.signal,
    );
  }

  const nativeIteration = !options.executor
    ? ports.executeIterationEffect
    : undefined;
  const iterations: SingleIterationResult[] = [];
  let currentRunIndex = 0;
  yield* Effect.whileLoop({
    while: () => currentRunIndex < validated.runs,
    body: () =>
      Effect.gen(function* () {
        const iterParams: ExecuteIterationParams = {
          url: validated.url,
          formFactor: validated.formFactor,
          throttlingMethod: validated.throttlingMethod,
          categories: validated.categories,
          browser: resolvedBrowser,
          chromePath: options.chromePath,
          disableSandbox: options.disableSandbox,
          env: options.env,
          runIndex: currentRunIndex,
          totalRuns: validated.runs,
          onProgress: options.onProgress,
          signal: options.signal,
        };
        const iterationResult = nativeIteration
          ? yield* nativeIteration(iterParams)
          : yield* runPromiseExecutorInterruptibly(executor, iterParams);
        yield* failIfAborted(options.signal);
        return iterationResult;
      }),
    step: (iterationResult) => {
      iterations.push(iterationResult);
      currentRunIndex += 1;
    },
  });

  const { representative, runIndex, medianMetadata } = yield* Effect.try({
    try: () => computeRepresentativeRun(iterations),
    catch: (err) => err,
  });
  const normalized = normalizeLhr(representative.lhr, medianMetadata);

  options.onProgress?.({
    stage: "generating_report",
    message: "Generating JSON and HTML reports",
    runIndex: validated.runs - 1,
    totalRuns: validated.runs,
  });
  if (options.onProgress) {
    // Yield a macrotask so SSE flushes generating_report before synchronous HTML rendering.
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        }),
    );
    yield* failIfAborted(options.signal);
  }

  const generateHtmlReport = ports.generateHtmlReport;
  const reportHtml =
    representative.reportHtml ??
    (generateHtmlReport
      ? yield* Effect.tryPromise({
          try: async () => generateHtmlReport(representative.lhr),
          catch: (err) => err,
        })
      : `<html><body><pre>${representative.reportJson}</pre></body></html>`);
  yield* failIfAborted(options.signal);

  const durationMs = Math.max(1, Math.round(performance.now() - startTime));

  return {
    validatedUrl: validated.url,
    formFactor: validated.formFactor,
    throttlingMethod: validated.throttlingMethod,
    totalRuns: validated.runs,
    normalized,
    reportJson: representative.reportJson,
    reportHtml,
    representativeRunIndex: runIndex,
    durationMs,
  } satisfies LighthouseBatchExecutionResult;
});

/**
 * Executes a multi-run Lighthouse batch (`--runs <N>`) using injected runtime ports,
 * selects the Representative Run, and normalizes the LHR without touching SQLite or artifacts.
 *
 * @param options - Audit target URL, emulation parameters, and optional executor seam.
 * @param ports - Runtime execution and browser discovery ports supplied by composition wiring.
 * @returns Serializable batch execution payload ready for parent-thread persistence.
 */
export async function executeBatchWithPorts(
  options: ExecuteLighthouseBatchOptions,
  ports: ExecuteBatchPorts,
): Promise<LighthouseBatchExecutionResult> {
  return Effect.runPromise(executeBatchWithPortsEffect(options, ports));
}
