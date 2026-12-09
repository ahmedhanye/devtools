import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { isStandaloneRuntime } from "@devtools/core/node";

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
 * Seams for testing {@link inspectBinaryOwnership}.
 */
export interface OwnershipCheckDeps {
  readonly isStandalone?: boolean;
  readonly execPath?: string;
  readonly realpath?: (path: string) => string;
  readonly exists?: (path: string) => boolean;
  readonly checkWritable?: (path: string) => boolean;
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

function defaultCheckWritable(targetPath: string): boolean {
  try {
    accessSync(targetPath, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function detectVersionManager(execPath: string): string | null {
  const norm = execPath.replaceAll("\\", "/");
  for (const entry of VERSION_MANAGER_PATTERNS) {
    if (entry.markers.some((m) => norm.includes(m))) {
      return entry.name;
    }
  }
  return null;
}

function resolveRealExecPath(
  rawExecPath: string,
  realpath: (path: string) => string,
): string {
  try {
    return realpath(rawExecPath);
  } catch {
    return rawExecPath;
  }
}

function checkHardBlockTiers(
  resolvedExecPath: string,
  exists: (path: string) => boolean,
  checkWritable: (path: string) => boolean,
): OwnershipCheckResult | null {
  const normPath = resolvedExecPath.replaceAll("\\", "/");
  const execDir = dirname(resolvedExecPath);

  if (exists(join(execDir, ".disable-self-update"))) {
    return {
      allowed: false,
      tier: "packager_marker",
      resolvedExecPath,
      reason: `Self-update is disabled by packager marker (${join(execDir, ".disable-self-update")}).`,
      remediation: "Upgrade devtools through your package manager.",
    };
  }
  if (normPath.startsWith("/nix/store/")) {
    return {
      allowed: false,
      tier: "nix",
      resolvedExecPath,
      reason: "devtools is managed by Nix (/nix/store).",
      remediation: "Upgrade devtools via your Nix flake or nix profile.",
    };
  }
  if (normPath.includes("/Cellar/") || normPath.includes("/Caskroom/")) {
    return {
      allowed: false,
      tier: "homebrew",
      resolvedExecPath,
      reason: "devtools is managed by Homebrew.",
      remediation: "Run: brew upgrade devtools",
    };
  }
  if (SYSTEM_BIN_PREFIXES.some((prefix) => normPath.startsWith(prefix))) {
    return {
      allowed: false,
      tier: "system_dir",
      resolvedExecPath,
      reason: `devtools is installed in a system directory (${execDir}).`,
      remediation: "Upgrade devtools through your system package manager.",
    };
  }
  if (!checkWritable(resolvedExecPath) || !checkWritable(execDir)) {
    return {
      allowed: false,
      tier: "unwritable",
      resolvedExecPath,
      reason: `Target executable "${resolvedExecPath}" or its directory is not writable.`,
      remediation: `Fix permissions on "${execDir}" or re-install into ~/.local/bin.`,
    };
  }
  return null;
}

/**
 * Evaluates the 4-tier ownership guard and `.disable-self-update` packager marker
 * for the currently running `devtools` executable.
 *
 * @param options - Whether `--force` was passed and optional test seams.
 * @returns Structured {@link OwnershipCheckResult}.
 */
export function inspectBinaryOwnership(
  options: { force?: boolean; deps?: OwnershipCheckDeps } = {},
): OwnershipCheckResult {
  const deps = options.deps;
  const rawExecPath = deps?.execPath ?? process.execPath;

  if (!isStandaloneRuntime(deps?.isStandalone)) {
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

  const resolvedExecPath = resolveRealExecPath(
    rawExecPath,
    deps?.realpath ?? realpathSync,
  );
  const hardBlock = checkHardBlockTiers(
    resolvedExecPath,
    deps?.exists ?? existsSync,
    deps?.checkWritable ?? defaultCheckWritable,
  );
  if (hardBlock) {
    return hardBlock;
  }

  const manager = detectVersionManager(resolvedExecPath);
  if (manager && !options.force) {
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
    tier: manager ? "version_manager" : "standalone",
    resolvedExecPath,
    ...(manager ? { managerName: manager } : {}),
  };
}
