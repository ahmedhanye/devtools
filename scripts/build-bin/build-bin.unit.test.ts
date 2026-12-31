import { describe, expect, it, spyOn } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  buildStandaloneBinary,
  lighthouseStandalonePlugin,
  parseBuildBinArgs,
  runBuildBinMain,
} from "./build-bin";

describe("build-bin script (Unit)", () => {
  it("parses --target and --outfile flags in both space and equals forms", () => {
    expect(parseBuildBinArgs([])).toEqual({});
    expect(
      parseBuildBinArgs(["--target", "bun-linux-x64", "--outfile", "dist/out"]),
    ).toEqual({
      target: "bun-linux-x64",
      outfile: "dist/out",
    });
    expect(
      parseBuildBinArgs(["--target=bun-darwin-arm64", "--outfile=dist/mac"]),
    ).toEqual({
      target: "bun-darwin-arm64",
      outfile: "dist/mac",
    });
    expect(parseBuildBinArgs(["--=ignored", "positional", "--target"])).toEqual(
      {},
    );
  });

  it("throws actionable error when apps/frontend/out is missing", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-build-bin-"));
    try {
      await expect(buildStandaloneBinary({ repoRoot: tmpDir })).rejects.toThrow(
        "Frontend static export not found",
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("patches Lighthouse runtime files and throws when expected patterns are missing", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-lh-plugin-"));
    try {
      const axePath = join(tmpDir, "axe.js");
      const stacksPath = join(tmpDir, "stacks.js");
      const pfPath = join(tmpDir, "page-functions.js");
      writeFileSync(
        axePath,
        "const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');",
      );
      writeFileSync(
        stacksPath,
        "const libDetectorSource = fs.readFileSync(\n  require.resolve('js-library-detector/library/libraries.js'),\n  'utf8');",
      );
      writeFileSync(
        pfPath,
        "throw new Error('Could not determine esbuild function wrapper name');",
      );

      const handlers: Array<{
        filter: RegExp;
        cb: (args: { path: string }) => { contents: string };
      }> = [];
      const plugin = lighthouseStandalonePlugin();
      void plugin.setup({
        onLoad(
          opts: { filter: RegExp },
          cb: (args: { path: string }) => { contents: string },
        ) {
          handlers.push({ filter: opts.filter, cb });
        },
      } as never);

      expect(handlers).toHaveLength(3);

      expect(handlers[0]!.filter.test("lighthouse/core/lib/axe.js")).toBe(true);
      expect(handlers[0]!.filter.test("lighthouse\\core\\lib\\axe.js")).toBe(
        true,
      );
      expect(handlers[0]!.filter.test("lighthouse/core/lib/axe.js.map")).toBe(
        false,
      );
      expect(handlers[0]!.filter.test("other/core/lib/axe.js")).toBe(false);
      expect(handlers[0]!.filter.test("lighthouse/core/lib/axeXjs")).toBe(
        false,
      );

      expect(
        handlers[1]!.filter.test("lighthouse/core/gather/gatherers/stacks.js"),
      ).toBe(true);
      expect(
        handlers[1]!.filter.test(
          "lighthouse\\core\\gather\\gatherers\\stacks.js",
        ),
      ).toBe(true);
      expect(
        handlers[1]!.filter.test(
          "lighthouse/core/gather/gatherers/stacks.js.bak",
        ),
      ).toBe(false);
      expect(
        handlers[1]!.filter.test("other/core/gather/gatherers/stacks.js"),
      ).toBe(false);
      expect(
        handlers[1]!.filter.test("lighthouse/core/gather/gatherers/stacksXjs"),
      ).toBe(false);

      expect(
        handlers[2]!.filter.test("lighthouse/core/lib/page-functions.js"),
      ).toBe(true);
      expect(
        handlers[2]!.filter.test("lighthouse\\core\\lib\\page-functions.js"),
      ).toBe(true);
      expect(
        handlers[2]!.filter.test("lighthouse/core/lib/page-functions.js.map"),
      ).toBe(false);
      expect(handlers[2]!.filter.test("other/core/lib/page-functions.js")).toBe(
        false,
      );
      expect(
        handlers[2]!.filter.test("lighthouse/core/lib/page-functionsXjs"),
      ).toBe(false);

      expect(handlers[0]!.cb({ path: axePath }).contents).toContain(
        "with { type: 'text' }",
      );
      expect(handlers[1]!.cb({ path: stacksPath }).contents).toContain(
        "with { type: 'text' }",
      );
      expect(handlers[2]!.cb({ path: pfPath }).contents).toBe("return '';");

      writeFileSync(axePath, "no match");
      expect(() => handlers[0]!.cb({ path: axePath })).toThrow(
        "expected pattern not found",
      );
      writeFileSync(stacksPath, "no match");
      expect(() => handlers[1]!.cb({ path: stacksPath })).toThrow(
        "expected pattern not found",
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("passes minify, bytecode, target, default outfile, and disabled autoload flags to Bun.build", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-build-opts-"));
    const buildSpy = spyOn(Bun, "build").mockResolvedValue({
      success: true,
      outputs: [],
      logs: [],
    });
    try {
      mkdirSync(join(tmpDir, "apps/frontend/out"), { recursive: true });

      const defaultOut = await buildStandaloneBinary({ repoRoot: tmpDir });
      expect(defaultOut).toBe(resolve(tmpDir, "dist/devtools"));
      expect(buildSpy).toHaveBeenCalledTimes(1);
      const firstCall = buildSpy.mock.calls[0]?.[0];
      const firstCompile =
        firstCall?.compile !== undefined &&
        firstCall.compile !== false &&
        typeof firstCall.compile === "object"
          ? firstCall.compile
          : undefined;
      expect(firstCall?.minify).toBe(true);
      expect(firstCall?.bytecode).toBe(true);
      expect(firstCall?.format).toBe("esm");
      expect(firstCompile?.outfile).toBe(resolve(tmpDir, "dist/devtools"));
      expect(firstCompile?.target).toBeUndefined();
      expect(firstCompile?.autoloadDotenv).toBe(false);
      expect(firstCompile?.autoloadBunfig).toBe(false);
      expect(firstCompile?.autoloadTsconfig).toBe(false);
      expect(firstCompile?.autoloadPackageJson).toBe(false);

      await buildStandaloneBinary({
        repoRoot: tmpDir,
        target: "bun-linux-x64",
        outfile: "custom/bin",
      });
      const secondCall = buildSpy.mock.calls[1]?.[0];
      const secondCompile =
        secondCall?.compile !== undefined &&
        secondCall.compile !== false &&
        typeof secondCall.compile === "object"
          ? secondCall.compile
          : undefined;
      expect(secondCompile?.target).toBe("bun-linux-x64");
      expect(secondCompile?.outfile).toBe(resolve(tmpDir, "custom/bin"));
    } finally {
      buildSpy.mockRestore();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("compiles a hermetic fixture binary with buildStandaloneBinary", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-build-bin-out-"));
    try {
      mkdirSync(join(tmpDir, "apps/cli/bin"), { recursive: true });
      mkdirSync(join(tmpDir, "apps/frontend/out"), { recursive: true });
      writeFileSync(
        join(tmpDir, "apps/cli/bin/devtools.js"),
        'console.log("ok");\n',
      );
      writeFileSync(
        join(tmpDir, "apps/frontend/out/index.html"),
        "<html></html>",
      );

      const outPath = await buildStandaloneBinary({
        repoRoot: tmpDir,
        outfile: "dist/devtools-test",
      });
      expect(existsSync(outPath)).toBe(true);

      // Invalid entrypoint triggers Bun.build failure
      rmSync(join(tmpDir, "apps/cli/bin/devtools.js"));
      await expect(
        buildStandaloneBinary({
          repoRoot: tmpDir,
          outfile: "dist/devtools-fail",
        }),
      ).rejects.toThrow("Bundle failed");

      expect(await runBuildBinMain(false)).toBeUndefined();
      expect(
        await runBuildBinMain(true, ["--outfile", "dist/x"], async () => "ok"),
      ).toBe("ok");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
