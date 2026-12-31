import { isStandaloneRuntime } from "@devtools/core/node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Ownership classification for the running `devtools` executable.
 */
export type BinaryOwnershipTier =
  | "non_standalone"
  | "packager_marker"
  | "nix"
  | "homebrew"
  | "system_dir"
  | "unwritable"
  | "version_manager"
  | "standalone";

/**
 * Result of evaluating whether `devtools update` is permitted to replace the binary.
 */
export interface OwnershipCheckResult {
  readonly allowed: boolean;
  readonly tier: BinaryOwnershipTier;
  readonly resolvedExecPath: string;
  readonly reason?: string;
  readonly remediation?: string;
  readonly managerName?: string;
}

/**
 * Seams for testing {@link inspectBinaryOwnership} and {@link inspectBinaryOwnershipEffect}.
 */
export interface OwnershipCheckDeps {
  readonly isStandalone?: boolean | undefined;
  readonly execPath?: string | undefined;
  readonly realpath?: ((path: string) => string) | undefined;
  readonly exists?: ((path: string) => boolean) | undefined;
  readonly checkWritable?: ((path: string) => boolean) | undefined;
}

const SYSTEM_BIN_PREFIXES = ["/usr/bin/", "/bin/", "/sbin/", "/usr/sbin/"];

const VERSION_MANAGER_PATTERNS: ReadonlyArray<{
  readonly name: string;
  readonly markers: readonly string[];
}> = [
  { name: "mise", markers: ["/.local/share/mise/", "/mise/installs/"] },
  { name: "asdf", markers: ["/.asdf/installs/"] },
  { name: "rtx", markers: ["/.local/share/rtx/", "/rtx/installs/"] },
  { name: "aqua", markers: ["/aquaproj-aqua/"] },
];

const defaultPath = Effect.runSync(
  Effect.serviceOption(Path.Path).pipe(
    Effect.flatMap(() => Path.Path),
    Effect.provide(Path.layer),
  ),
);

function detectVersionManager(execPath: string): string | null {
  const norm = execPath.replaceAll("\\", "/");
  for (const entry of VERSION_MANAGER_PATTERNS) {
    if (entry.markers.some((m) => norm.includes(m))) {
      return entry.name;
    }
  }
  return null;
}

const STATIC_OWNERSHIP_RULES: ReadonlyArray<{
  readonly match: (normPath: string) => boolean;
  readonly tier: BinaryOwnershipTier;
  readonly reason: (execDir: string) => string;
  readonly remediation: string;
}> = [
  {
    match: (normPath) => normPath.startsWith("/nix/store/"),
    tier: "nix",
    reason: () => "devtools is managed by Nix (/nix/store).",
    remediation: "Upgrade devtools via your Nix flake or nix profile.",
  },
  {
    match: (normPath) =>
      normPath.includes("/Cellar/") || normPath.includes("/Caskroom/"),
    tier: "homebrew",
    reason: () => "devtools is managed by Homebrew.",
    remediation: "Run: brew upgrade devtools",
  },
  {
    match: (normPath) =>
      SYSTEM_BIN_PREFIXES.some((prefix) => normPath.startsWith(prefix)),
    tier: "system_dir",
    reason: (execDir) =>
      `devtools is installed in a system directory (${execDir}).`,
    remediation: "Upgrade devtools through your system package manager.",
  },
];

function evaluateVersionManagerOutcome(
  resolvedExecPath: string,
  force: boolean | undefined,
): OwnershipCheckResult {
  const manager = detectVersionManager(resolvedExecPath);
  if (manager === null || manager.length === 0) {
    return { allowed: true, tier: "standalone", resolvedExecPath };
  }
  if (force !== true) {
    return {
      allowed: false,
      tier: "version_manager",
      resolvedExecPath,
      managerName: manager,
      reason: `devtools is managed by ${manager}.`,
      remediation: `Run ${manager} upgrade devtools to keep ${manager} and lockfiles in sync (or pass --force to overwrite in place).`,
    };
  }
  return {
    allowed: true,
    tier: "version_manager",
    resolvedExecPath,
    managerName: manager,
  };
}

function evaluateOwnershipFromFacts(params: {
  resolvedExecPath: string;
  markerExists: boolean;
  writable: boolean;
  force: boolean | undefined;
  path: Path.Path;
}): OwnershipCheckResult {
  const { resolvedExecPath, markerExists, writable, force, path } = params;
  const normPath = resolvedExecPath.replaceAll("\\", "/");
  const execDir = path.dirname(resolvedExecPath);

  if (markerExists) {
    const markerPath = path.join(execDir, ".disable-self-update");
    return {
      allowed: false,
      tier: "packager_marker",
      resolvedExecPath,
      reason: `Self-update is disabled by packager marker (${markerPath}).`,
      remediation: "Upgrade devtools through your package manager.",
    };
  }
  const matched = STATIC_OWNERSHIP_RULES.find((rule) => rule.match(normPath));
  if (matched) {
    return {
      allowed: false,
      tier: matched.tier,
      resolvedExecPath,
      reason: matched.reason(execDir),
      remediation: matched.remediation,
    };
  }
  if (!writable) {
    return {
      allowed: false,
      tier: "unwritable",
      resolvedExecPath,
      reason: `Target executable "${resolvedExecPath}" or its directory is not writable.`,
      remediation: `Fix permissions on "${execDir}" or re-install into ~/.local/bin.`,
    };
  }
  return evaluateVersionManagerOutcome(resolvedExecPath, force);
}

