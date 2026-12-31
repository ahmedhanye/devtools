import { API_ERROR_CODES, type ApiErrorCode } from "@devtools/core";
import {
  getHostNetworkInterfaces,
  type NetworkInterfaceInfo,
} from "@devtools/core/node";
import * as Effect from "effect/Effect";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";

import { jsonApiError } from "../http";

const MUTATING_METHODS = new Set(["POST", "PUT", "DELETE", "PATCH"]);
const LOOPBACK_PEER_ADDRESSES = new Set([
  "127.0.0.1",
  "::1",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
]);
const LOOPBACK_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
  "::1",
  "[::ffff:127.0.0.1]",
  "::ffff:127.0.0.1",
  "[::ffff:7f00:1]",
  "::ffff:7f00:1",
]);
const LOOPBACK_ORIGIN_HOSTNAMES = LOOPBACK_HOSTNAMES;

function isValidPortNumber(portStr: string): boolean {
  if (!/^\d+$/.test(portStr)) {
    return false;
  }
  const port = Number.parseInt(portStr, 10);
  return port >= 1 && port <= 65535;
}

function parseBracketedHost(header: string): boolean {
  const closingIndex = header.indexOf("]");
  if (closingIndex === -1) {
    return false;
  }
  const hostname = header.slice(0, closingIndex + 1).toLowerCase();
  const inner = header.slice(1, closingIndex).toLowerCase();
  if (!LOOPBACK_HOSTNAMES.has(hostname) && !LOOPBACK_HOSTNAMES.has(inner)) {
    return false;
  }
  const rest = header.slice(closingIndex + 1);
  if (!rest) {
    return true;
  }
  if (!rest.startsWith(":")) {
    return false;
  }
  return isValidPortNumber(rest.slice(1));
}

const UNBRACKETED_IPV6_LOOPBACK = new Set([
  "::1",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
]);

function parseStandardHost(header: string): boolean {
  const lower = header.toLowerCase();
  if (UNBRACKETED_IPV6_LOOPBACK.has(lower)) {
    return true;
  }
  const [hostname, portStr, extra] = lower.split(":");
  if (
    extra !== undefined ||
    hostname === undefined ||
    !LOOPBACK_HOSTNAMES.has(hostname)
  ) {
    return false;
  }
  return portStr === undefined || isValidPortNumber(portStr);
}

/**
 * Verifies whether a socket peer IP address belongs to a local loopback interface.
 *
 * @param address - Peer IP address string (IPv4, IPv6, or IPv4-mapped IPv6).
 * @returns `true` if `address` represents a local loopback peer.
 */
export function isLoopbackAddress(address: string): boolean {
  if (!address || typeof address !== "string") {
    return false;
  }
  return LOOPBACK_PEER_ADDRESSES.has(address.trim().toLowerCase());
}

/**
 * Checks whether a peer IP matches a local loopback address or one of this machine's own
 * network interface addresses (supporting container/gVisor local NAT where `127.0.0.1` sockets
 * observe the host's primary interface IP).
 *
 * @param address - Normalized peer IP address from the transport socket.
 * @param interfaces - Optional `os.networkInterfaces()` map seam for unit testing.
 * @returns `true` if `address` is strictly loopback or owned by a local network interface.
 */
export function isTrustedLoopbackPeer(
  address: string,
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = getHostNetworkInterfaces(),
): boolean {
  if (isLoopbackAddress(address)) {
    return true;
  }
  const normalizedPeer = address.trim().toLowerCase();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.address.toLowerCase() === normalizedPeer) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Verifies whether an incoming HTTP `Host` header targets a trusted local loopback interface.
 *
 * @param hostHeader - Raw `Host` header string (for example, `"localhost:4000"` or `"[::1]:3000"`).
 * @returns `true` if `hostHeader` resolves to a valid loopback hostname.
 */
export function isLoopbackHostHeader(hostHeader: string): boolean {
  if (!hostHeader || typeof hostHeader !== "string") {
    return false;
  }
  const trimmed = hostHeader.trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed.startsWith("[")) {
    return parseBracketedHost(trimmed);
  }
  return parseStandardHost(trimmed);
}

