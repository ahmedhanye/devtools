import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

function isWorkspacePackageJson(content: string): boolean {
  try {
    const parsed: unknown = JSON.parse(content);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      "workspaces" in parsed &&
      Boolean(parsed.workspaces)
    );
  } catch {
    return false;
  }
}

function hasWorkspacesConfigEffect(
  pkgPath: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(pkgPath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return false;
    }
    const content = yield* fs
      .readFileString(pkgPath, "utf-8")
      .pipe(Effect.orElseSucceed(() => null));
    if (content === null) {
      return false;
    }
    return isWorkspacePackageJson(content);
  });
}

/**
 * Walks upward from `startDir` using `effect/FileSystem` and `effect/Path` to
 * discover the monorepo workspace root by checking for a `.git` entry or a
 * `package.json` containing `"workspaces"`.
 *
 * @param startDir - Directory from which upward traversal begins. Defaults to `process.cwd()`.
 * @returns Effect resolving to the absolute workspace root path, or `null` if none is found.
 */
export function findWorkspaceRootEffect(
  startDir: string = process.cwd(),
): Effect.Effect<string | null, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    let current = path.resolve(startDir);
    while (true) {
      const hasGit = yield* fs
        .exists(path.join(current, ".git"))
        .pipe(Effect.orElseSucceed(() => false));
      if (
        hasGit ||
        (yield* hasWorkspacesConfigEffect(path.join(current, "package.json")))
      ) {
        return current;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return null;
      }
      current = parent;
    }
  });
}

/**
 * Detects whether the current process is executing from a compiled standalone
 * single-file Bun executable (`bun build --compile`).
 *
 * @param override - Optional explicit boolean override for hermetic testing.
 * @returns `true` when running as a compiled standalone binary.
 */
export function isStandaloneRuntime(override?: boolean): boolean {
  return override ?? Bun.isStandaloneExecutable;
}
