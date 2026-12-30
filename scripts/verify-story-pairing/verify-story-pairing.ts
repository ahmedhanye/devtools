import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

/** Options for checking 1:1 UI component-to-story pairing. */
export interface VerifyStoryPairingOptions {
  /** Directory containing frontend source files (defaults to `apps/frontend/src`). */
  srcDir?: string;
}

/** Result returned by {@link verifyStoryPairing}. */
export interface VerifyStoryPairingResult {
  ok: boolean;
  componentCount: number;
  storyCount: number;
  missingStories: string[];
  orphanStories: string[];
  error?: string;
}

const DEFAULT_SRC_DIR = path.resolve(
  import.meta.dir,
  "../../apps/frontend/src",
);

const EXCLUDED_SUFFIXES = [
  ".stories.tsx",
  ".test.tsx",
  ".spec.tsx",
  ".next.tsx",
] as const;

function toPosix(filePath: string): string {
  return filePath.replaceAll(path.sep, "/");
}

function isExcludedPath(relativePosix: string): boolean {
  if (relativePosix.startsWith("app/providers/")) {
    return true;
  }
  return EXCLUDED_SUFFIXES.some((suffix) => relativePosix.endsWith(suffix));
}

function walkTsxFiles(
  rootDir: string,
  currentDir: string,
  out: string[],
): void {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkTsxFiles(rootDir, fullPath, out);
    } else if (entry.isFile() && entry.name.endsWith(".tsx")) {
      out.push(toPosix(path.relative(rootDir, fullPath)));
    }
  }
}

/**
 * Verifies exact 1:1 pairing between UI `.tsx` components and co-located `*.stories.tsx` files.
 */
export function verifyStoryPairing(
  options: VerifyStoryPairingOptions = {},
): VerifyStoryPairingResult {
  const srcDir = options.srcDir ?? DEFAULT_SRC_DIR;
  if (!existsSync(srcDir)) {
    return {
      ok: false,
      componentCount: 0,
      storyCount: 0,
      missingStories: [],
      orphanStories: [],
      error: `Directory not found: ${srcDir}`,
    };
  }

  const allTsx: string[] = [];
  walkTsxFiles(srcDir, srcDir, allTsx);
  allTsx.sort();

  const components = new Set<string>();
  const stories = new Set<string>();

  for (const rel of allTsx) {
    if (rel.endsWith(".stories.tsx")) {
      stories.add(rel);
    } else if (!isExcludedPath(rel)) {
      components.add(rel);
    }
  }

  const missingStories: string[] = [];
  for (const component of components) {
    const expectedStory = component.replace(/\.tsx$/, ".stories.tsx");
    if (!stories.has(expectedStory)) {
      missingStories.push(component);
    }
  }

  const orphanStories: string[] = [];
  for (const story of stories) {
    const expectedComponent = story.replace(/\.stories\.tsx$/, ".tsx");
    if (!components.has(expectedComponent)) {
      orphanStories.push(story);
    }
  }

  return {
    ok: missingStories.length === 0 && orphanStories.length === 0,
    componentCount: components.size,
    storyCount: stories.size,
    missingStories,
    orphanStories,
  };
}

/**
 * CLI runner for `verify-story-pairing.ts`. Returns exit code `0` on success or `1` on mismatch/error.
 */
export function runVerifyStoryPairingCli(
  argv: readonly string[] = process.argv.slice(2),
  io: {
    log?: (msg: string) => void;
    error?: (msg: string) => void;
  } = {},
): number {
  const log = io.log ?? console.log;
  const error = io.error ?? console.error;
  const argDir = argv[0];
  const result = verifyStoryPairing(
    argDir !== undefined && argDir.length > 0
      ? { srcDir: path.resolve(argDir) }
      : {},
  );
  if (result.error !== undefined && result.error.length > 0) {
    error(`Story pairing check failed: ${result.error}`);
    return 1;
  }
  if (!result.ok) {
    for (const file of result.missingStories) {
      error(`Missing story for UI component: ${file}`);
    }
    for (const file of result.orphanStories) {
      error(`Orphan story without UI component: ${file}`);
    }
    error(
      `Story pairing failed: ${result.missingStories.length} missing, ${result.orphanStories.length} orphaned (${result.componentCount} components, ${result.storyCount} stories).`,
    );
    return 1;
  }
  log(
    `Story pairing OK: ${result.componentCount} components paired 1:1 with ${result.storyCount} stories.`,
  );
  return 0;
}

if (import.meta.main) process.exit(runVerifyStoryPairingCli());
