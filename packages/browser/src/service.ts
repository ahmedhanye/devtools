import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ChildProcessSpawner } from "effect/process";
import type * as Scope from "effect/Scope";

import type {
  BrowserAbortedError,
  BrowserOperationError,
  UnsupportedBrowserPlatformError,
} from "./errors";
import {
  installBrowserEffect,
  type BrowserInstallerDependencies,
} from "./installer";
import {
  launchBrowserSessionEffect,
  type BrowserSession,
  type BrowserSessionDependencies,
  type LaunchBrowserSessionOptions,
} from "./launcher";
import type {
  BrowserResolution,
  BrowserStatus,
  InstallBrowserOptions,
  InstalledBrowser,
  ResolveBrowserOptions,
} from "./types";
import {
  getBrowserStatusEffect,
  resolveBrowserPathEffect,
  type BrowserResolveError,
  type WaterfallDependencies,
} from "./waterfall";

/**
 * Composable Effect service exposing browser resolution, status probing,
 * managed installation, and scoped session launching.
 */
export class BrowserService extends Context.Service<
  BrowserService,
  {
    readonly resolveBrowserPath: (
      options?: ResolveBrowserOptions,
      deps?: WaterfallDependencies,
    ) => Effect.Effect<BrowserResolution, BrowserResolveError>;
    readonly getBrowserStatus: (
      options?: ResolveBrowserOptions,
      deps?: WaterfallDependencies,
    ) => Effect.Effect<BrowserStatus>;
    readonly installBrowser: (
      options?: InstallBrowserOptions,
      deps?: BrowserInstallerDependencies,
    ) => Effect.Effect<
      InstalledBrowser,
      | BrowserAbortedError
      | UnsupportedBrowserPlatformError
      | BrowserOperationError
    >;
    readonly launchBrowserSession: (
      options?: LaunchBrowserSessionOptions,
      deps?: BrowserSessionDependencies,
    ) => Effect.Effect<BrowserSession, BrowserResolveError, Scope.Scope>;
  }
>()("@devtools/browser/BrowserService") {}

/**
 * Live layer constructing {@link BrowserService} from Effect `FileSystem`, `Path`,
 * and `ChildProcessSpawner` platform services.
 */
export const BrowserServiceLive: Layer.Layer<
  BrowserService,
  never,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> = Layer.effect(
  BrowserService,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const withPlatform = <A, E, R>(
      eff: Effect.Effect<A, E, R>,
    ): Effect.Effect<
      A,
      E,
      Exclude<
        Exclude<Exclude<R, FileSystem.FileSystem>, Path.Path>,
        ChildProcessSpawner.ChildProcessSpawner
      >
    > =>
      eff.pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      );

    return BrowserService.of({
      resolveBrowserPath: (options, deps) =>
        withPlatform(resolveBrowserPathEffect(options, deps)),
      getBrowserStatus: (options, deps) =>
        withPlatform(getBrowserStatusEffect(options, deps)),
      installBrowser: (options, deps) =>
        withPlatform(installBrowserEffect(options, deps)),
      launchBrowserSession: (options, deps) =>
        withPlatform(launchBrowserSessionEffect(options, deps)),
    });
  }),
);
