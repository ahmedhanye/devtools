import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import type { BunPlugin } from "bun";

import { parseCliFlags } from "../shared/parse-cli-flags";

const REPO_ROOT = resolve(import.meta.dir, "../..");

interface LighthousePatchRule {
  readonly filter: RegExp;
  readonly pattern: string | RegExp;
  readonly replacement: string;
}

const LIGHTHOUSE_PATCH_RULES: readonly LighthousePatchRule[] = [
  {
    filter: /lighthouse[/\\]core[/\\]lib[/\\]axe\.js$/,
    pattern:
      "const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');",
    replacement:
      "import axeSource from 'axe-core/axe.min.js' with { type: 'text' };",
  },
  {
    filter: /lighthouse[/\\]core[/\\]gather[/\\]gatherers[/\\]stacks\.js$/,
    pattern:
      /const libDetectorSource = fs\.readFileSync\(\s*require\.resolve\('js-library-detector\/library\/libraries\.js'\),\s*'utf8'\);/,
    replacement:
      "import libDetectorSource from 'js-library-detector/library/libraries.js' with { type: 'text' };",
  },
  {
    filter: /lighthouse[/\\]core[/\\]lib[/\\]page-functions\.js$/,
    pattern:
      "throw new Error('Could not determine esbuild function wrapper name');",
    replacement: "return '';",
  },
];

/**
 * Bun build plugin that patches Lighthouse 13.x dynamic `require.resolve` and
 * esbuild `__name` wrapper assumptions so standalone compiled binaries can
 * execute full Lighthouse audits outside the repository.
 */
export function lighthouseStandalonePlugin(): BunPlugin {
  return {
    name: "lighthouse-standalone-patch",
    setup(build) {
      for (const rule of LIGHTHOUSE_PATCH_RULES) {
        build.onLoad({ filter: rule.filter }, (args) => {
          const source = readFileSync(args.path, "utf8");
          const matched =
            typeof rule.pattern === "string"
              ? source.includes(rule.pattern)
              : rule.pattern.test(source);
          if (!matched) {
            throw new Error(
              `lighthouse-standalone-patch: expected pattern not found in ${args.path}`,
            );
          }
          return {
            contents: source.replace(rule.pattern, rule.replacement),
            loader: "js",
          };
        });
      }
    },
  };
}

/**
 * Options for {@link buildStandaloneBinary}.
 */
export interface BuildStandaloneBinaryOptions {
  /** Optional cross-compilation target (e.g. `bun-linux-x64`, `bun-darwin-arm64`). */
  readonly target?: Bun.Build.CompileTarget;
  /** Output executable path (defaults to `<repoRoot>/dist/devtools`). */
  readonly outfile?: string;
  /** Repository root override for testing. */
  readonly repoRoot?: string;
}

/**
 * Parses `--target` and `--outfile` CLI flags for `build-bin.ts`.
 */
export function parseBuildBinArgs(argv: readonly string[]): {
  target?: Bun.Build.CompileTarget;
  outfile?: string;
} {
  const flags = parseCliFlags(argv);
  const getString = (k: string): string | undefined => {
    const v = flags.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const rawTarget = getString("target");
  const outfile = getString("outfile");
  return {
    ...(rawTarget !== undefined
      ? {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Validated by Bun.build compile.target.
          target: rawTarget as Bun.Build.CompileTarget,
        }
      : {}),
    ...(outfile !== undefined ? { outfile } : {}),
  };
}

/**
 * Compiles the standalone `devtools` binary with embedded Next.js static assets,
 * Lighthouse runtime patches, and disabled CWD autoloading.
 */
export async function buildStandaloneBinary(
  options: BuildStandaloneBinaryOptions = {},
): Promise<string> {
  const root = options.repoRoot ?? REPO_ROOT;
  const entrypoint = resolve(root, "apps/cli/bin/devtools.js");
  const frontendOutDir = resolve(root, "apps/frontend/out");
  const outfile = resolve(root, options.outfile ?? "dist/devtools");

  if (!existsSync(frontendOutDir)) {
    throw new Error(
      `Frontend static export not found at "${frontendOutDir}". Run "bun run --filter @devtools/frontend build" first.`,
    );
  }

  mkdirSync(dirname(outfile), { recursive: true });

  await Bun.build({
    entrypoints: [entrypoint],
    minify: true,
    bytecode: true,
    format: "esm",
    plugins: [lighthouseStandalonePlugin()],
    compile: {
      outfile,
      ...(options.target ? { target: options.target } : {}),
      assets: [frontendOutDir],
      autoloadDotenv: false,
      autoloadBunfig: false,
      autoloadTsconfig: false,
      autoloadPackageJson: false,
    },
  });

  return outfile;
}

/**
 * CLI entrypoint for `scripts/build-bin/build-bin.ts`.
 *
 * @param isMain - Whether the module is executing as the primary Bun entrypoint.
 * @param argv - CLI arguments to parse (defaults to `process.argv.slice(2)`).
 * @param buildFn - Injectable binary builder seam for unit testing.
 * @returns Output binary path when `isMain` is true, otherwise `undefined`.
 */
export async function runBuildBinMain(
  isMain: boolean,
  argv: readonly string[] = process.argv.slice(2),
  buildFn: typeof buildStandaloneBinary = buildStandaloneBinary,
): Promise<string | undefined> {
  if (!isMain) return undefined;
  const out = await buildFn(parseBuildBinArgs(argv));
  console.log(`Built standalone binary: ${out}`);
  return out;
}

void runBuildBinMain(import.meta.main);
