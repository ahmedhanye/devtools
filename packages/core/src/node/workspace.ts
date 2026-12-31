import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const WorkspacePackageJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    workspaces: Schema.optionalKey(Schema.Unknown),
  }),
);
const decodeWorkspacePackageJson = Schema.decodeUnknownEffect(
  WorkspacePackageJsonSchema,
);

const isWorkspacePackageJsonEffect = Effect.fn("isWorkspacePackageJson")(
  function* (content: string) {
    return yield* decodeWorkspacePackageJson(content).pipe(
      Effect.map((parsed) => Boolean(parsed.workspaces)),
      Effect.orElseSucceed(() => false),
    );
  },
);

const hasWorkspacesConfigEffect = Effect.fn("hasWorkspacesConfig")(function* (
  pkgPath: string,
) {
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
  return yield* isWorkspacePackageJsonEffect(content);
});

/**
 * Walks upward from `startDir` using `effect/FileSystem` and `effect/Path` to
 * discover the monorepo workspace root by checking for a `.git` entry or a
 * `package.json` containing `"workspaces"`.
 *
 * @param startDir - Directory from which upward traversal begins. Defaults to `process.cwd()`.
 * @returns Effect resolving to the absolute workspace root path, or `null` if none is found.
 */
export const findWorkspaceRootEffect = Effect.fn("findWorkspaceRoot")(
  function* (startDir: string = process.cwd()) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    let current = path.resolve(startDir);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- intentional upward directory walk terminated by return statements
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
  },
);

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
