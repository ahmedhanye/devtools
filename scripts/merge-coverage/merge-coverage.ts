import fs from "node:fs";
import path from "node:path";

/** Raw LCOV report content paired with the workspace base directory from which its relative `SF:` paths resolve. */
export interface LcovEntry {
  content: string;
  baseDir: string;
}

export const DEFAULT_MIN_LINE_COVERAGE = 60;
export const DEFAULT_MIN_FUNCTION_COVERAGE = 60;

/** Aggregate line and function coverage totals computed from LCOV records. */
export interface LcovCoverageTotals {
  linesFound: number;
  linesHit: number;
  functionsFound: number;
  functionsHit: number;
  linePercent: number;
  functionPercent: number;
}

const IGNORED_SCAN_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".source",
  ".turbo",
  "dist",
]);
const END_OF_RECORD_RE = /(?:^|\n)end_of_record(?:\n|$)/;
const USAGE = [
  "Usage: merge-coverage.ts [--from-dir <dir>] [--allow-empty] [-h | --help]",
  "",
  "Options:",
  "  --from-dir <dir>  Merge pre-normalized lcov-*/lcov.info artifacts under <dir>",
  "  --allow-empty     Exit 0 without failing when no LCOV files are found",
  "  -h, --help        Show this help message",
].join("\n");

/** Normalizes all `SF:` paths in an {@link LcovEntry} to be repository-relative using forward slashes. */
export function normalizeLcovPaths(entry: LcovEntry, repoRoot: string): string {
  if (!entry.content.trim()) {
    return "";
  }
  return entry.content
    .split("\n")
    .map((line) => {
      if (!line.startsWith("SF:")) {
        return line;
      }
      const rawPath = line.slice(3).trim();
      const absPath = path.isAbsolute(rawPath)
        ? rawPath
        : path.resolve(entry.baseDir, rawPath);
      const relPath = path.relative(repoRoot, absPath).replace(/\\/g, "/");
      return `SF:${relPath}`;
    })
    .join("\n");
}

/** Filters raw LCOV records to prevent cross-workspace relative paths from polluting a workspace's report. */
export function filterWorkspaceLcovRecords(
  content: string,
  isScripts: boolean,
): string {
  const normalized = content.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const matchingRecords = normalized.split(END_OF_RECORD_RE).filter((rec) => {
    const sfMatch = /SF:(.+)/.exec(rec);
    if (sfMatch?.[1] === undefined || sfMatch[1].length === 0) return false;
    const filePath = sfMatch[1].trim();
    return isScripts
      ? filePath.startsWith("scripts/") || filePath.startsWith("./scripts/")
      : !filePath.startsWith("../") && !filePath.startsWith("..\\");
  });

  return matchingRecords.length > 0
    ? `${matchingRecords.map((r) => r.replace(/^\n+|\n+$/g, "")).join("\nend_of_record\n")}\nend_of_record\n`
    : "";
}

/** Merges multiple workspace {@link LcovEntry} records into a single unified LCOV string. */
export function mergeLcovContents(
  entries: readonly LcovEntry[],
  repoRoot: string,
): string {
  const chunks = entries
    .map((entry) => normalizeLcovPaths(entry, repoRoot).trim())
    .filter(Boolean);
  return chunks.length === 0 ? "" : `${chunks.join("\n")}\n`;
}

/** Returns `true` when `fileName` inside `parentDir` is the `scripts` or `scripts-integration` LCOV report. */
export function isScriptLcov(fileName: string, parentDir: string): boolean {
  const base = path.basename(parentDir);
  return (
    fileName === "lcov.info" &&
    (base === "scripts" || base === "scripts-integration") &&
    path.basename(path.dirname(parentDir)) === "coverage"
  );
}

/** Recursively discovers workspace and scripts LCOV files under `dir`, excluding `mergedLcovPath`. */
export function discoverLcovEntries(
  dir: string,
  mergedLcovPath: string,
  repoRoot = dir,
  entries: LcovEntry[] = [],
): LcovEntry[] {
  const resolvedDir = path.resolve(dir);
  const resolvedMerged = path.resolve(mergedLcovPath);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_SCAN_DIRS.has(entry.name)) {
        discoverLcovEntries(fullPath, mergedLcovPath, repoRoot, entries);
      }
      continue;
    }
    const resolvedFull = path.resolve(fullPath);
    if (
      !entry.isFile() ||
      resolvedFull === resolvedMerged ||
      !resolvedFull.startsWith(`${resolvedDir}${path.sep}`)
    ) {
      continue;
    }
    const parentDir = path.dirname(fullPath);
    const isScripts = isScriptLcov(entry.name, parentDir);
    if (entry.name !== "lcov.info" && !isScripts) {
      continue;
    }
    entries.push({
      content: filterWorkspaceLcovRecords(
        // fallow-ignore-next-line security-sink -- resolvedFull is confined within resolved scan directory
        fs.readFileSync(fullPath, "utf8"),
        isScripts,
      ),
      baseDir: isScripts ? repoRoot : path.dirname(parentDir),
    });
  }
  return entries;
}

