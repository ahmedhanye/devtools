import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { APP_VERSION } from "@devtools/core";
import { createBufferOutput } from "@devtools/core/node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import { runCli } from "../src";
import {
  inspectBinaryOwnership,
  inspectBinaryOwnershipEffect,
  parseSha256Sums,
  resolveReleaseAssetName,
  runUpdateCommand,
} from "../src/commands/update";

describe("devtools update ownership guard and helpers (Unit)", () => {
  it("blocks Tier 1 non-standalone runtimes", () => {
    const res = inspectBinaryOwnership({
      deps: { isStandalone: false, execPath: "/usr/local/bin/bun" },
    });
    expect(res.allowed).toBe(false);
    expect(res.tier).toBe("non_standalone");
  });

  it("blocks Tier 2 packager marker, Nix, Homebrew, system dirs, and unwritable paths", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-own-"));
    try {
      const markerBin = join(tmpDir, "devtools");
      writeFileSync(markerBin, "bin");
      writeFileSync(join(tmpDir, ".disable-self-update"), "");
      const markerFsLayer = Layer.mergeAll(
        FileSystem.layerNoop({
          realPath: (p) => Effect.succeed(p),
          exists: (p) =>
            Effect.succeed(p === join(tmpDir, ".disable-self-update")),
        }),
        Path.layer,
      );
      const markerRes = await Effect.runPromise(
        inspectBinaryOwnershipEffect({
          deps: { isStandalone: true, execPath: markerBin },
        }).pipe(Effect.provide(markerFsLayer)),
      );
      expect(markerRes.allowed).toBe(false);
      expect(markerRes.tier).toBe("packager_marker");
      expect(markerRes.reason).toContain(".disable-self-update");
      expect(markerRes.remediation).toContain("package manager");

      const nixRes = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: "/nix/store/abc-devtools/bin/devtools",
          realpath: (p) => p,
          exists: () => false,
        },
      });
      expect(nixRes.allowed).toBe(false);
      expect(nixRes.tier).toBe("nix");
      expect(nixRes.reason).toContain("Nix");
      expect(nixRes.remediation).toContain("Nix");

      const homebrewRes = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: "/opt/homebrew/Cellar/devtools/0.1.0/bin/devtools",
          realpath: (p) => p,
          exists: () => false,
        },
      });
      expect(homebrewRes.allowed).toBe(false);
      expect(homebrewRes.tier).toBe("homebrew");
      expect(homebrewRes.reason).toContain("Homebrew");
      expect(homebrewRes.remediation).toContain("brew upgrade devtools");

      const sysRes = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: "/usr/bin/devtools",
          realpath: (p) => p,
          exists: () => false,
        },
      });
      expect(sysRes.allowed).toBe(false);
      expect(sysRes.tier).toBe("system_dir");
      expect(sysRes.reason).toContain("system directory");
      expect(sysRes.remediation).toContain("system package manager");

      const unwritableRes = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: "/home/user/.local/bin/devtools",
          realpath: (p) => p,
          exists: () => false,
          checkWritable: () => false,
        },
      });
      expect(unwritableRes.allowed).toBe(false);
      expect(unwritableRes.tier).toBe("unwritable");
      expect(unwritableRes.reason).toContain("not writable");
      expect(unwritableRes.remediation).toContain("Fix permissions");

      const markerChecked: string[] = [];
      const syncMarkerRes = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: "/home/user/.local/bin/symlink-devtools",
          realpath: () => "/home/user/.local/share/devtools/devtools",
          exists: (p) => {
            markerChecked.push(p);
            return (
              p === "/home/user/.local/share/devtools/.disable-self-update"
            );
          },
          checkWritable: () => true,
        },
      });
      expect(syncMarkerRes.allowed).toBe(false);
      expect(syncMarkerRes.tier).toBe("packager_marker");
      expect(syncMarkerRes.resolvedExecPath).toBe(
        "/home/user/.local/share/devtools/devtools",
      );
      expect(markerChecked).toEqual([
        "/home/user/.local/share/devtools/.disable-self-update",
      ]);

      // Omitted exists and partial checkWritable (binary writable, directory unwritable)
      const omittedExistsRes = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: "/home/user/.local/bin/devtools",
          realpath: (p) => p,
          checkWritable: (p) => p === "/home/user/.local/bin/devtools",
        },
      });
      expect(omittedExistsRes.allowed).toBe(false);
      expect(omittedExistsRes.tier).toBe("unwritable");

      const dirOnlyWritableRes = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: "/home/user/.local/bin/devtools",
          realpath: (p) => p,
          checkWritable: (p) => p === "/home/user/.local/bin",
        },
      });
      expect(dirOnlyWritableRes.allowed).toBe(false);
      expect(dirOnlyWritableRes.tier).toBe("unwritable");

      // Exercises realpath catch & defaultCheckWritable catch on nonexistent path
      const missingFsLayer = Layer.mergeAll(
        FileSystem.layerNoop({
          realPath: (p) =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "NotFound",
                module: "FileSystem",
                method: "realPath",
                pathOrDescriptor: p,
                description: "ENOENT",
              }),
            ),
          exists: () => Effect.succeed(false),
          access: (p) =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "NotFound",
                module: "FileSystem",
                method: "access",
                pathOrDescriptor: p,
                description: "ENOENT",
              }),
            ),
        }),
        Path.layer,
      );
      const missingRes = await Effect.runPromise(
        inspectBinaryOwnershipEffect({
          deps: {
            isStandalone: true,
            execPath: "/nonexistent-devtools-dir-xyz/devtools",
          },
        }).pipe(Effect.provide(missingFsLayer)),
      );
      expect(missingRes.allowed).toBe(false);
      expect(missingRes.tier).toBe("unwritable");
      expect(missingRes.reason).toContain("not writable");
      expect(missingRes.remediation).toContain("Fix permissions");

      // Exercises fs.exists rejection fallback in inspectBinaryOwnershipEffect
      const failingExistsFs = FileSystem.makeNoop({
        realPath: (p) => Effect.succeed(p),
        exists: () =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "exists",
              pathOrDescriptor: "/home/user/.local/bin/.disable-self-update",
              description: "denied",
            }),
          ),
        access: () => Effect.void,
      });
      const fallbackRes = await Effect.runPromise(
        inspectBinaryOwnershipEffect({
          deps: {
            isStandalone: true,
            execPath: "/home/user/.local/bin/devtools",
          },
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(FileSystem.FileSystem, failingExistsFs),
              Path.layer,
            ),
          ),
        ),
      );
      expect(fallbackRes.allowed).toBe(true);
      expect(fallbackRes.tier).toBe("standalone");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks Tier 3 version managers by default and allows with --force", () => {
    for (const execPath of [
      "/home/u/.local/share/mise/installs/devtools/0.1.0/devtools",
      "/home/u/.asdf/installs/devtools/0.1.0/devtools",
      "/home/u/.local/share/rtx/installs/devtools/0.1.0/devtools",
      "/home/u/.local/share/aquaproj-aqua/pkgs/devtools/devtools",
    ]) {
      const blocked = inspectBinaryOwnership({
        force: false,
        deps: {
          isStandalone: true,
          execPath,
          realpath: (p) => p,
          exists: () => false,
          checkWritable: () => true,
        },
      });
      expect(blocked.allowed).toBe(false);
      expect(blocked.tier).toBe("version_manager");
      expect(blocked.remediation).toContain("--force");

      const forced = inspectBinaryOwnership({
        force: true,
        deps: {
          isStandalone: true,
          execPath,
          realpath: (p) => p,
          exists: () => false,
          checkWritable: () => true,
        },
      });
      expect(forced.allowed).toBe(true);
      expect(forced.tier).toBe("version_manager");
    }
  });

  it("resolves release asset names and parses SHA256SUMS.txt", () => {
    expect(resolveReleaseAssetName()).toMatch(
      /^devtools-(linux|darwin)-(x64|arm64)\.tar\.gz$/,
    );
    expect(resolveReleaseAssetName("linux", "x64")).toBe(
      "devtools-linux-x64.tar.gz",
    );
    expect(resolveReleaseAssetName("darwin", "arm64")).toBe(
      "devtools-darwin-arm64.tar.gz",
    );
    expect(() => resolveReleaseAssetName("win32", "x64")).toThrow(
      "Unsupported platform",
    );
    expect(() => resolveReleaseAssetName("linux", "ia32")).toThrow(
      "Unsupported platform",
    );

    const sums = `${"a".repeat(64)}  devtools-linux-x64.tar.gz\n${"b".repeat(64)} *devtools-darwin-arm64.tar.gz\n`;
    expect(parseSha256Sums(sums, "devtools-darwin-arm64.tar.gz")).toBe(
      "b".repeat(64),
    );
    expect(() => parseSha256Sums(sums, "missing.tar.gz")).toThrow(
      "Checksum for",
    );
  });

  it("routes update --check --json through runCli with explicit env", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["node", "devtools", "update", "--check", "--json"],
      {
        env: {
          DEVTOOLS_RELEASE_BASE_URL: "http://127.0.0.1:1/releases",
        },
        output,
      },
    );

    expect(exitCode).toBe(1);
    expect(output.stdout.length).toBeGreaterThan(0);
    expect(
      (JSON.parse(output.stdout.join("\n")) as { status?: string }).status,
    ).toBe("blocked");
    expect(output.stderr).toEqual([]);
  });

  it("defaults daemonRunning to false when checkLiveDaemon is omitted and prefers options.env over deps.env", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-update-opts-"));
    try {
      const binPath = join(tmpDir, "devtools");
      writeFileSync(binPath, "bin");
      const fetchedUrls: string[] = [];

      const { exitCode, result } = await runUpdateCommand(
        {
          check: true,
          json: true,
          env: {
            DEVTOOLS_RELEASE_BASE_URL: "https://options.example.test/releases",
          },
        },
        {
          env: {
            DEVTOOLS_RELEASE_BASE_URL: "https://deps.example.test/releases",
          },
          currentVersion: APP_VERSION,
          ownership: {
            isStandalone: true,
            execPath: binPath,
            realpath: (p) => p,
            exists: () => false,
            checkWritable: () => true,
          },
          fetch: async (input) => {
            fetchedUrls.push(
              typeof input === "string"
                ? input
                : input instanceof URL
                  ? input.toString()
                  : input.url,
            );
            return new Response(null, {
              status: 302,
              headers: {
                location: `https://options.example.test/releases/tag/v${APP_VERSION}`,
              },
            });
          },
          log: () => {},
          error: () => {},
        },
      );

      expect(exitCode).toBe(0);
      expect(result.daemonRunning).toBe(false);
      expect(result.status).toBe("up_to_date");
      expect(fetchedUrls[0]).toBe(
        "https://options.example.test/releases/latest",
      );

      // Default arguments and throwing realpath seams
      const noopFsLayer = Layer.mergeAll(FileSystem.layerNoop({}), Path.layer);
      expect(inspectBinaryOwnership().allowed).toBe(false);
      expect(
        (
          await Effect.runPromise(
            inspectBinaryOwnershipEffect().pipe(Effect.provide(noopFsLayer)),
          )
        ).allowed,
      ).toBe(false);
      const throwingRealpathSync = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: binPath,
          realpath: () => {
            throw new Error("realpath fail");
          },
          exists: () => false,
          checkWritable: () => true,
        },
      });
      expect(throwingRealpathSync.allowed).toBe(true);
      const throwingRealpathEffect = await Effect.runPromise(
        inspectBinaryOwnershipEffect({
          deps: {
            isStandalone: true,
            execPath: binPath,
            realpath: () => {
              throw new Error("realpath fail");
            },
            exists: () => false,
            checkWritable: () => true,
          },
        }).pipe(Effect.provide(noopFsLayer)),
      );
      expect(throwingRealpathEffect.allowed).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
