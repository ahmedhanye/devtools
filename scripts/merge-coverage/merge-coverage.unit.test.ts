import { afterEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DEFAULT_MIN_FUNCTION_COVERAGE,
  DEFAULT_MIN_LINE_COVERAGE,
  collectPreMergedLcovEntries,
  computeLcovTotals,
  discoverLcovEntries,
  filterWorkspaceLcovRecords,
  isScriptLcov,
  mergeCoverage,
  mergeLcovContents,
  normalizeLcovPaths,
  runMergeCoverageCli,
} from "./merge-coverage";

describe("merge-coverage", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempRepo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "merge-cov-test-"));
    tempDirs.push(dir);
    return dir;
  }

  it("normalizes relative SF paths to repository-relative forward-slash paths", () => {
    const repoRoot = "/repo";
    const result = normalizeLcovPaths(
      {
        content: "TN:\nSF:src/index.ts\nDA:1,1\nend_of_record\n",
        baseDir: "/repo/packages/core",
      },
      repoRoot,
    );
    expect(result).toBe(
      "TN:\nSF:packages/core/src/index.ts\nDA:1,1\nend_of_record\n",
    );
  });

  it("returns empty string for blank LCOV content", () => {
    expect(
      normalizeLcovPaths({ content: "   \n", baseDir: "/repo" }, "/repo"),
    ).toBe("");
    expect(mergeLcovContents([], "/repo")).toBe("");
  });

  it("filters cross-workspace relative records, normalizes CRLF/trailing newlines, and preserves matching scripts records", () => {
    const workspaceLcov = [
      "TN:",
      "SF:../core/src/index.ts",
      "DA:1,1",
      "end_of_record",
      "TN:",
      "SF:src/runner.ts",
      "DA:1,2",
      "end_of_record",
      "",
    ].join("\n");

    const filteredWorkspace = filterWorkspaceLcovRecords(workspaceLcov, false);
    expect(filteredWorkspace).toContain("SF:src/runner.ts");
    expect(filteredWorkspace).not.toContain("SF:../core/src/index.ts");

    const scriptsLcov = [
      "TN:",
      "SF:scripts/merge-coverage/merge-coverage.ts",
      "DA:1,1",
      "end_of_record",
      "TN:",
      "SF:./scripts/verify-diff-coverage/verify-diff-coverage.ts",
      "DA:1,1",
      "end_of_record",
      "TN:",
      "SF:packages/core/src/index.ts",
      "DA:1,1",
      "end_of_record",
      "",
    ].join("\n");

    const filteredScripts = filterWorkspaceLcovRecords(scriptsLcov, true);
    expect(filteredScripts).toContain(
      "SF:scripts/merge-coverage/merge-coverage.ts",
    );
    expect(filteredScripts).toContain(
      "SF:./scripts/verify-diff-coverage/verify-diff-coverage.ts",
    );
    expect(filteredScripts).not.toContain("SF:packages/core/src/index.ts");
    expect(filterWorkspaceLcovRecords("TN:\n", false)).toBe("");

    const noTrailingNewline = "SF:scripts/a.ts\r\nDA:1,1\r\nend_of_record";
    expect(filterWorkspaceLcovRecords(noTrailingNewline, true)).toBe(
      "SF:scripts/a.ts\nDA:1,1\nend_of_record\n",
    );
  });

  it("enforces path-component boundaries in isScriptLcov", () => {
    expect(isScriptLcov("lcov.info", "/tmp/repo/coverage/scripts")).toBe(true);
    expect(
      isScriptLcov("lcov.info", "/tmp/repo/coverage/scripts-integration"),
    ).toBe(true);
    expect(isScriptLcov("python-lcov.info", "/tmp/repo/coverage/scripts")).toBe(
      false,
    );
    expect(isScriptLcov("lcov.info", "/tmp/foo-coverage/scripts")).toBe(false);
    expect(isScriptLcov("other.info", "/tmp/repo/coverage/scripts")).toBe(
      false,
    );
  });

  it("discovers workspace and scripts LCOV files and merges them into coverage/lcov.info", () => {
    const repoRoot = makeTempRepo();
    fs.mkdirSync(path.join(repoRoot, "packages/core/coverage"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(repoRoot, "coverage/scripts"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(repoRoot, "node_modules/pkg/coverage"), {
      recursive: true,
    });

    fs.writeFileSync(
      path.join(repoRoot, "packages/core/coverage/lcov.info"),
      "TN:\nSF:src/a.ts\nDA:1,1\nend_of_record\nSF:../db/src/b.ts\nDA:1,1\nend_of_record\n",
    );
    fs.writeFileSync(
      path.join(repoRoot, "coverage/scripts/lcov.info"),
      "TN:\nSF:scripts/s.ts\nDA:1,1\nend_of_record\n",
    );
    fs.writeFileSync(
      path.join(repoRoot, "node_modules/pkg/coverage/lcov.info"),
      "TN:\nSF:ignored.ts\nDA:1,1\nend_of_record\n",
    );
    fs.writeFileSync(
      path.join(repoRoot, "coverage/lcov.info"),
      "TN:\nSF:skip.ts\nDA:1,1\nend_of_record\n",
    );
    fs.writeFileSync(path.join(repoRoot, "coverage/other.txt"), "ignore");
    fs.symlinkSync(
      path.join(repoRoot, "coverage/other.txt"),
      path.join(repoRoot, "coverage/dir-link"),
    );

    const entries = discoverLcovEntries(
      repoRoot,
      path.join(repoRoot, "coverage/lcov.info"),
    );
    expect(entries).toHaveLength(2);

    const res = mergeCoverage({ repoRoot });
    expect(res.mergedCount).toBe(2);
    const merged = fs.readFileSync(res.outputPath, "utf8");
    expect(merged).toContain("SF:packages/core/src/a.ts");
    expect(merged).toContain("SF:scripts/s.ts");
    expect(merged).not.toContain("packages/db/src/b.ts");
    expect(merged).not.toContain("ignored.ts");
    expect(merged).not.toContain("skip.ts");
  });

  it("computes aggregate line and function totals from summary counters and raw hits", () => {
    const withCounters = [
      "TN:",
      "SF:src/a.ts",
      "LF:10",
      "LH:8",
      "FNF:4",
      "FNH:3",
      "end_of_record",
      "TN:",
      "SF:src/b.ts",
      "LF:10",
      "LH:6",
      "FNF:1",
      "FNH:1",
      "end_of_record",
    ].join("\n");
    expect(computeLcovTotals(withCounters)).toEqual({
      linesFound: 20,
      linesHit: 14,
      functionsFound: 5,
      functionsHit: 4,
      linePercent: 70,
      functionPercent: 80,
    });

    const withRawHits = [
      "TN:",
      "SF:src/raw.ts",
      "FNDA:2,coveredFn",
      "FNDA:0,missedFn",
      "DA:1,1",
      "DA:2,0",
      "end_of_record",
    ].join("\n");
    expect(computeLcovTotals(withRawHits)).toEqual({
      linesFound: 2,
      linesHit: 1,
      functionsFound: 2,
      functionsHit: 1,
      linePercent: 50,
      functionPercent: 50,
    });
    expect(computeLcovTotals("")).toEqual({
      linesFound: 0,
      linesHit: 0,
      functionsFound: 0,
      functionsHit: 0,
      linePercent: 100,
      functionPercent: 100,
    });
  });

  it("deduplicates overlapping SF records in computeLcovTotals", () => {
    const overlappingRaw = [
      "TN:",
      "SF:scripts/shared/a.ts",
      "FNDA:1,fnA",
      "FNDA:0,fnB",
      "DA:1,1",
      "DA:2,0",
      "DA:3,0",
      "LF:3",
      "LH:1",
      "FNF:2",
      "FNH:1",
      "end_of_record",
      "TN:",
      "SF:./scripts/shared/a.ts",
      "FNDA:0,fnA",
      "FNDA:2,fnB",
      "DA:1,0",
      "DA:2,4",
      "DA:3,0",
      "LF:3",
      "LH:1",
      "FNF:2",
      "FNH:1",
      "end_of_record",
      "TN:",
      "SF:packages/core/src/counter-only.ts",
      "LF:10",
      "LH:6",
      "FNF:4",
      "FNH:2",
      "end_of_record",
      "TN:",
      "SF:packages/core/src/counter-only.ts",
      "LF:10",
      "LH:8",
      "FNF:4",
      "FNH:3",
      "end_of_record",
    ].join("\n");

    const totals = computeLcovTotals(overlappingRaw);
    expect(totals).toEqual({
      linesFound: 13,
      linesHit: 10,
      functionsFound: 6,
      functionsHit: 5,
      linePercent: (10 / 13) * 100,
      functionPercent: (5 / 6) * 100,
    });
  });

  it("enforces aggregate coverage thresholds in mergeCoverage", () => {
    expect(DEFAULT_MIN_LINE_COVERAGE).toBe(60);
    expect(DEFAULT_MIN_FUNCTION_COVERAGE).toBe(60);

    const repoRoot = makeTempRepo();
    fs.mkdirSync(path.join(repoRoot, "packages/core/coverage"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(repoRoot, "packages/core/coverage/lcov.info"),
      "TN:\nSF:src/low.ts\nLF:10\nLH:5\nFNF:10\nFNH:8\nend_of_record\n",
    );
    expect(() => mergeCoverage({ repoRoot })).toThrow(
      /Coverage threshold failed: lines 50\.00% \(min 60%\), functions 80\.00% \(min 60%\)/,
    );
    expect(fs.existsSync(path.join(repoRoot, "coverage/lcov.info"))).toBe(
      false,
    );

    fs.writeFileSync(
      path.join(repoRoot, "packages/core/coverage/lcov.info"),
      "TN:\nSF:src/low-fn.ts\nLF:10\nLH:8\nFNF:10\nFNH:4\nend_of_record\n",
    );
    expect(() => mergeCoverage({ repoRoot })).toThrow(
      /Coverage threshold failed: lines 80\.00% \(min 60%\), functions 40\.00% \(min 60%\)/,
    );

    expect(
      mergeCoverage({ repoRoot, minLines: 60, minFunctions: 40 }).totals
        .functionPercent,
    ).toBe(40);

    // Exercise default omitted options parameter
    const prevCwd = process.cwd();
    fs.writeFileSync(
      path.join(repoRoot, "packages/core/coverage/lcov.info"),
      "TN:\nSF:src/ok.ts\nLF:10\nLH:10\nFNF:2\nFNH:2\nend_of_record\n",
    );
    try {
      process.chdir(repoRoot);
      expect(mergeCoverage().mergedCount).toBe(1);
    } finally {
      process.chdir(prevCwd);
    }
  });

  it("throws when no LCOV files are found unless allowEmpty is true and defers mkdirSync until write", () => {
    const repoRoot = makeTempRepo();
    const outDir = path.join(repoRoot, "deferred-cov");
    expect(() => mergeCoverage({ repoRoot, outputDir: outDir })).toThrow(
      /no LCOV coverage data was found/i,
    );
    expect(fs.existsSync(outDir)).toBe(false);
    expect(
      mergeCoverage({ repoRoot, outputDir: outDir, allowEmpty: true })
        .mergedCount,
    ).toBe(0);
    expect(fs.existsSync(outDir)).toBe(false);

    fs.mkdirSync(path.join(repoRoot, "packages/core/coverage"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(repoRoot, "packages/core/coverage/lcov.info"),
      "TN:\nSF:src/low.ts\nLF:10\nLH:1\nFNF:2\nFNH:0\nend_of_record\n",
    );
    expect(() => mergeCoverage({ repoRoot, outputDir: outDir })).toThrow(
      /Coverage threshold failed/,
    );
    expect(fs.existsSync(outDir)).toBe(false);
  });

  it("runMergeCoverageCli handles --help/-h, unknown args, failures, --allow-empty, and success", () => {
    const repoRoot = makeTempRepo();
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(runMergeCoverageCli(["-h"], { repoRoot })).toBe(0);
      expect(runMergeCoverageCli(["--help"], { repoRoot })).toBe(0);
      expect(runMergeCoverageCli(["--bogus"], { repoRoot })).toBe(2);
      expect(runMergeCoverageCli([], { repoRoot })).toBe(1);
      expect(runMergeCoverageCli(["--allow-empty"], { repoRoot })).toBe(0);

      fs.mkdirSync(path.join(repoRoot, "packages/core/coverage"), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(repoRoot, "packages/core/coverage/lcov.info"),
        "TN:\nSF:src/a.ts\nDA:1,1\nend_of_record\n",
      );
      expect(runMergeCoverageCli([], { repoRoot })).toBe(0);

      expect(logSpy.mock.calls.flat().join("\n")).toContain("Usage:");
      expect(logSpy.mock.calls.flat().join("\n")).toContain(
        "Merged 1 LCOV files",
      );
      expect(errSpy.mock.calls.flat().join("\n")).toContain(
        "Unknown argument: --bogus",
      );
      expect(errSpy.mock.calls.flat().join("\n")).toContain(
        "[merge-coverage] FAILED:",
      );
    } finally {
      errSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("collects and merges pre-merged lcov-* directories via --from-dir", () => {
    const repoRoot = makeTempRepo();
    const tempDir = makeTempRepo();
    fs.mkdirSync(path.join(tempDir, "lcov-workspace"), { recursive: true });
    fs.mkdirSync(path.join(tempDir, "lcov-frontend"), { recursive: true });
    fs.mkdirSync(path.join(tempDir, "lcov-empty"), { recursive: true });
    fs.mkdirSync(path.join(tempDir, "other-dir"), { recursive: true });
    fs.writeFileSync(
      path.join(tempDir, "lcov-workspace/lcov.info"),
      "TN:\nSF:packages/core/src/a.ts\nLF:10\nLH:10\nFNF:2\nFNH:2\nend_of_record\n",
    );
    fs.writeFileSync(
      path.join(tempDir, "lcov-frontend/lcov.info"),
      "TN:\nSF:apps/frontend/src/b.ts\nLF:10\nLH:8\nFNF:2\nFNH:2\nend_of_record\n",
    );
    fs.writeFileSync(
      path.join(tempDir, "other-dir/lcov.info"),
      "TN:\nSF:ignored.ts\nLF:1\nLH:1\nend_of_record\n",
    );

    const outsideDir = makeTempRepo();
    const outsideFile = path.join(outsideDir, "secret.info");
    fs.writeFileSync(
      outsideFile,
      "TN:\nSF:outside/secret.ts\nLF:1\nLH:1\nend_of_record\n",
    );
    fs.mkdirSync(path.join(tempDir, "lcov-symlink"), { recursive: true });
    fs.symlinkSync(outsideFile, path.join(tempDir, "lcov-symlink/lcov.info"));
    fs.mkdirSync(path.join(tempDir, "lcov-escaped"), { recursive: true });
    fs.writeFileSync(
      path.join(tempDir, "lcov-escaped/lcov.info"),
      "TN:\nSF:../escape.ts\nLF:1\nLH:1\nend_of_record\nSF:packages/core/src/kept.ts\nLF:1\nLH:1\nend_of_record\n",
    );
    fs.mkdirSync(path.join(tempDir, "lcov-only-escaped"), { recursive: true });
    fs.writeFileSync(
      path.join(tempDir, "lcov-only-escaped/lcov.info"),
      "TN:\nSF:../only-escape.ts\nLF:1\nLH:1\nend_of_record\n",
    );

    const entries = collectPreMergedLcovEntries(tempDir, repoRoot);
    expect(entries).toHaveLength(3);
    expect(entries.every((e) => e.baseDir === repoRoot)).toBe(true);
    const allContent = entries.map((e) => e.content).join("\n");
    expect(allContent).toContain("SF:packages/core/src/kept.ts");
    expect(allContent).not.toContain("outside/secret.ts");
    expect(allContent).not.toContain("../escape.ts");
    expect(allContent).not.toContain("../only-escape.ts");

    const missingDir = path.join(tempDir, "does-not-exist");
    expect(() => collectPreMergedLcovEntries(missingDir, repoRoot)).toThrow(
      /does not exist/i,
    );
    expect(() => collectPreMergedLcovEntries(outsideFile, repoRoot)).toThrow(
      /not a directory/i,
    );

    const origRealpath = fs.realpathSync;
    const realpathSpy = spyOn(fs, "realpathSync").mockImplementation(((
      target: fs.PathLike,
    ) => {
      const asStr = String(target);
      if (asStr.endsWith(path.join("lcov-workspace", "lcov.info"))) {
        return path.join(outsideDir, "escaped.info");
      }
      return origRealpath(target);
    }) as typeof fs.realpathSync);
    try {
      const confinedEntries = collectPreMergedLcovEntries(tempDir, repoRoot);
      expect(confinedEntries).toHaveLength(2);
      expect(
        confinedEntries.some((e) =>
          e.content.includes("packages/core/src/a.ts"),
        ),
      ).toBe(false);
    } finally {
      realpathSpy.mockRestore();
    }

    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(runMergeCoverageCli(["--from-dir"], { repoRoot })).toBe(2);
      expect(runMergeCoverageCli(["--from-dir", "--bogus"], { repoRoot })).toBe(
        2,
      );
      expect(runMergeCoverageCli(["--from-dir="], { repoRoot })).toBe(2);
      expect(
        runMergeCoverageCli([`--from-dir=${missingDir}`], { repoRoot }),
      ).toBe(1);
      expect(runMergeCoverageCli(["--from-dir", tempDir], { repoRoot })).toBe(
        0,
      );
      expect(runMergeCoverageCli([`--from-dir=${tempDir}`], { repoRoot })).toBe(
        0,
      );
      const merged = fs.readFileSync(
        path.join(repoRoot, "coverage/lcov.info"),
        "utf8",
      );
      expect(merged).toContain("SF:packages/core/src/a.ts");
      expect(merged).toContain("SF:apps/frontend/src/b.ts");
      expect(merged).toContain("SF:packages/core/src/kept.ts");
      expect(merged).not.toContain("ignored.ts");
      expect(merged).not.toContain("outside/secret.ts");
      expect(merged).not.toContain("../escape.ts");
      expect(logSpy.mock.calls.flat().join("\n")).toContain(
        "Merged 3 LCOV files",
      );
    } finally {
      errSpy.mockRestore();
      logSpy.mockRestore();
    }
  });
});
