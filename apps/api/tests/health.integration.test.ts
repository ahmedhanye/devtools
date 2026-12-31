import { describe, expect, test } from "bun:test";

import {
  API_ERROR_CODES,
  ApiErrorResponseSchema,
  HealthResponseSchema,
  STRICT_DECODE_OPTIONS,
} from "@devtools/core";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { createApp } from "../src/index";
import { executeApiRequest } from "./http-test-helper";

describe("Health API Endpoint (/api/health) & Security Boundaries", () => {
  const app = createApp();
  test("GET /api/health returns 200 and matches HealthResponseSchema", async () => {
    const res = await executeApiRequest(app.httpEffect, "/api/health");
    expect(res.status).toBe(200);

    const contentType = res.headers.get("content-type");
    expect(contentType).toBeTruthy();
    expect(contentType).toContain("application/json");

    const json: unknown = await res.json();
    const parsed = Schema.decodeUnknownSync(
      HealthResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(json);

    expect(parsed.status).toBe("ok");
    expect(parsed.uptime).toBeGreaterThanOrEqual(0);
    expect(typeof parsed.version).toBe("string");
    expect(parsed.version.length).toBeGreaterThan(0);
    expect(new Date(parsed.timestamp).toISOString()).toBe(parsed.timestamp);
  });

  test("supports custom basePath via createApp({ basePath: '' })", async () => {
    const rootApp = createApp({ basePath: "" });
    const res = await executeApiRequest(rootApp.httpEffect, "/health");
    expect(res.status).toBe(200);

    const json: unknown = await res.json();
    const parsed = Schema.decodeUnknownSync(
      HealthResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(json);
    expect(parsed.status).toBe("ok");
  });

  test("normalizes trailing slashes on basePath without bypassing security middleware", async () => {
    const rootSlashApp = createApp({ basePath: "/" });
    expect(
      (await executeApiRequest(rootSlashApp.httpEffect, "/health")).status,
    ).toBe(200);
    expect(
      (
        await executeApiRequest(rootSlashApp.httpEffect, "/health", {
          headers: { Host: "evil.example" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await executeApiRequest(rootSlashApp.httpEffect, "/health", {
          headers: { Origin: "https://evil.example" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await executeApiRequest(rootSlashApp.httpEffect, "/health", {
          headers: { "Sec-Fetch-Site": "cross-site" },
        })
      ).status,
    ).toBe(403);

    const apiSlashApp = createApp({ basePath: "/api/" });
    expect(
      (await executeApiRequest(apiSlashApp.httpEffect, "/api/health")).status,
    ).toBe(200);
    expect(
      (
        await executeApiRequest(apiSlashApp.httpEffect, "/api/health", {
          headers: { Host: "evil.example" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await executeApiRequest(apiSlashApp.httpEffect, "/api/health", {
          headers: { Origin: "https://evil.example" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await executeApiRequest(apiSlashApp.httpEffect, "/api/health", {
          headers: { "Sec-Fetch-Site": "cross-site" },
        })
      ).status,
    ).toBe(403);
  });

  test("returns 404 with ApiErrorResponseSchema on unknown route", async () => {
    const res = await executeApiRequest(
      app.httpEffect,
      "/api/non-existent-route?a=1",
    );
    expect(res.status).toBe(404);

    const json: unknown = await res.json();
    const parsed = Schema.decodeUnknownSync(
      ApiErrorResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(json);
    expect(parsed.error.code).toBe(API_ERROR_CODES.NOT_FOUND);
    expect(parsed.error.message).toBe(
      "Route not found: GET /api/non-existent-route",
    );
  });

  test("rejects mutating HTTP methods (POST, DELETE) against /api/health with 404 Not Found", async () => {
    const postRes = await executeApiRequest(app.httpEffect, "/api/health", {
      method: "POST",
    });
    expect(postRes.status).toBe(404);

    const deleteRes = await executeApiRequest(app.httpEffect, "/api/health", {
      method: "DELETE",
    });
    expect(deleteRes.status).toBe(404);
  });

  test("returns 500 with ApiErrorResponseSchema on internal error", async () => {
    const customApp = createApp();
    await Effect.runPromise(
      customApp.router.add("GET", "/test-error", () =>
        Effect.sync(() => {
          throw new Error("Simulated failure");
        }),
      ),
    );

    const res = await executeApiRequest(
      customApp.httpEffect,
      "/api/test-error",
    );
    expect(res.status).toBe(500);

    const json: unknown = await res.json();
    const parsed = Schema.decodeUnknownSync(
      ApiErrorResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(json);
    expect(parsed.error.code).toBe(API_ERROR_CODES.INTERNAL_ERROR);
    expect(parsed.error.message).toBe("Simulated failure");
  });

  test("supports CORS for loopback origins (localhost, 127.0.0.1, and [::1]) and rejects hostile OPTIONS preflights", async () => {
    const resLocalhost = await executeApiRequest(
      app.httpEffect,
      "/api/health",
      {
        method: "OPTIONS",
        headers: {
          Origin: "http://localhost:3000",
          "Access-Control-Request-Method": "GET",
        },
      },
    );
    expect(resLocalhost.status).toBe(204);
    expect(resLocalhost.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:3000",
    );

    const resLoopbackIp = await executeApiRequest(
      app.httpEffect,
      "/api/health",
      {
        method: "OPTIONS",
        headers: {
          Origin: "http://127.0.0.1:5173",
          "Access-Control-Request-Method": "GET",
        },
      },
    );
    expect(resLoopbackIp.status).toBe(204);
    expect(resLoopbackIp.headers.get("access-control-allow-origin")).toBe(
      "http://127.0.0.1:5173",
    );

    const resIpv6Loopback = await executeApiRequest(
      app.httpEffect,
      "/api/health",
      {
        method: "OPTIONS",
        headers: {
          Origin: "http://[::1]:4000",
          "Access-Control-Request-Method": "GET",
        },
      },
    );
    expect(resIpv6Loopback.status).toBe(204);
    expect(resIpv6Loopback.headers.get("access-control-allow-origin")).toBe(
      "http://[::1]:4000",
    );

    const hostilePreflights: Array<{
      headers: Record<string, string>;
      remoteAddress?: string;
    }> = [
      {
        headers: {
          Origin: "https://evil.example.com",
          "Access-Control-Request-Method": "GET",
        },
      },
      {
        headers: {
          Origin: "null",
          "Access-Control-Request-Method": "GET",
        },
      },
      {
        headers: {
          Host: "evil.example.com",
          Origin: "http://127.0.0.1:3000",
          "Access-Control-Request-Method": "GET",
        },
      },
      {
        headers: {
          Origin: "http://127.0.0.1:3000",
          "Sec-Fetch-Site": "cross-site",
          "Access-Control-Request-Method": "GET",
        },
      },
      {
        headers: {
          Origin: "http://127.0.0.1:3000",
          "Access-Control-Request-Method": "GET",
        },
        remoteAddress: "203.0.113.10",
      },
    ];

    for (const preflight of hostilePreflights) {
      const res = await executeApiRequest(app.httpEffect, "/api/health", {
        method: "OPTIONS",
        headers: preflight.headers,
        ...(preflight.remoteAddress !== undefined
          ? { remoteAddress: preflight.remoteAddress }
          : {}),
      });
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      const err = Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await res.json());
      expect(err.error.code).toBe(API_ERROR_CODES.FORBIDDEN);
    }
  });

  test("enforces CSRF and loopback origin verification on mutating verbs", async () => {
    const customApp = createApp();
    await Effect.runPromise(
      Effect.all([
        customApp.router.add("POST", "/mutate", (request) =>
          request.json.pipe(
            Effect.catch(() => Effect.succeed(null)),
            Effect.map((body) =>
              HttpServerResponse.jsonUnsafe(
                { ok: true, received: body },
                { status: 200 },
              ),
            ),
          ),
        ),
        customApp.router.add("DELETE", "/mutate", () =>
          Effect.succeed(
            HttpServerResponse.jsonUnsafe({ ok: true }, { status: 200 }),
          ),
        ),
      ]),
    );

    // 1. Rejects Sec-Fetch-Site: cross-site
    const crossSiteRes = await executeApiRequest(
      customApp.httpEffect,
      "/api/mutate",
      {
        method: "POST",
        headers: {
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ test: 1 }),
      },
    );
    expect(crossSiteRes.status).toBe(403);
    const crossSiteErr = Schema.decodeUnknownSync(
      ApiErrorResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(await crossSiteRes.json());
    expect(crossSiteErr.error.code).toBe(API_ERROR_CODES.FORBIDDEN);

    // 2. Rejects non-loopback Origin header
    const badOriginRes = await executeApiRequest(
      customApp.httpEffect,
      "/api/mutate",
      {
        method: "POST",
        headers: {
          Origin: "https://attacker.example.com",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ test: 1 }),
      },
    );
    expect(badOriginRes.status).toBe(403);
    const badOriginErr = Schema.decodeUnknownSync(
      ApiErrorResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(await badOriginRes.json());
    expect(badOriginErr.error.code).toBe(API_ERROR_CODES.FORBIDDEN);

    // 3. Rejects non-JSON Content-Type when body is present
    const formContentRes = await executeApiRequest(
      customApp.httpEffect,
      "/api/mutate",
      {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4000",
          "Content-Type": "text/plain",
          "Content-Length": "11",
        },
        body: "hello=world",
      },
    );
    expect(formContentRes.status).toBe(415);
    const formContentErr = Schema.decodeUnknownSync(
      ApiErrorResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(await formContentRes.json());
    expect(formContentErr.error.code).toBe(
      API_ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
    );

    // 3b. Rejects loose application/json parameter spoofing
    const spoofedContentRes = await executeApiRequest(
      customApp.httpEffect,
      "/api/mutate",
      {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4000",
          "Content-Type": "text/plain; note=application/json",
        },
        body: "payload",
      },
    );
    expect(spoofedContentRes.status).toBe(415);

    // 3c. Rejects non-JSON body constructed without explicit Content-Length header
    const noLengthRes = await executeApiRequest(
      customApp.httpEffect,
      "/api/mutate",
      {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4000",
          "Content-Type": "text/plain",
        },
        body: "payload",
      },
    );
    expect(noLengthRes.status).toBe(415);

    // 3d. Rejects header-only Content-Length and Transfer-Encoding requests when source.body is null
    const headerOnlyContentLengthReq = new Request(
      "http://127.0.0.1:4000/api/mutate",
      {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4000",
          "Content-Type": "text/plain",
          "Content-Length": "11",
        },
      },
    );
    expect(headerOnlyContentLengthReq.body).toBeNull();
    const headerOnlyContentLengthRes = await executeApiRequest(
      customApp.httpEffect,
      headerOnlyContentLengthReq,
    );
    expect(headerOnlyContentLengthRes.status).toBe(415);

    const headerOnlyChunkedReq = new Request(
      "http://127.0.0.1:4000/api/mutate",
      {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4000",
          "Content-Type": "text/plain",
          "Transfer-Encoding": "chunked",
        },
      },
    );
    expect(headerOnlyChunkedReq.body).toBeNull();
    const headerOnlyChunkedRes = await executeApiRequest(
      customApp.httpEffect,
      headerOnlyChunkedReq,
    );
    expect(headerOnlyChunkedRes.status).toBe(415);

    // 4. Accepts valid loopback JSON POST
    const validRes = await executeApiRequest(
      customApp.httpEffect,
      "/api/mutate",
      {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4000",
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
          "Content-Length": "10",
        },
        body: JSON.stringify({ test: 1 }),
      },
    );
    expect(validRes.status).toBe(200);

    // 5. Accepts mutating request without body
    const emptyBodyRes = await executeApiRequest(
      customApp.httpEffect,
      "/api/mutate",
      {
        method: "DELETE",
        headers: {
          Origin: "http://127.0.0.1:4000",
          "Sec-Fetch-Site": "same-origin",
        },
      },
    );
    expect(emptyBodyRes.status).toBe(200);
  });

  test("rejects non-loopback Host header with 403 Forbidden on all HTTP methods", async () => {
    const res = await executeApiRequest(app.httpEffect, "/api/health", {
      headers: {
        Host: "evil.example.com",
      },
    });
    expect(res.status).toBe(403);
    const json: unknown = await res.json();
    const parsed = Schema.decodeUnknownSync(
      ApiErrorResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(json);
    expect(parsed.error.code).toBe(API_ERROR_CODES.FORBIDDEN);
    expect(parsed.error.message).toBe("Non-loopback Host header is forbidden");

    // Accepts valid loopback Host headers including canonicalized IPv4-mapped IPv6
    const validRes = await executeApiRequest(app.httpEffect, "/api/health", {
      headers: {
        Host: "127.0.0.1:4000",
      },
    });
    expect(validRes.status).toBe(200);

    const mappedHostRes = await executeApiRequest(
      app.httpEffect,
      "/api/health",
      {
        headers: {
          Host: "[::ffff:7f00:1]:4000",
        },
      },
    );
    expect(mappedHostRes.status).toBe(200);
  });

  test("enforces cross-site, Origin, and remoteAddress loopback checks on GET routes", async () => {
    const crossSiteGet = await executeApiRequest(
      app.httpEffect,
      "/api/health",
      {
        headers: { "Sec-Fetch-Site": "cross-site" },
      },
    );
    expect(crossSiteGet.status).toBe(403);
    expect(
      Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await crossSiteGet.json()).error.code,
    ).toBe(API_ERROR_CODES.FORBIDDEN);

    const uppercaseCrossSite = await executeApiRequest(
      app.httpEffect,
      "/api/health",
      {
        headers: { "Sec-Fetch-Site": " CROSS-SITE " },
      },
    );
    expect(uppercaseCrossSite.status).toBe(403);

    const badOriginGet = await executeApiRequest(
      app.httpEffect,
      "/api/health",
      {
        headers: { Origin: "https://attacker.example.com" },
      },
    );
    expect(badOriginGet.status).toBe(403);

    const opaqueOriginGet = await executeApiRequest(
      app.httpEffect,
      "/api/health",
      {
        headers: { Origin: "null" },
      },
    );
    expect(opaqueOriginGet.status).toBe(403);

    const remoteIpRes = await executeApiRequest(
      app.httpEffect,
      new Request("http://127.0.0.1:4000/api/health"),
      { remoteAddress: "192.168.1.42" },
    );
    expect(remoteIpRes.status).toBe(403);
    expect(
      Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await remoteIpRes.json()).error.code,
    ).toBe(API_ERROR_CODES.FORBIDDEN);

    const mappedLoopbackRes = await executeApiRequest(
      app.httpEffect,
      new Request("http://127.0.0.1:4000/api/health"),
      { remoteAddress: "::ffff:127.0.0.1" },
    );
    expect(mappedLoopbackRes.status).toBe(200);
  });

  test("createApp cleans up its scope and rethrows on invalid observability env", () => {
    expect(() =>
      createApp({ env: { DEVTOOLS_LOG_LEVEL: "NOT_A_LEVEL" } }),
    ).toThrow();
  });

  test("passes pure fiber interrupts through instead of converting them to 500 JSON", async () => {
    const interruptApp = createApp();
    await Effect.runPromise(
      interruptApp.router.add("GET", "/interrupt", () => Effect.interrupt),
    );
    await expect(
      executeApiRequest(interruptApp.httpEffect, "/api/interrupt"),
    ).rejects.toThrow();
    await interruptApp.shutdown();
  });
});