/**
 * Verifies whether a request `Origin` header belongs to a trusted local loopback interface
 * (`localhost`, `127.0.0.1`, `[::1]`, or `[::ffff:127.0.0.1]`).
 *
 * @param origin - Raw `Origin` header URL string.
 * @returns `true` if `origin` is a valid `http:` or `https:` URL targeting loopback.
 */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    const isHttp = url.protocol === "http:" || url.protocol === "https:";
    return isHttp && LOOPBACK_ORIGIN_HOSTNAMES.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function hasNonJsonBody(request: HttpServerRequest.HttpServerRequest): boolean {
  const hasWebBody =
    typeof Request !== "undefined" &&
    request.source instanceof Request &&
    request.source.body !== null;
  const contentLength = request.headers["content-length"];
  const hasBody =
    hasWebBody ||
    (contentLength !== undefined && contentLength !== "0") ||
    request.headers["transfer-encoding"] !== undefined;
  if (!hasBody) {
    return false;
  }
  const contentType = request.headers["content-type"] ?? "";
  const mimeType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return mimeType !== "application/json";
}

interface RequestViolation {
  status: 403 | 415;
  code: ApiErrorCode;
  message: string;
}

function forbiddenViolation(message: string): RequestViolation {
  return { status: 403, code: API_ERROR_CODES.FORBIDDEN, message };
}

function checkHeaderViolation(
  value: string | undefined,
  predicate: (headerValue: string) => boolean,
  message: string,
): RequestViolation | null {
  return value !== undefined && value.length > 0 && !predicate(value)
    ? forbiddenViolation(message)
    : null;
}

function checkLoopbackPeer(
  request: HttpServerRequest.HttpServerRequest,
): RequestViolation | null {
  const peer =
    Option.getOrUndefined(request.remoteAddress) ??
    Option.getOrUndefined(request.peerAddress);
  return checkHeaderViolation(
    peer,
    isTrustedLoopbackPeer,
    "Non-loopback client address is forbidden",
  );
}

function checkLoopbackHostHeader(
  request: HttpServerRequest.HttpServerRequest,
): RequestViolation | null {
  return checkHeaderViolation(
    request.headers.host,
    isLoopbackHostHeader,
    "Non-loopback Host header is forbidden",
  );
}

function checkCrossSiteHeader(
  request: HttpServerRequest.HttpServerRequest,
): RequestViolation | null {
  return checkHeaderViolation(
    request.headers["sec-fetch-site"],
    (value) => value.trim().toLowerCase() !== "cross-site",
    "Cross-site requests are forbidden",
  );
}

function checkLoopbackOriginHeader(
  request: HttpServerRequest.HttpServerRequest,
): RequestViolation | null {
  return checkHeaderViolation(
    request.headers.origin,
    isLoopbackOrigin,
    "Non-loopback Origin is forbidden",
  );
}

function checkMutatingJsonBody(
  request: HttpServerRequest.HttpServerRequest,
): RequestViolation | null {
  if (!MUTATING_METHODS.has(request.method) || !hasNonJsonBody(request)) {
    return null;
  }
  return {
    status: 415,
    code: API_ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
    message:
      "Mutating requests with a body must use Content-Type: application/json",
  };
}

const REQUEST_GUARDS = [
  checkLoopbackPeer,
  checkLoopbackHostHeader,
  checkCrossSiteHeader,
  checkLoopbackOriginHeader,
  checkMutatingJsonBody,
] as const;

function evaluateLoopbackRequestViolation(
  request: HttpServerRequest.HttpServerRequest,
): RequestViolation | null {
  for (const guard of REQUEST_GUARDS) {
    const violation = guard(request);
    if (violation) {
      return violation;
    }
  }
  return null;
}

/**
 * Creates an Effect `HttpMiddleware` enforcing loopback peer, Host, Origin, and CSRF boundaries
 * across all `/api/*` HTTP methods.
 */
export function createLoopbackProtectionMiddleware(): <E, R>(
  httpApp: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  E,
  R | HttpServerRequest.HttpServerRequest
> {
  return HttpMiddleware.make((app) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const violation = evaluateLoopbackRequestViolation(request);
      if (violation) {
        return jsonApiError(
          violation.status,
          violation.code,
          violation.message,
        );
      }
      return yield* app;
    }),
  );
}