/** Aggregates line and function hit totals across all records in an LCOV string. */
export function computeLcovTotals(lcov: string): LcovCoverageTotals {
  let linesFound = 0;
  let linesHit = 0;
  let functionsFound = 0;
  let functionsHit = 0;

  for (const rawRecord of lcov.split(END_OF_RECORD_RE)) {
    const lines = rawRecord.split(/\r?\n/);
    let recLf: number | undefined;
    let recLh: number | undefined;
    let recFnf: number | undefined;
    let recFnh: number | undefined;
    let daFound = 0;
    let daHit = 0;
    let fndaFound = 0;
    let fndaHit = 0;

    for (const line of lines) {
      if (line.startsWith("LF:")) {
        recLf = Number(line.slice(3));
      } else if (line.startsWith("LH:")) {
        recLh = Number(line.slice(3));
      } else if (line.startsWith("FNF:")) {
        recFnf = Number(line.slice(4));
      } else if (line.startsWith("FNH:")) {
        recFnh = Number(line.slice(4));
      } else if (line.startsWith("DA:")) {
        daFound += 1;
        if (Number(line.slice(3).split(",")[1]) > 0) daHit += 1;
      } else if (line.startsWith("FNDA:")) {
        fndaFound += 1;
        if (Number(line.slice(5).split(",")[0]) > 0) fndaHit += 1;
      }
    }

    linesFound += recLf ?? daFound;
    linesHit += recLh ?? daHit;
    functionsFound += recFnf ?? fndaFound;
    functionsHit += recFnh ?? fndaHit;
  }

  return {
    linesFound,
    linesHit,
    functionsFound,
    functionsHit,
    linePercent: linesFound === 0 ? 100 : (linesHit / linesFound) * 100,
    functionPercent:
      functionsFound === 0 ? 100 : (functionsHit / functionsFound) * 100,
  };
}

/** Reads pre-normalized `lcov-<name>/lcov.info` files directly under `fromDir` in deterministic sorted order. */
export function collectPreMergedLcovEntries(
  fromDir: string,
  repoRoot: string,
): LcovEntry[] {
  const resolvedFrom = path.resolve(fromDir);
  const dirs = fs
    .readdirSync(resolvedFrom, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("lcov-"))
    .map((entry) => entry.name)
    .toSorted();

  const entries: LcovEntry[] = [];
  for (const dirName of dirs) {
    const lcovPath = path.join(resolvedFrom, dirName, "lcov.info");
    if (!fs.existsSync(lcovPath)) {
      continue;
    }
    entries.push({
      // fallow-ignore-next-line security-sink -- lcovPath is confined within resolvedFrom/lcov-*/lcov.info
      content: fs.readFileSync(lcovPath, "utf8"),
      baseDir: repoRoot,
    });
  }
  return entries;
}

/** Discovers workspace LCOV files, enforces aggregate coverage thresholds, and writes `coverage/lcov.info`. */
export function mergeCoverage(
  options: {
    repoRoot?: string;
    outputDir?: string;
    fromDir?: string;
    allowEmpty?: boolean;
    minLines?: number;
    minFunctions?: number;
  } = {},
): { mergedCount: number; outputPath: string; totals: LcovCoverageTotals } {
  const repoRoot = options.repoRoot ?? process.cwd();
  const outputDir = options.outputDir ?? path.join(repoRoot, "coverage");
  const outputPath = path.join(outputDir, "lcov.info");
  const minLines = options.minLines ?? DEFAULT_MIN_LINE_COVERAGE;
  const minFunctions = options.minFunctions ?? DEFAULT_MIN_FUNCTION_COVERAGE;

  fs.mkdirSync(outputDir, { recursive: true });
  const entries =
    options.fromDir !== undefined
      ? collectPreMergedLcovEntries(options.fromDir, repoRoot)
      : discoverLcovEntries(repoRoot, outputPath);
  const unified = mergeLcovContents(entries, repoRoot);
  if (!unified) {
    if (options.allowEmpty === true) {
      return {
        mergedCount: 0,
        outputPath,
        totals: computeLcovTotals(""),
      };
    }
    throw new Error(
      `Coverage merge failed: no LCOV coverage data was found under ${repoRoot}.`,
    );
  }
  const totals = computeLcovTotals(unified);
  if (totals.linePercent < minLines || totals.functionPercent < minFunctions) {
    throw new Error(
      `Coverage threshold failed: lines ${totals.linePercent.toFixed(2)}% (min ${minLines}%), functions ${totals.functionPercent.toFixed(2)}% (min ${minFunctions}%).`,
    );
  }
  fs.writeFileSync(outputPath, unified, "utf8");
  return { mergedCount: entries.length, outputPath, totals };
}

/** CLI runner for `merge-coverage.ts`. Returns exit code `0` on success, `2` on invalid args, or `1` on error. */
export function runMergeCoverageCli(
  argv: readonly string[] = process.argv.slice(2),
  options: { repoRoot?: string; outputDir?: string } = {},
): number {
  let allowEmpty = false;
  let fromDir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      console.log(USAGE);
      return 0;
    }
    if (arg === "--allow-empty") {
      allowEmpty = true;
    } else if (arg === "--from-dir") {
      const nextArg = argv[i + 1];
      if (
        nextArg === undefined ||
        nextArg.length === 0 ||
        nextArg.startsWith("-")
      ) {
        console.error(
          `[merge-coverage] Missing value for --from-dir\n${USAGE}`,
        );
        return 2;
      }
      fromDir = nextArg;
      i++;
    } else {
      console.error(`[merge-coverage] Unknown argument: ${arg}\n${USAGE}`);
      return 2;
    }
  }
  try {
    const result = mergeCoverage({
      ...options,
      ...(fromDir !== undefined ? { fromDir } : {}),
      allowEmpty,
    });
    if (result.mergedCount > 0) {
      console.log(
        `Merged ${result.mergedCount} LCOV files into ${result.outputPath}`,
      );
    }
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[merge-coverage] FAILED: ${message}`);
    return 1;
  }
}

if (import.meta.main) process.exit(runMergeCoverageCli());
