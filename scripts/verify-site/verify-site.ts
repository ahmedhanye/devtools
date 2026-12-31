import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Options for verifying an exported static documentation site directory. */
export interface VerifySiteOptions {
  /** Directory containing the exported static site (defaults to `site/out`). */
  outDir?: string;
  /** Path to the canonical installer script (defaults to `scripts/install/install.sh`). */
  installerSourcePath?: string;
  /** Expected URL base path prefix for root-relative links (defaults to `"/devtools"`). */
  basePath?: string;
}

/** Result returned by {@link verifySiteExport}. */
export interface VerifySiteResult {
  ok: boolean;
  errors: string[];
  checkedHtmlFiles: number;
  checkedLinks: number;
}

const REQUIRED_NON_EMPTY_FILES = [
  "index.html",
  "404.html",
  "sitemap.xml",
  "robots.txt",
  "llms.txt",
  "llms-full.txt",
  "install.sh",
  "api/search",
] as const;

const ATTR_PATTERN = /\b(?:href|src)="([^"]+)"/g;
const IGNORED_SCHEMES = [
  "http://",
  "https://",
  "mailto:",
  "tel:",
  "data:",
  "javascript:",
  "//",
] as const;

function collectHtmlFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectHtmlFiles(fullPath));
    } else if (entry.name.endsWith(".html")) {
      files.push(fullPath);
    }
  }
  return files;
}

function isIgnoredUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return true;
  }
  return IGNORED_SCHEMES.some((scheme) => trimmed.startsWith(scheme));
}

function stripQueryAndHash(rawUrl: string): string {
  const withoutHash = rawUrl.split("#", 1)[0] ?? "";
  return withoutHash.split("?", 1)[0] ?? "";
}

/**
 * Resolves a site-relative URL path to an existing file inside `outDir`, guarding against path traversal.
 *
 * @param outDir - Root directory containing exported static files.
 * @param relativePath - URL path relative to `outDir`.
 */
export function resolveStaticTarget(
  outDir: string,
  relativePath: string,
): string | null {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(relativePath);
  } catch {
    return null;
  }
  const safePath = decodedPath.replace(/^\/+/, "");
  const resolvedRoot = path.resolve(outDir);
  const candidate = path.resolve(resolvedRoot, safePath);
  if (
    candidate !== resolvedRoot &&
    !candidate.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    return null;
  }
  if (candidate === resolvedRoot) {
    const indexPath = path.join(resolvedRoot, "index.html");
    return existsSync(indexPath) ? indexPath : null;
  }
  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return candidate;
  }
  const dirIndex = path.join(candidate, "index.html");
  if (existsSync(dirIndex)) {
    return dirIndex;
  }
  const htmlFallback = `${candidate}.html`;
  return existsSync(htmlFallback) ? htmlFallback : null;
}

function resolveTargetExists(outDir: string, relativePath: string): boolean {
  return resolveStaticTarget(outDir, relativePath) !== null;
}

function checkRequiredFiles(outDir: string, errors: string[]): void {
  if (!existsSync(path.join(outDir, ".nojekyll"))) {
    errors.push("Missing required file: .nojekyll");
  }
  for (const rel of REQUIRED_NON_EMPTY_FILES) {
    const target = path.join(outDir, rel);
    if (!existsSync(target) || !statSync(target).isFile()) {
      errors.push(`Missing required file: ${rel}`);
      continue;
    }
    if (statSync(target).size === 0) {
      errors.push(`Required file is empty: ${rel}`);
    }
  }
}

function checkInstallerParity(
  outDir: string,
  installerSourcePath: string,
  errors: string[],
): void {
  const exportedInstaller = path.join(outDir, "install.sh");
  if (!existsSync(exportedInstaller) || !existsSync(installerSourcePath)) {
    if (!existsSync(installerSourcePath)) {
      errors.push(`Missing canonical installer source: ${installerSourcePath}`);
    }
    return;
  }
  const sourceBytes = readFileSync(installerSourcePath);
  const exportedBytes = readFileSync(exportedInstaller);
  if (!sourceBytes.equals(exportedBytes)) {
    errors.push(
      `install.sh byte mismatch between ${exportedInstaller} and ${installerSourcePath}`,
    );
  }
}

function checkSearchIndex(outDir: string, errors: string[]): void {
  const searchFile = path.join(outDir, "api/search");
  try {
    const raw = readFileSync(searchFile, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      errors.push("Static search index api/search must be a JSON object");
      return;
    }
    if (!raw.includes("/docs")) {
      errors.push(
        "Static search index api/search does not contain /docs entries",
      );
    }
  } catch (error) {
    const code =
      error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "ENOENT" || code === "EISDIR") {
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`Static search index api/search is invalid JSON: ${message}`);
  }
}

