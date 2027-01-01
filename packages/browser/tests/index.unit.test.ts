import { describe, expect, test } from "bun:test";

import { BunPath } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ChildProcessSpawner } from "effect/process";

import {
  DEFAULT_BROWSER_NOT_FOUND_MESSAGE,
  toBrowserOperationError,
} from "../src/errors";
import * as browser from "../src/index";

describe("@devtools/browser exports", () => {
  test("exports public browser contracts, Effect services, functions, and tagged error classes", () => {
    expect(typeof browser.resolveBrowserPath).toBe("function");
    expect(typeof browser.getBrowserStatus).toBe("function");
    expect(typeof browser.installBrowser).toBe("function");
    expect(typeof browser.resolveBrowserPathEffect).toBe("function");
    expect(typeof browser.getBrowserStatusEffect).toBe("function");
    expect(typeof browser.installBrowserEffect).toBe("function");
    expect(typeof browser.launchBrowserSessionEffect).toBe("function");
    expect(typeof browser.verifyBrowserExecutableEffect).toBe("function");
    expect(browser.BrowserService).toBeDefined();
    expect(browser.BrowserServiceLive).toBeDefined();

    expect(browser.BrowserNotFoundError).toBeDefined();
    expect(browser.InvalidBrowserPathError).toBeDefined();
    expect(browser.BrowserAbortedError).toBeDefined();
    expect(browser.UnsupportedBrowserPlatformError).toBeDefined();
  });

  test("error classes are Schema.TaggedError subclasses preserving instanceof, _tag, code, exitCode, and message", () => {
    const notFound = browser.makeBrowserNotFoundError();
    expect(notFound).toBeInstanceOf(Error);
    expect(notFound).toBeInstanceOf(browser.BrowserNotFoundError);
    expect(notFound._tag).toBe("BrowserNotFoundError");
    expect(notFound.exitCode).toBe(1);
    expect(notFound.code).toBe("BROWSER_NOT_FOUND");
    expect(notFound.message).toBe(DEFAULT_BROWSER_NOT_FOUND_MESSAGE);

    const invalidPath = browser.makeInvalidBrowserPathError(
      "/bad/path",
      "not executable",
    );
    expect(invalidPath).toBeInstanceOf(Error);
    expect(invalidPath).toBeInstanceOf(browser.InvalidBrowserPathError);
    expect(invalidPath._tag).toBe("InvalidBrowserPathError");
    expect(invalidPath.exitCode).toBe(1);
    expect(invalidPath.code).toBe("INVALID_BROWSER_PATH");
    expect(invalidPath.message).toContain("/bad/path");

    const invalidNoReason = browser.makeInvalidBrowserPathError("/bad/path");
    expect(invalidNoReason.message).toBe(
      'Specified browser path is invalid or non-executable: "/bad/path"',
    );

    const aborted = browser.makeBrowserAbortedError("resolution", "stop");
    expect(aborted).toBeInstanceOf(Error);
    expect(aborted).toBeInstanceOf(browser.BrowserAbortedError);
    expect(aborted._tag).toBe("BrowserAbortedError");
    expect(aborted.exitCode).toBe(1);
    expect(aborted.code).toBe("BROWSER_ABORTED");
    expect(aborted.message).toBe("Browser resolution was aborted");
    expect(aborted.cause).toBe("stop");

    const abortedNoCause = browser.makeBrowserAbortedError("launch");
    expect(abortedNoCause.message).toBe("Browser launch was aborted");
    expect(abortedNoCause.cause).toBeUndefined();

    const unsupported = browser.makeUnsupportedBrowserPlatformError();
    expect(unsupported).toBeInstanceOf(Error);
    expect(unsupported).toBeInstanceOf(browser.UnsupportedBrowserPlatformError);
    expect(unsupported._tag).toBe("UnsupportedBrowserPlatformError");
    expect(unsupported.exitCode).toBe(1);
    expect(unsupported.code).toBe("UNSUPPORTED_BROWSER_PLATFORM");
    expect(unsupported.message).toBe(
      "Unsupported platform for browser installation",
    );

    const existingOp = new browser.BrowserOperationError({
      message: "already wrapped",
    });
    expect(toBrowserOperationError(existingOp)).toBe(existingOp);
  });

  test("BrowserServiceLive exposes Effect-native browser operations", async () => {
    const platformLayer = Layer.mergeAll(
      FileSystem.layerNoop({ makeDirectory: () => Effect.void }),
      BunPath.layer,
      Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("unused")),
      ),
    );
    const layer = browser.BrowserServiceLive.pipe(Layer.provide(platformLayer));
    const status = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* browser.BrowserService;
        const resolved = yield* svc.resolveBrowserPath(
          {},
          {
            probeManagedCache: async () => ({
              path: "/mock/chrome",
              version: "136.0.0",
            }),
          },
        );
        expect(resolved.source).toBe("managed-cache");

        const installed = yield* svc.installBrowser(
          { cacheDir: "/virtual/devtools-svc-test-noop" },
          {
            resolveBuildId: async () => "136.0.0",
            install: async () => ({
              executablePath: "/virtual/devtools-svc-test-noop/chrome",
              buildId: "136.0.0",
              browser: "chrome-headless-shell",
            }),
          },
        );
        expect(installed.buildId).toBe("136.0.0");

        let killed = false;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const session = yield* svc.launchBrowserSession(
              { browser: resolved },
              {
                launchChrome: async () => ({
                  port: 49999,
                  kill: async () => {
                    killed = true;
                  },
                }),
              },
            );
            expect(session.port).toBe(49999);
          }),
        );
        expect(killed).toBe(true);

        return yield* svc.getBrowserStatus(
          { chromePath: "" },
          { probeManagedCache: async () => null },
        );
      }).pipe(Effect.provide(layer)),
    );
    expect(status.found).toBe(false);
    if (!status.found) {
      expect(status.code).toBe("INVALID_BROWSER_PATH");
    }

    // Direct Effect-native abort handling (bypassing Promise adapter fast path)
    const noopPlatform = Layer.mergeAll(
      FileSystem.layerNoop({}),
      BunPath.layer,
      Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("unused")),
      ),
    );
    const preAborted = new AbortController();
    preAborted.abort("stop");
    const abortEffects = await Effect.runPromise(
      Effect.all([
        Effect.flip(
          browser.resolveBrowserPathEffect({ signal: preAborted.signal }),
        ),
        Effect.flip(
          browser.installBrowserEffect({ signal: preAborted.signal }),
        ),
        Effect.flip(
          Effect.scoped(
            browser.launchBrowserSessionEffect({ signal: preAborted.signal }),
          ),
        ),
      ]).pipe(Effect.provide(noopPlatform)),
    );
    expect(
      abortEffects.every((e) => e instanceof browser.BrowserAbortedError),
    ).toBe(true);
  });
});
