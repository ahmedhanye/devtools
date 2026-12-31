import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { findWorkspaceRootEffect } from "@devtools/core/node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  resolveArtifactsDir,
  resolveArtifactsDirEffect,
  resolveArtifactsTargetDir,
  resolveCanonicalArtifactsDir,
  resolveSafeHtmlReportPath,
} from "../src/config";

describe("resolveArtifactsDir (4-tier precedence waterfall)", () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), "devtools-lh-config-"));
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it("Tier 1: respects explicit customDir string or options.customDir override", async () => {
    const explicitPath = join(tempRoot, "custom-string");
    const resolvedFromString = await resolveArtifactsDir(explicitPath, {
      NODE_ENV: "production",
    });
    expect(resolvedFromString).toBe(explicitPath);
    expect(existsSync(explicitPath)).toBe(true);

    const explicitOptsPath = join(tempRoot, "custom-options");
    const resolvedFromOptions = await resolveArtifactsDir({
      customDir: explicitOptsPath,
      env: { NODE_ENV: "test" },
    });
    expect(resolvedFromOptions).toBe(explicitOptsPath);
    expect(existsSync(explicitOptsPath)).toBe(true);

    const positionalProd = await resolveArtifactsDir(undefined, {
      NODE_ENV: "production",
    });
    expect(positionalProd).toBe(
      join(homedir(), ".devtools", "artifacts", "lighthouse"),
    );
  });

  it("Tier 1: respects DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR environment variable", async () => {
    const envDir = join(tempRoot, "env-override");
    const resolved = await resolveArtifactsDir({
      env: {
        DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR: `  ${envDir}  `,
        NODE_ENV: "test",
      },
    });
    expect(resolved).toBe(envDir);
    expect(existsSync(envDir)).toBe(true);
  });

  it("Tier 1: treats empty and whitespace DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR as unset fallbacks", async () => {
    const resolvedEmpty = await resolveArtifactsDir({
      env: {
        DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR: "",
        NODE_ENV: "test",
      },
    });
    const resolvedBlank = await resolveArtifactsDir({
      env: {
        DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR: "   ",
        NODE_ENV: "test",
      },
    });
    const expected = join(tmpdir(), "devtools-tests", "lighthouse");
    expect(resolvedEmpty).toBe(expected);
    expect(resolvedBlank).toBe(expected);
  });

  it("Tier 1: resolves relative customDir against injected cwd seam", async () => {
    const customCwd = join(tempRoot, "cwd-base");
    mkdirSync(customCwd, { recursive: true });

    const resolved = await resolveArtifactsDir({
      customDir: "my-artifacts/lh",
      cwd: () => customCwd,
      env: { NODE_ENV: "test" },
    });
    expect(resolved).toBe(join(customCwd, "my-artifacts", "lh"));
    expect(existsSync(resolved)).toBe(true);
  });

  it("Tier 2: resolves to <tmpdir>/devtools-tests/lighthouse in test environment", async () => {
    const resolvedNodeTest = await resolveArtifactsDir({
      env: { NODE_ENV: "test" },
    });
    expect(resolvedNodeTest).toBe(
      join(tmpdir(), "devtools-tests", "lighthouse"),
    );
    expect(existsSync(resolvedNodeTest)).toBe(true);

    const resolvedBunTest = await resolveArtifactsDir({
      env: { NODE_ENV: "development", BUN_ENV: "test" },
    });
    expect(resolvedBunTest).toBe(
      join(tmpdir(), "devtools-tests", "lighthouse"),
    );
  });

  it("Tier 3: resolves to <workspace_root>/.devtools/artifacts/lighthouse in local development", async () => {
    const repoRoot = resolve(import.meta.dir, "../../..");
    const resolved = await resolveArtifactsDir({
      env: { NODE_ENV: "development" },
      cwd: () => import.meta.dir,
      isStandalone: false,
    });
    expect(resolved).toBe(
      join(repoRoot, ".devtools", "artifacts", "lighthouse"),
    );
    expect(existsSync(resolved)).toBe(true);
  });

  it("Tier 3: falls back to cwd when findWorkspaceRootEffect returns null outside a workspace", async () => {
    const isolatedDir = mkdtempSync(join(tmpdir(), "devtools-lh-isolated-"));
    writeFileSync(join(isolatedDir, "package.json"), "{ malformed json");
    try {
      const memoryFsLayer = Layer.mergeAll(
        FileSystem.layerNoop({
          exists: (p) =>
            Effect.succeed(p === join(isolatedDir, "package.json")),
          readFileString: (p) =>
            p === join(isolatedDir, "package.json")
              ? Effect.succeed("{ malformed json")
              : Effect.die("unexpected read"),
          makeDirectory: () => Effect.void,
        }),
        Path.layer,
      );
      expect(
        await Effect.runPromise(
          findWorkspaceRootEffect(isolatedDir).pipe(
            Effect.provide(memoryFsLayer),
          ),
        ),
      ).toBeNull();
      const resolved = await resolveArtifactsDir({
        env: { NODE_ENV: "development" },
        cwd: () => isolatedDir,
        isStandalone: false,
      });
      expect(resolved).toBe(
        join(isolatedDir, ".devtools", "artifacts", "lighthouse"),
      );
      const resolvedEffect = await Effect.runPromise(
        resolveArtifactsDirEffect({
          env: { NODE_ENV: "development" },
          cwd: () => isolatedDir,
          isStandalone: false,
        }).pipe(Effect.provide(memoryFsLayer)),
      );
      expect(resolvedEffect).toBe(
        join(isolatedDir, ".devtools", "artifacts", "lighthouse"),
      );
    } finally {
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  });

  it("Tier 4: resolves to ~/.devtools/artifacts/lighthouse in production or standalone binaries", async () => {
    const resolvedProd = await resolveArtifactsDir({
      env: { NODE_ENV: "production" },
      isStandalone: false,
    });
    expect(resolvedProd).toBe(
      join(homedir(), ".devtools", "artifacts", "lighthouse"),
    );

    const resolvedStandalone = await resolveArtifactsDir({
      env: { NODE_ENV: "development" },
      isStandalone: true,
    });
    expect(resolvedStandalone).toBe(
      join(homedir(), ".devtools", "artifacts", "lighthouse"),
    );
  });

  it("ignores ambient process.env when env is omitted", async () => {
    const prev = process.env.DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR;
    const ambientDir = join(tempRoot, "ambient-should-be-ignored");
    process.env.DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR = ambientDir;
    try {
      expect(
        await resolveArtifactsTargetDir({
          cwd: () => import.meta.dir,
          isStandalone: false,
        }),
      ).not.toBe(ambientDir);
    } finally {
      if (prev === undefined) {
        delete process.env.DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR;
      } else {
        process.env.DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR = prev;
      }
    }
  });
});