function checkHtmlLinks(
  outDir: string,
  normalizedBasePath: string,
  errors: string[],
): { checkedHtmlFiles: number; checkedLinks: number } {
  const htmlFiles = collectHtmlFiles(outDir);
  let checkedLinks = 0;

  for (const file of htmlFiles) {
    const html = readFileSync(file, "utf8");
    const relativeFile = path.relative(outDir, file);
    const pageDir = path.posix.dirname(relativeFile.split(path.sep).join("/"));
    for (const match of html.matchAll(ATTR_PATTERN)) {
      const rawUrl = match[1];
      if (rawUrl === undefined || rawUrl.length === 0 || isIgnoredUrl(rawUrl)) {
        continue;
      }
      const cleanUrl = stripQueryAndHash(rawUrl);
      if (!cleanUrl) {
        continue;
      }
      checkedLinks += 1;

      if (!cleanUrl.startsWith("/")) {
        const relativeTarget = path.posix.normalize(
          pageDir === "." ? cleanUrl : path.posix.join(pageDir, cleanUrl),
        );
        if (!resolveTargetExists(outDir, relativeTarget)) {
          errors.push(`${relativeFile}: broken relative link '${rawUrl}'`);
        }
        continue;
      }

      if (normalizedBasePath) {
        if (
          cleanUrl !== normalizedBasePath &&
          !cleanUrl.startsWith(`${normalizedBasePath}/`)
        ) {
          errors.push(
            `${relativeFile}: internal link '${rawUrl}' is missing basePath prefix '${normalizedBasePath}'`,
          );
          continue;
        }
        const stripped = cleanUrl.slice(normalizedBasePath.length) || "/";
        if (!resolveTargetExists(outDir, stripped)) {
          errors.push(`${relativeFile}: broken internal link '${rawUrl}'`);
        }
      } else if (!resolveTargetExists(outDir, cleanUrl)) {
        errors.push(`${relativeFile}: broken internal link '${rawUrl}'`);
      }
    }
  }

  return { checkedHtmlFiles: htmlFiles.length, checkedLinks };
}

/**
 * Verifies an exported static documentation site directory for required files,
 * `.nojekyll`, root `404.html`, `install.sh` byte parity, static search JSON,
 * basePath prefixes, and valid internal links.
 *
 * @param options - Injectable paths and expected basePath for verification.
 */
export function verifySiteExport(
  options: VerifySiteOptions = {},
): VerifySiteResult {
  const repoRoot = path.resolve(import.meta.dir, "../..");
  const outDir = options.outDir ?? path.join(repoRoot, "site", "out");
  const installerSourcePath =
    options.installerSourcePath ??
    path.join(repoRoot, "scripts", "install", "install.sh");
  const rawBasePath = (options.basePath ?? "/devtools")
    .trim()
    .replace(/\/+$/, "");
  const normalizedBasePath = rawBasePath === "/" ? "" : rawBasePath;
  const errors: string[] = [];

  if (!existsSync(outDir) || !statSync(outDir).isDirectory()) {
    return {
      ok: false,
      errors: [`Export directory not found: ${outDir}`],
      checkedHtmlFiles: 0,
      checkedLinks: 0,
    };
  }

  checkRequiredFiles(outDir, errors);
  checkInstallerParity(outDir, installerSourcePath, errors);
  checkSearchIndex(outDir, errors);
  const { checkedHtmlFiles, checkedLinks } = checkHtmlLinks(
    outDir,
    normalizedBasePath,
    errors,
  );

  return {
    ok: errors.length === 0,
    errors,
    checkedHtmlFiles,
    checkedLinks,
  };
}

/**
 * Runs static export verification as a CLI command and returns the process exit code.
 *
 * @param options - Injectable paths and expected basePath for verification.
 */
export function runVerifySiteCli(options?: VerifySiteOptions): number {
  const result = verifySiteExport(options);
  if (!result.ok) {
    for (const error of result.errors) {
      process.stderr.write(`ERROR: ${error}\n`);
    }
    process.stderr.write(
      `Site export verification failed with ${result.errors.length} error(s).\n`,
    );
    return 1;
  }
  process.stdout.write(
    `Site export verified: ${result.checkedHtmlFiles} HTML file(s), ${result.checkedLinks} internal link(s).\n`,
  );
  return 0;
}

if (import.meta.main) process.exit(runVerifySiteCli());
