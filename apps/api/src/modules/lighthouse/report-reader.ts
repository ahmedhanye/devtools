import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type { PlatformError } from "effect/PlatformError";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

/**
 * Strict sandbox Content-Security-Policy header applied to served standalone Lighthouse HTML reports.
 */
const REPORT_CSP_HEADER =
  "sandbox allow-scripts allow-popups allow-downloads; frame-ancestors 'self'";

/**
 * Reads a symlink-confined Lighthouse HTML report file via `effect/FileSystem`
 * and returns a hardened HTTP response.
 */
export function createHtmlReportResponse(
  safePath: string,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  PlatformError,
  FileSystem.FileSystem
> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const html = yield* fs.readFileString(safePath, "utf-8");
    return HttpServerResponse.text(html, {
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: {
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": REPORT_CSP_HEADER,
        "Cache-Control": "private, no-store",
      },
    });
  });
}
