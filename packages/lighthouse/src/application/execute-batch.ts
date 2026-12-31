import {
  STRICT_DECODE_OPTIONS,
  createLinkedAbortController,
  extractSchemaIssues,
} from "@devtools/core";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  InvalidAuditOptionsError,
  normalizeLighthouseAuditRequest,
  toLighthouseDomainError,
  TriggerLighthouseAuditRequestSchema,
  type LighthouseBatchExecutionResult,
  type LighthouseDomainError,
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
): Effect.Effect<SingleIterationResult, LighthouseDomainError> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const { controller, detach } = createLinkedAbortController(params.signal);

      const executionPromise = (() => {
        try {
          return Promise.resolve(
            executor({ ...params, signal: controller.signal }),
          );
        } catch (err) {
          return Promise.reject(
            err instanceof Error ? err : new Error(String(err), { cause: err }),
          );
        }
      })();

      return yield* restore(
        Effect.tryPromise({
          try: () => executionPromise,
          catch: toLighthouseDomainError,
        }),
      ).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            controller.abort();
          }).pipe(
            Effect.andThen(
              Effect.promise(() => executionPromise.catch(() => undefined)),
            ),
          ),
        ),
        Effect.ensuring(Effect.sync(detach)),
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
 * failing with {@link InvalidAuditOptionsError} on schema violation.
 */
const validateAuditOptionsEffect = Effect.fnUntraced(function* (
  options: ExecuteLighthouseBatchOptions,
) {
  const categories =
    options.categories && options.categories.length > 0
      ? options.categories
      : undefined;

  const parsed = yield* Schema.decodeUnknownEffect(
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
  ).pipe(
    Effect.mapError((cause) => {
      const firstIssue = extractSchemaIssues(cause)[0];
      return new InvalidAuditOptionsError({
        message: firstIssue?.message ?? "Invalid Lighthouse audit options",
        cause,
      });
    }),
  );

  return normalizeLighthouseAuditRequest(parsed);
});

/**
 * Effect-native multi-run Lighthouse batch executor using injected runtime ports,
 * sequential execution, and `devtools.lighthouse.batch` tracing spans.
 */
export const executeBatchWithPortsEffect = Effect.fn(
  "devtools.lighthouse.batch",
)(function* <R = never>(
  options: ExecuteLighthouseBatchOptions,
  ports: ExecuteBatchPorts<R>,
) {
  const startTime = yield* Clock.currentTimeMillis;
  yield* failIfAborted(options.signal);
  const validated = yield* validateAuditOptionsEffect(options);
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
    catch: toLighthouseDomainError,
  });
  const normalized = normalizeLhr(representative.lhr, medianMetadata);

  options.onProgress?.({
    stage: "generating_report",
    message: "Generating JSON and HTML reports",
    runIndex: validated.runs - 1,
    totalRuns: validated.runs,
  });
  if (options.onProgress) {
    // Yield cooperatively so SSE flushes generating_report before synchronous HTML rendering.
    yield* Effect.yieldNow;
    yield* failIfAborted(options.signal);
  }

  const generateHtmlReport = ports.generateHtmlReport;
  const reportHtml =
    representative.reportHtml ??
    (generateHtmlReport
      ? yield* Effect.tryPromise({
          try: async () => generateHtmlReport(representative.lhr),
          catch: toLighthouseDomainError,
        })
      : `<html><body><pre>${representative.reportJson}</pre></body></html>`);
  yield* failIfAborted(options.signal);

  const endTime = yield* Clock.currentTimeMillis;
  const durationMs = Math.max(1, Math.round(endTime - startTime));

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
  ports: ExecuteBatchPorts<never>,
): Promise<LighthouseBatchExecutionResult> {
  return Effect.runPromise(executeBatchWithPortsEffect(options, ports));
}
