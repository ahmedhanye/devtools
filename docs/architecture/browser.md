# Browser automation architecture

Chromium Browser Resolution Waterfall, executable verification, Managed Browser Cache, and headless session ownership for `packages/browser`.

## Module responsibilities

| Path                                | Responsibility                                                                                 | Entrypoint                      |
| :---------------------------------- | :--------------------------------------------------------------------------------------------- | :------------------------------ |
| `packages/browser/src/config.ts`    | Managed Browser Cache path, Chromium sandbox policy, and `ConfigProvider.fromEnvRecord` seams. | `packages/browser/src/index.ts` |
| `packages/browser/src/service.ts`   | `BrowserService` (`Context.Service`) and `BrowserServiceLive` layer over Effect services.      | `packages/browser/src/index.ts` |
| `packages/browser/src/waterfall.ts` | 3-tier Browser Resolution Waterfall with Effect-native APIs and `WaterfallDependencies`.       | `packages/browser/src/index.ts` |
| `packages/browser/src/detector.ts`  | `FileSystem.stat` mode-bit check, `ChildProcessSpawner` version probe, and path discovery.     | `packages/browser/src/index.ts` |
| `packages/browser/src/installer.ts` | Chrome for Testing (`chrome-headless-shell`) download and unpack into cache.                   | `packages/browser/src/index.ts` |
| `packages/browser/src/launcher.ts`  | Scoped headless Chrome session launcher (`launchBrowserSessionEffect` and Promise adapter).    | `packages/browser/src/index.ts` |
| `packages/browser/src/errors.ts`    | `Schema.TaggedError` classes (`BrowserNotFoundError`, `InvalidBrowserPathError`, abort/OS).    | `packages/browser/src/index.ts` |

## Browser Resolution Waterfall, cache, and probes

```mermaid
flowchart TD
  Start(["Resolve Chromium Executable"]) --> CheckOverride{"Explicit browser override?<br/>--chrome-path or DEVTOOLS_CHROME_PATH"}
  CheckOverride -- Yes --> VerifyOverride["Verify Executable Path and Version"]
  VerifyOverride -- Valid --> Found(["Return BrowserResolution"])
  VerifyOverride -- Invalid --> ErrorOverride["Throw InvalidBrowserPathError"]
  CheckOverride -- No --> CheckCache{"Managed Browser Cache<br/>~/.devtools/browsers/"}
  CheckCache -- Found --> Found
  CheckCache -- Not Found --> CheckProbes{"System and Tool Probes<br/>Chrome, Edge, Brave, Playwright"}
  CheckProbes -- Found --> Found
  CheckProbes -- Not Found --> TerminalStop["Throw BrowserNotFoundError<br/>Remediation: devtools browser install"]
```

| Tier | Sources evaluated                                                                                                                         | Failure behavior                                                      |
| :--: | :---------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- |
|  1   | Explicit browser override (`--chrome-path`, `DEVTOOLS_CHROME_PATH`, then `CHROME_PATH`).                                                  | Throws `InvalidBrowserPathError` immediately if invalid.              |
|  2   | Managed Browser Cache (`~/.devtools/browsers/` or `DEVTOOLS_BROWSERS_DIR`), OS Chrome/Chromium, Edge, Brave, Playwright/Puppeteer caches. | Continues to next probe until a valid binary is verified.             |
|  3   | Terminal remediation stop.                                                                                                                | Throws `BrowserNotFoundError` pointing to `devtools browser install`. |

## Binary verification and cache management

- **Executable verification.** `verifyBrowserExecutableEffect` checks POSIX execute mode bits (`(info.mode & 0o111) !== 0`) via `effect/FileSystem.stat` (since `FileSystem.access` lacks `X_OK`), runs a scoped timeout-bounded `--version` check (or PowerShell `ProductVersion` on Windows) through `ChildProcessSpawner` (`BunServices.layer`), and emits `devtools.browser.*` spans.
- **Managed installation.** `installBrowserEffect` resolves the latest stable `chrome-headless-shell` build via `@puppeteer/browsers`, unpacks into the Managed Browser Cache, and returns the executable path. Thin Promise adapters remain exported for imperative callers.
- **Hermetic testing seam.** `waterfall.ts` accepts `deps?: WaterfallDependencies`, and Effect-native probe tests inject mock `ChildProcessSpawner` + `FileSystem.layerNoop` + `TestClock` without downloading Chromium binaries or spawning real subprocesses.
