import * as Effect from "effect/Effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";

import type { ApiHttpEffect } from "../src/app";

/**
 * Request initialization options for in-memory API route tests,
 * adding an optional simulated peer IP override.
 */
export interface TestRequestInit extends RequestInit {
  readonly remoteAddress?: string | undefined;
}

/**
 * Executes an Effect HTTP application in-memory without binding TCP ports,
 * using `HttpEffect.toHandled` so middleware pre-response handlers (CORS),
 * `remoteAddress` injection, and streaming SSE cancellation mirror `BunHttpServer`.
 */
export async function executeApiRequest(
  httpEffect: ApiHttpEffect,
  input: string | Request,
  init: TestRequestInit = {},
): Promise<Response> {
  const { remoteAddress, ...requestInit } = init;
  const webRequest =
    input instanceof Request
      ? input
      : new Request(
          input.startsWith("http://") || input.startsWith("https://")
            ? input
            : `http://127.0.0.1:4000${input}`,
          requestInit,
        );

  const baseRequest = HttpServerRequest.fromWeb(webRequest);
  const serverRequest =
    remoteAddress !== undefined
      ? baseRequest.modify({ remoteAddress: Option.some(remoteAddress) })
      : baseRequest;

  let resolvedResponse: Response | undefined;
  const handled = HttpEffect.toHandled(httpEffect, (request, response) =>
    Effect.context().pipe(
      Effect.map((context) => {
        resolvedResponse = HttpServerResponse.toWeb(response, {
          withoutBody: request.method === "HEAD",
          context,
        });
      }),
    ),
  );

  await Effect.runPromise(
    handled.pipe(
      Effect.provideService(HttpServerRequest.HttpServerRequest, serverRequest),
    ),
  );

  if (!resolvedResponse) {
    throw new Error("HTTP effect did not produce a response");
  }
  return resolvedResponse;
}
