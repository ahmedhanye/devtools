import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { APP_VERSION } from "@devtools/core";
import {
  inspectBinaryOwnership,
  parseSha256Sums,
  registerUpdateCommand,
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

  it("blocks Tier 2 packager marker, Nix, Homebrew, system dirs, and unwritable paths", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-own-"));
    try {
      const markerBin = join(tmpDir, "devtools");
      writeFileSync(markerBin, "bin");
      writeFileSync(join(tmpDir, ".disable-self-update"), "");
      const markerRes = inspectBinaryOwnership({
        deps: { isStandalone: true, execPath: markerBin },
      });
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

      // Exercises realpath catch & defaultCheckWritable catch on nonexistent path
      const missingRes = inspectBinaryOwnership({
        deps: {
          isStandalone: true,
          execPath: "/nonexistent-devtools-dir-xyz/devtools",
        },
      });
      expect(missingRes.allowed).toBe(false);
      expect(missingRes.tier).toBe("unwritable");
      expect(missingRes.reason).toContain("not writable");
      expect(missingRes.remediation).toContain("Fix permissions");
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

  it("forwards deps.env through registerUpdateCommand into runUpdateCommand", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-update-reg-"));
    try {
      const binPath = join(tmpDir, "devtools");
      writeFileSync(binPath, "bin");
      const fetchedUrls: string[] = [];
      const logs: string[] = [];
      const exitCodes: number[] = [];

      const program = new Command();
      program.name("devtools");
      registerUpdateCommand(program, {
        env: {
          DEVTOOLS_RELEASE_BASE_URL: "https://mirror.example.test/releases",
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
              location: `https://mirror.example.test/releases/tag/v${APP_VERSION}`,
            },
          });
        },
        log: (msg) => logs.push(msg),
        error: () => {},
        exit: (code) => exitCodes.push(code),
      });

      await program.parseAsync([
        "node",
        "devtools",
        "update",
        "--check",
        "--json",
      ]);

      expect(exitCodes).toEqual([]);
      expect(fetchedUrls[0]).toBe(
        "https://mirror.example.test/releases/latest",
      );
      expect(logs.length).toBeGreaterThan(0);
      expect(JSON.parse(logs[0]!).status).toBe("up_to_date");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("defaults daemonRunning to false when checkLiveDaemon is omitted and prefers options.env over deps.env", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-update-opts-"));
    try {
      const binPath = join(tmpDir, "devtools");
      writeFileSync(binPath, "bin");
      const fetchedUrls: string[] = [];

      const result = await runUpdateCommand(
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
          exit: () => {},
        },
      );

      expect(result.daemonRunning).toBe(false);
      expect(result.status).toBe("up_to_date");
      expect(fetchedUrls[0]).toBe(
        "https://options.example.test/releases/latest",
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
