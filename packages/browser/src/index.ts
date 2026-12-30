/**
 * Chromium browser discovery waterfall, executable verification, session launching, and managed installation utilities.
 *
 * @packageDocumentation
 */
export {
  resolveChromeSandboxDisabled,
  type ResolveChromeSandboxOptions,
} from "./config";
export {
  probeAlternativeBrowsersEffect,
  probeManagedCacheEffect,
  probeSystemInstallationsEffect,
  probeToolCachesEffect,
  verifyBrowserExecutableEffect,
  type VerifyBrowserOptions,
} from "./detector";
export {
  BrowserAbortedError,
  BrowserNotFoundError,
  BrowserOperationError,
  InvalidBrowserPathError,
  UnsupportedBrowserPlatformError,
  makeBrowserAbortedError,
  makeBrowserNotFoundError,
  makeInvalidBrowserPathError,
  makeUnsupportedBrowserPlatformError,
} from "./errors";
export { installBrowser, installBrowserEffect } from "./installer";
export {
  launchBrowserSession,
  launchBrowserSessionEffect,
  type BrowserSession,
  type BrowserSessionDependencies,
  type LaunchBrowserSessionOptions,
} from "./launcher";
export { BrowserService, BrowserServiceLive } from "./service";
export type {
  BrowserResolution,
  BrowserSource,
  BrowserStatus,
  InstallBrowserOptions,
  InstalledBrowser,
  ResolveBrowserOptions,
} from "./types";
export {
  getBrowserStatus,
  getBrowserStatusEffect,
  resolveBrowserPath,
  resolveBrowserPathEffect,
  type BrowserResolveError,
} from "./waterfall";