function nonStandaloneResult(rawExecPath: string): OwnershipCheckResult {
  return {
    allowed: false,
    tier: "non_standalone",
    resolvedExecPath: rawExecPath,
    reason:
      "Self-update is only supported for standalone compiled devtools binaries.",
    remediation:
      "Update your workspace checkout with git pull && bun install, or install the standalone binary.",
  };
}

function resolveRealPathEffect(
  fs: FileSystem.FileSystem,
  rawExecPath: string,
  realpathFn: OwnershipCheckDeps["realpath"],
): Effect.Effect<string> {
  if (realpathFn) {
    try {
      return Effect.succeed(realpathFn(rawExecPath));
    } catch {
      return Effect.succeed(rawExecPath);
    }
  }
  return fs
    .realPath(rawExecPath)
    .pipe(Effect.catch(() => Effect.succeed(rawExecPath)));
}

function checkWritableEffect(
  fs: FileSystem.FileSystem,
  targetPath: string,
): Effect.Effect<boolean> {
  return fs.access(targetPath, { writable: true }).pipe(
    Effect.as(true),
    Effect.catch(() => Effect.succeed(false)),
  );
}

function resolveMarkerExistsEffect(
  fs: FileSystem.FileSystem,
  markerPath: string,
  existsFn: OwnershipCheckDeps["exists"],
): Effect.Effect<boolean> {
  return existsFn
    ? Effect.succeed(existsFn(markerPath))
    : fs.exists(markerPath).pipe(Effect.catch(() => Effect.succeed(false)));
}

function resolveWritableEffect(
  fs: FileSystem.FileSystem,
  execPath: string,
  execDir: string,
  checkWritable: OwnershipCheckDeps["checkWritable"],
): Effect.Effect<boolean> {
  if (checkWritable) {
    return Effect.succeed(checkWritable(execPath) && checkWritable(execDir));
  }
  return Effect.gen(function* () {
    const binOk = yield* checkWritableEffect(fs, execPath);
    if (!binOk) {
      return false;
    }
    return yield* checkWritableEffect(fs, execDir);
  });
}

/**
 * Evaluates the 4-tier ownership guard and `.disable-self-update` packager marker
 * using Effect `FileSystem` and `Path` services.
 */
export const inspectBinaryOwnershipEffect = (
  options: {
    force?: boolean | undefined;
    deps?: OwnershipCheckDeps | undefined;
  } = {},
): Effect.Effect<
  OwnershipCheckResult,
  never,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const deps = options.deps;
    const rawExecPath = deps?.execPath ?? process.execPath;

    if (!isStandaloneRuntime(deps?.isStandalone)) {
      return nonStandaloneResult(rawExecPath);
    }

    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const resolvedExecPath = yield* resolveRealPathEffect(
      fs,
      rawExecPath,
      deps?.realpath,
    );
    const execDir = path.dirname(resolvedExecPath);
    const markerPath = path.join(execDir, ".disable-self-update");
    const markerExists = yield* resolveMarkerExistsEffect(
      fs,
      markerPath,
      deps?.exists,
    );
    const writable = yield* resolveWritableEffect(
      fs,
      resolvedExecPath,
      execDir,
      deps?.checkWritable,
    );

    return evaluateOwnershipFromFacts({
      resolvedExecPath,
      markerExists,
      writable,
      force: options.force,
      path,
    });
  });

/**
 * Synchronous ownership check for unit tests injecting pure `realpath`, `exists`, and `checkWritable` seams.
 */
export function inspectBinaryOwnership(
  options: {
    force?: boolean | undefined;
    deps?: OwnershipCheckDeps | undefined;
  } = {},
): OwnershipCheckResult {
  const deps = options.deps;
  const rawExecPath = deps?.execPath ?? process.execPath;

  if (!isStandaloneRuntime(deps?.isStandalone)) {
    return nonStandaloneResult(rawExecPath);
  }

  let resolvedExecPath = rawExecPath;
  if (deps?.realpath) {
    try {
      resolvedExecPath = deps.realpath(rawExecPath);
    } catch {
      resolvedExecPath = rawExecPath;
    }
  }

  const execDir = defaultPath.dirname(resolvedExecPath);
  const markerPath = defaultPath.join(execDir, ".disable-self-update");
  const markerExists = deps?.exists ? deps.exists(markerPath) : false;
  const writable = deps?.checkWritable
    ? deps.checkWritable(resolvedExecPath) && deps.checkWritable(execDir)
    : true;

  return evaluateOwnershipFromFacts({
    resolvedExecPath,
    markerExists,
    writable,
    force: options.force,
    path: defaultPath,
  });
}