describe("resolveSafeHtmlReportPath (Artifact symlink & path confinement)", () => {
  it("resolves safe HTML report paths confined inside artifactsDir and rejects missing, directory, or escaped paths", async () => {
    const artifactsDir = mkdtempSync(
      join(tmpdir(), "devtools-safe-report-dir-"),
    );
    const runDir = join(artifactsDir, "run-ok");
    mkdirSync(runDir, { recursive: true });
    const validHtmlPath = join(runDir, "report.html");
    writeFileSync(validHtmlPath, "<html><body>OK</body></html>", "utf-8");

    const outsideDir = mkdtempSync(join(tmpdir(), "devtools-outside-"));
    const outsideHtmlPath = join(outsideDir, "secret.html");
    writeFileSync(outsideHtmlPath, "<html>secret</html>", "utf-8");

    const siblingDir = `${artifactsDir}-sibling`;
    mkdirSync(siblingDir, { recursive: true });
    const siblingHtmlPath = join(siblingDir, "report.html");
    writeFileSync(siblingHtmlPath, "<html>sibling</html>", "utf-8");

    const symlinkEscapePath = join(runDir, "escape.html");
    symlinkSync(outsideHtmlPath, symlinkEscapePath);

    try {
      expect(
        await resolveArtifactsTargetDir(join(artifactsDir, "never-created")),
      ).toBe(join(artifactsDir, "never-created"));
      expect(existsSync(join(artifactsDir, "never-created"))).toBe(false);

      const canonicalBase = await resolveCanonicalArtifactsDir(artifactsDir);
      expect(canonicalBase).toBe(artifactsDir);
      expect(
        await resolveCanonicalArtifactsDir(join(artifactsDir, "missing")),
      ).toBeNull();

      expect(await resolveSafeHtmlReportPath(validHtmlPath, artifactsDir)).toBe(
        validHtmlPath,
      );
      expect(
        await resolveSafeHtmlReportPath(
          validHtmlPath,
          artifactsDir,
          canonicalBase,
        ),
      ).toBe(validHtmlPath);
      expect(
        await resolveSafeHtmlReportPath(validHtmlPath, artifactsDir, null),
      ).toBeNull();
      expect(await resolveSafeHtmlReportPath("", artifactsDir)).toBeNull();
      expect(
        await resolveSafeHtmlReportPath(
          validHtmlPath,
          join(artifactsDir, "missing"),
        ),
      ).toBeNull();
      expect(
        await resolveSafeHtmlReportPath(
          join(runDir, "missing.html"),
          artifactsDir,
        ),
      ).toBeNull();
      expect(await resolveSafeHtmlReportPath(runDir, artifactsDir)).toBeNull();
      expect(
        await resolveSafeHtmlReportPath(outsideHtmlPath, artifactsDir),
      ).toBeNull();
      expect(
        await resolveSafeHtmlReportPath(siblingHtmlPath, artifactsDir),
      ).toBeNull();
      expect(
        await resolveSafeHtmlReportPath(symlinkEscapePath, artifactsDir),
      ).toBeNull();
    } finally {
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(outsideDir, { recursive: true, force: true });
      rmSync(siblingDir, { recursive: true, force: true });
    }
  });
});
