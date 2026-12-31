import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createManagedDatabase, sql, type ManagedDatabase } from "@devtools/db";
import * as Effect from "effect/Effect";

import type { LighthouseStore } from "../src/application";
import {
  AmbiguousRunIdError,
  AuditCancelledError,
  LighthouseRunNotFoundError,
  type LighthouseBatchExecutionResult,
  type NewLighthouseRunRecord,
} from "../src/contracts";
import { MIN_PREFIX_LENGTH } from "../src/infra/persistence/sqlite-runs";
import { createLighthouseStore } from "../src/wiring";

const DEFAULT_SAMPLE_ROW: NewLighthouseRunRecord = {
  id: "run-1",
  url: "https://example.com",
  finalUrl: "https://example.com/",
  formFactor: "mobile",
  throttlingMethod: "simulate",
  performanceScore: 94,
  accessibilityScore: 100,
  bestPracticesScore: 92,
  seoScore: 98,
  lcpMs: 1240,
  cls: 0.02,
  tbtMs: 45,
  fcpMs: 780,
  siMs: 1150,
  ttfbMs: 95,
  summaryJson: {
    lcpElement: null,
    lcpPhases: null,
    clsCulprits: [],
    insights: [],
    failedAudits: [],
    runWarnings: [],
    runtimeError: null,
    medianMetadata: null,
  },
  jsonReportPath: "/tmp/run-1/report.json",
  htmlReportPath: "/tmp/run-1/report.html",
  durationMs: 4100,
  createdAt: new Date("2026-10-29T20:00:00Z"),
};

function makeSampleRow(
  overrides: Partial<NewLighthouseRunRecord> = {},
): NewLighthouseRunRecord {
  return { ...DEFAULT_SAMPLE_ROW, ...overrides };
}

describe("LighthouseStore Persistence (createLighthouseStore)", () => {
  let managedDb: ManagedDatabase;
  let store: LighthouseStore;
  let artifactsDir: string;

  beforeEach(() => {
    artifactsDir = mkdtempSync(join(tmpdir(), "devtools-lh-runs-"));
    managedDb = createManagedDatabase({ memory: true });
    store = createLighthouseStore({ db: managedDb.db, artifactsDir });
  });

  afterEach(async () => {
    await managedDb.dispose();
    rmSync(artifactsDir, { recursive: true, force: true });
  });

  it("exposes dbPath, resolveArtifactsDir without creating dirs, ensureReady, and never owns db lifecycle", async () => {
    expect(store.dbPath).toBe(":memory:");
    expect(await store.resolveArtifactsDir()).toBe(artifactsDir);
    await store.ensureReady();

    const missingArtifacts = join(artifactsDir, "lazy-non-existent-artifacts");
    const callerDb = createManagedDatabase({ memory: true });
    try {
      const wrappedStore = createLighthouseStore({
        db: callerDb.db,
        artifactsDir: missingArtifacts,
      });
      expect(await wrappedStore.listRuns()).toEqual([]);
      await wrappedStore.insertRun(makeSampleRow({ id: "caller-owned-1" }));
      expect(
        (await wrappedStore.resolveReportHtmlPath("caller-owned-1")).safePath,
      ).toBeNull();
      expect(await wrappedStore.resolveArtifactsDir()).toBe(missingArtifacts);
      expect(existsSync(missingArtifacts)).toBe(false);
      expect("close" in wrappedStore).toBe(false);
      expect(await Effect.runPromise(callerDb.db.read(() => true))).toBe(true);
    } finally {
      await callerDb.dispose();
    }
  });

  it("reads store.dbPath dynamically so lazy database target resolution updates store.dbPath", async () => {
    const tmpWorkspace = realpathSync(
      mkdtempSync(join(tmpdir(), "devtools-lh-lazy-db-")),
    );
    const nestedDir = join(tmpWorkspace, "packages", "nested");
    mkdirSync(join(tmpWorkspace, ".git"), { recursive: true });
    mkdirSync(nestedDir, { recursive: true });

    const lazyDb = createManagedDatabase({
      env: { NODE_ENV: "development" },
      cwd: () => nestedDir,
      isStandalone: false,
      idleTimeoutMs: 0,
    });
    try {
      const lazyStore = createLighthouseStore({
        db: lazyDb.db,
        artifactsDir,
      });
      expect(lazyStore.dbPath).toBe(
        join(nestedDir, ".devtools", "devtools.db"),
      );
      await Effect.runPromise(lazyDb.db.resolvePath);
      expect(lazyStore.dbPath).toBe(
        join(tmpWorkspace, ".devtools", "devtools.db"),
      );
      expect(existsSync(join(tmpWorkspace, ".devtools"))).toBe(false);
    } finally {
      await lazyDb.dispose();
      rmSync(tmpWorkspace, { recursive: true, force: true });
    }
  });

  it("inserts a canonical LighthouseRunRecord and retrieves it by exact ID", async () => {
    const inserted = await store.insertRun(makeSampleRow({ id: "run-abc" }));
    expect(inserted.id).toBe("run-abc");
    expect(inserted.performanceScore).toBe(94);

    const found = await store.getRun("run-abc");
    expect(found).toEqual(inserted);
    await expect(store.getRun("non-existent")).rejects.toThrow(
      LighthouseRunNotFoundError,
    );
  });

  it("lists runs ordered by createdAt descending with url, formFactor, limit, and offset filters", async () => {
    await store.insertRun(
      makeSampleRow({
        id: "r1",
        url: "https://example.com",
        formFactor: "mobile",
        createdAt: new Date("2026-10-29T10:00:00Z"),
      }),
    );
    await store.insertRun(
      makeSampleRow({
        id: "r2",
        url: "https://example.com",
        formFactor: "desktop",
        createdAt: new Date("2026-10-29T11:00:00Z"),
      }),
    );
    await store.insertRun(
      makeSampleRow({
        id: "r3",
        url: "https://other.dev",
        formFactor: "mobile",
        createdAt: new Date("2026-10-29T12:00:00Z"),
      }),
    );

    const all = await store.listRuns();
    expect(all.map((r) => r.id)).toEqual(["r3", "r2", "r1"]);

    const filteredByUrl = await store.listRuns({
      url: "https://example.com",
    });
    expect(filteredByUrl.map((r) => r.id)).toEqual(["r2", "r1"]);

    const filteredByBoth = await store.listRuns({
      url: "https://example.com",
      formFactor: "mobile",
    });
    expect(filteredByBoth.map((r) => r.id)).toEqual(["r1"]);

    const paginated = await store.listRuns({ limit: 1, offset: 1 });
    expect(paginated.map((r) => r.id)).toEqual(["r2"]);
  });

  it("finds the most recent previous run for the same URL and formFactor excluding excludeId", async () => {
    await store.insertRun(
      makeSampleRow({
        id: "old-mobile",
        url: "https://example.com",
        formFactor: "mobile",
        createdAt: new Date("2026-10-29T10:00:00Z"),
      }),
    );
    await store.insertRun(
      makeSampleRow({
        id: "prev-mobile",
        url: "https://example.com",
        formFactor: "mobile",
        createdAt: new Date("2026-10-29T11:00:00Z"),
      }),
    );
    await store.insertRun(
      makeSampleRow({
        id: "curr-mobile",
        url: "https://example.com",
        formFactor: "mobile",
        createdAt: new Date("2026-10-29T12:00:00Z"),
      }),
    );

    const prevWithExclude = await store.findPreviousRun({
      url: "https://example.com",
      formFactor: "mobile",
      excludeId: "curr-mobile",
    });
    expect(prevWithExclude?.id).toBe("prev-mobile");

    const latestWithoutExclude = await store.findPreviousRun({
      url: "https://example.com",
      formFactor: "mobile",
    });
    expect(latestWithoutExclude?.id).toBe("curr-mobile");

    const noneForDesktop = await store.findPreviousRun({
      url: "https://example.com",
      formFactor: "desktop",
    });
    expect(noneForDesktop).toBeNull();
  });

  describe("getRun (ID, prefix, latest, and error mapping)", () => {
    it("resolves exact match by full UUID or exact short ID", async () => {
      const row = await store.insertRun(
        makeSampleRow({ id: "3f74b419-f027-4c07-b359-5f2105e46342" }),
      );
      expect(
        (await store.getRun("3f74b419-f027-4c07-b359-5f2105e46342")).id,
      ).toBe(row.id);

      const shortRow = await store.insertRun(makeSampleRow({ id: "short" }));
      expect((await store.getRun("short")).id).toBe(shortRow.id);
    });

    it("resolves a unique short ID prefix (>= 6 characters)", async () => {
      const row = await store.insertRun(
        makeSampleRow({ id: "abcdef12-3456-7890-abcd-ef1234567890" }),
      );
      expect((await store.getRun("abcdef")).id).toBe(row.id);
    });

    it("throws LighthouseRunNotFoundError when prefix is less than MIN_PREFIX_LENGTH and not exact", async () => {
      await store.insertRun(
        makeSampleRow({ id: "abcdef12-3456-7890-abcd-ef1234567890" }),
      );
      await expect(store.getRun("abcde")).rejects.toThrow(
        LighthouseRunNotFoundError,
      );
      await expect(store.getRun("abcde")).rejects.toThrow(
        new RegExp(`Minimum ${MIN_PREFIX_LENGTH} characters required`),
      );
    });

    it("throws LighthouseRunNotFoundError when no matching record is found", async () => {
      await expect(
        store.getRun("99999999-9999-9999-9999-999999999999"),
      ).rejects.toThrow(LighthouseRunNotFoundError);
      await expect(store.getRun("999999")).rejects.toThrow(/not found/i);
    });

    it("throws AmbiguousRunIdError when short ID prefix matches multiple records", async () => {
      await store.insertRun(
        makeSampleRow({ id: "abcdef11-0000-0000-0000-000000000000" }),
      );
      await store.insertRun(
        makeSampleRow({ id: "abcdef22-0000-0000-0000-000000000000" }),
      );

      await expect(store.getRun("abcdef")).rejects.toThrow(AmbiguousRunIdError);
      await expect(store.getRun("abcdef")).rejects.toThrow(
        /Matches multiple runs/,
      );
    });

    it("escapes SQL wildcards (% and _) correctly during prefix lookup", async () => {
      await store.insertRun(makeSampleRow({ id: "test-run-001" }));
      await store.insertRun(makeSampleRow({ id: "test%special-id" }));
      await store.insertRun(makeSampleRow({ id: "test_underscore-id" }));

      expect((await store.getRun("test%spe")).id).toBe("test%special-id");
      expect((await store.getRun("test_und")).id).toBe("test_underscore-id");

      await expect(store.getRun("test%001")).rejects.toThrow(
        LighthouseRunNotFoundError,
      );
      await expect(store.getRun("test_run")).rejects.toThrow(
        LighthouseRunNotFoundError,
      );
    });

    it("resolves the most recent run when idOrPrefix is omitted and throws when empty", async () => {
      await expect(store.getRun()).rejects.toThrow(LighthouseRunNotFoundError);
      await expect(store.getRun()).rejects.toThrow(/No audit runs found/i);

      await store.insertRun(
        makeSampleRow({
          id: "run-first",
          createdAt: new Date("2026-11-04T10:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "run-second",
          createdAt: new Date("2026-11-04T12:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "run-third",
          createdAt: new Date("2026-11-04T11:00:00Z"),
        }),
      );

      expect((await store.getRun()).id).toBe("run-second");
    });
  });

  describe("diffRuns, resolveReportHtmlPath & listRunsWithTotal", () => {
    it("computes pairwise deltas and validates symlink-confined HTML report paths", async () => {
      const runDir = join(artifactsDir, "diff-run-2");
      mkdirSync(runDir, { recursive: true });
      const htmlPath = join(runDir, "report.html");
      writeFileSync(htmlPath, "<html><body>Diff Run 2</body></html>");

      await store.insertRun(
        makeSampleRow({
          id: "diff-run-1",
          performanceScore: 70,
          lcpMs: 2500,
          htmlReportPath: join(artifactsDir, "missing", "report.html"),
          createdAt: new Date("2026-11-10T10:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "diff-run-2",
          performanceScore: 95,
          lcpMs: 1200,
          htmlReportPath: htmlPath,
          createdAt: new Date("2026-11-10T11:00:00Z"),
        }),
      );

      const diff = await store.diffRuns("diff-run-1", "diff-run-2");
      expect(diff.baseline.id).toBe("diff-run-1");
      expect(diff.comparison.id).toBe("diff-run-2");
      expect(diff.deltas.scores.performanceScore).toBe(25);
      expect(diff.deltas.metrics.lcpMs).toBe(-1300);

      const resolvedValid = await store.resolveReportHtmlPath("diff-run-2");
      expect(resolvedValid.run.id).toBe("diff-run-2");
      expect(resolvedValid.safePath).toBe(htmlPath);

      const resolvedMissing = await store.resolveReportHtmlPath("diff-run-1");
      expect(resolvedMissing.safePath).toBeNull();
    });

    it("filters case-insensitively by search substring and returns matching total independent of pagination", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "s1",
          url: "https://Docs.Example.com/guide",
          formFactor: "mobile",
          createdAt: new Date("2026-11-10T10:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "s2",
          url: "https://example.com/100%_test",
          formFactor: "mobile",
          createdAt: new Date("2026-11-10T11:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "s3",
          url: "https://unrelated.dev/home",
          formFactor: "mobile",
          createdAt: new Date("2026-11-10T12:00:00Z"),
        }),
      );

      const searchResult = await store.listRunsWithTotal({
        search: "example.com",
        limit: 1,
        offset: 0,
      });
      expect(searchResult.total).toBe(2);
      expect(searchResult.runs.map((r) => r.id)).toEqual(["s2"]);

      const wildcardSearch = await store.listRunsWithTotal({
        search: "100%_test",
      });
      expect(wildcardSearch.total).toBe(1);
      expect(wildcardSearch.runs.map((r) => r.id)).toEqual(["s2"]);

      await store.insertRun(
        makeSampleRow({
          id: "s4-slash",
          url: "https://example.com/a/anything",
          formFactor: "mobile",
          createdAt: new Date("2026-11-10T13:00:00Z"),
        }),
      );
      expect((await store.listRunsWithTotal({ search: "a/%" })).total).toBe(0);
      expect(
        (await store.listRunsWithTotal({ search: "a/any" })).runs.map(
          (r) => r.id,
        ),
      ).toEqual(["s4-slash"]);
      expect((await store.listRunsWithTotal()).total).toBe(4);
    });

    it("filters by throttlingMethod across listRuns and listRunsWithTotal", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "t-sim",
          throttlingMethod: "simulate",
          formFactor: "mobile",
          createdAt: new Date("2026-11-10T10:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "t-dev-1",
          throttlingMethod: "devtools",
          formFactor: "desktop",
          createdAt: new Date("2026-11-10T11:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "t-dev-2",
          throttlingMethod: "devtools",
          formFactor: "mobile",
          createdAt: new Date("2026-11-10T12:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "t-prov",
          throttlingMethod: "provided",
          formFactor: "desktop",
          createdAt: new Date("2026-11-10T13:00:00Z"),
        }),
      );

      const devtoolsAll = await store.listRuns({
        throttlingMethod: "devtools",
      });
      expect(devtoolsAll.map((r) => r.id)).toEqual(["t-dev-2", "t-dev-1"]);

      const devtoolsPaged = await store.listRunsWithTotal({
        throttlingMethod: "devtools",
        limit: 1,
        offset: 0,
      });
      expect(devtoolsPaged.total).toBe(2);
      expect(devtoolsPaged.runs.map((r) => r.id)).toEqual(["t-dev-2"]);

      const combined = await store.listRunsWithTotal({
        throttlingMethod: "devtools",
        formFactor: "desktop",
      });
      expect(combined.total).toBe(1);
      expect(combined.runs.map((r) => r.id)).toEqual(["t-dev-1"]);

      const providedOnly = await store.listRunsWithTotal({
        throttlingMethod: "provided",
      });
      expect(providedOnly.total).toBe(1);
      expect(providedOnly.runs.map((r) => r.id)).toEqual(["t-prov"]);
    });

    it("preserves null summaryJson for malformed rows and avoids false insight diffs in both directions", async () => {
      const malformedSummary = {
        unexpected: true,
      } as unknown as NewLighthouseRunRecord["summaryJson"];

      const inserted = await store.insertRun(
        makeSampleRow({
          id: "malformed-summary-1",
          summaryJson: malformedSummary,
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "malformed-summary-2",
          summaryJson:
            "bad-json" as unknown as NewLighthouseRunRecord["summaryJson"],
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "valid-with-findings",
          summaryJson: {
            lcpElement: null,
            lcpPhases: null,
            clsCulprits: [
              {
                element: {
                  selector: "header > div.banner",
                  snippet: '<div class="banner"></div>',
                  nodeLabel: "Banner",
                  path: null,
                  lhId: null,
                  boundingRect: {
                    top: 0,
                    bottom: 50,
                    left: 0,
                    right: 300,
                    width: 300,
                    height: 50,
                  },
                },
                score: 0.18,
                causes: [],
              },
            ],
            insights: [
              {
                id: "render-blocking-insight",
                title: "Render blocking requests",
                description: "Requests block initial render.",
                score: 0.25,
                scoreDisplayMode: "numeric",
                displayValue: "Est savings: 420 ms",
                metricSavings: { LCP: 420 },
                replacesAudits: [],
              },
            ],
            failedAudits: [],
            runWarnings: [],
            runtimeError: null,
            medianMetadata: null,
          },
        }),
      );

      expect(inserted.summaryJson).toBeNull();

      const fetched = await store.getRun("malformed-summary-1");
      expect(fetched.summaryJson).toBeNull();

      const bothMalformed = await store.diffRuns(
        "malformed-summary-1",
        "malformed-summary-2",
      );
      expect(bothMalformed.deltas.insights).toEqual({
        resolved: [],
        regressed: [],
        clsCulpritDelta: null,
      });

      const validToMalformed = await store.diffRuns(
        "valid-with-findings",
        "malformed-summary-1",
      );
      expect(validToMalformed.deltas.insights).toEqual({
        resolved: [],
        regressed: [],
        clsCulpritDelta: null,
      });

      const malformedToValid = await store.diffRuns(
        "malformed-summary-1",
        "valid-with-findings",
      );
      expect(malformedToValid.deltas.insights).toEqual({
        resolved: [],
        regressed: [],
        clsCulpritDelta: null,
      });
    });

    it("tolerates raw syntactically corrupt summary_json in SQLite across listRuns, getRun, and diffRuns", async () => {
      const callerDb = createManagedDatabase({ memory: true });
      try {
        const wrappedStore = createLighthouseStore({
          db: callerDb.db,
          artifactsDir,
        });

        await wrappedStore.insertRun(
          makeSampleRow({
            id: "valid-against-raw-corrupt",
            performanceScore: 78,
            lcpMs: 2400,
            summaryJson: {
              lcpElement: null,
              lcpPhases: null,
              clsCulprits: [
                {
                  element: {
                    selector: "header > div.banner",
                    snippet: '<div class="banner"></div>',
                    nodeLabel: "Banner",
                    path: null,
                    lhId: null,
                    boundingRect: {
                      top: 0,
                      bottom: 50,
                      left: 0,
                      right: 300,
                      width: 300,
                      height: 50,
                    },
                  },
                  score: 0.18,
                  causes: [],
                },
              ],
              insights: [
                {
                  id: "render-blocking-insight",
                  title: "Render blocking requests",
                  description: "Requests block initial render.",
                  score: 0.25,
                  scoreDisplayMode: "numeric",
                  displayValue: "Est savings: 420 ms",
                  metricSavings: { LCP: 420 },
                  replacesAudits: [],
                },
              ],
              failedAudits: [],
              runWarnings: [],
              runtimeError: null,
              medianMetadata: null,
            },
          }),
        );

        await Effect.runPromise(
          callerDb.db.write((tx) => {
            tx.run(sql`
              INSERT INTO lighthouse_runs (
                id, url, final_url, form_factor, throttling_method,
                performance_score, accessibility_score, best_practices_score, seo_score,
                lcp_ms, cls, tbt_ms, fcp_ms, si_ms, ttfb_ms,
                summary_json, json_report_path, html_report_path, duration_ms, created_at
              ) VALUES (
                'raw-corrupt-json-run', 'https://example.com', 'https://example.com/', 'mobile', 'simulate',
                83, 100, 92, 98,
                2100, 0.02, 45, 780, 1150, 95,
                '{not-valid-json', '/tmp/raw-corrupt/report.json', '/tmp/raw-corrupt/report.html', 4100, 1793304000000
              )
            `);
          }),
        );

        const listed = await wrappedStore.listRuns();
        const corruptFromList = listed.find(
          (run) => run.id === "raw-corrupt-json-run",
        );
        expect(corruptFromList).toBeDefined();
        expect("summaryJson" in (corruptFromList ?? {})).toBe(false);

        const fetched = await wrappedStore.getRun("raw-corrupt-json-run");
        expect(fetched.summaryJson).toBeNull();

        const validToCorrupt = await wrappedStore.diffRuns(
          "valid-against-raw-corrupt",
          "raw-corrupt-json-run",
        );
        expect(validToCorrupt.comparison.summaryJson).toBeNull();
        expect(validToCorrupt.deltas.scores.performanceScore).toBe(5);
        expect(validToCorrupt.deltas.metrics.lcpMs).toBe(-300);
        expect(validToCorrupt.deltas.insights).toEqual({
          resolved: [],
          regressed: [],
          clsCulpritDelta: null,
        });

        const corruptToValid = await wrappedStore.diffRuns(
          "raw-corrupt-json-run",
          "valid-against-raw-corrupt",
        );
        expect(corruptToValid.baseline.summaryJson).toBeNull();
        expect(corruptToValid.deltas.insights).toEqual({
          resolved: [],
          regressed: [],
          clsCulpritDelta: null,
        });
      } finally {
        await callerDb.dispose();
      }
    });

    it("resolves IDs via indexed range scan including uppercase UUID prefixes, \\uffff upper bounds, and EXPLAIN QUERY PLAN check", async () => {
      await store.insertRun(
        makeSampleRow({ id: "abcdef11-0000-4000-8000-000000000001" }),
      );
      await store.insertRun(makeSampleRow({ id: "01234\uffff999" }));
      await store.insertRun(
        makeSampleRow({ id: "\uffff\uffff\uffff\uffff\uffff\uffff-tail" }),
      );

      expect((await store.getRun("ABCDEF")).id).toBe(
        "abcdef11-0000-4000-8000-000000000001",
      );
      expect((await store.getRun("01234\uffff")).id).toBe("01234\uffff999");
      expect(
        (await store.getRun("\uffff\uffff\uffff\uffff\uffff\uffff")).id,
      ).toBe("\uffff\uffff\uffff\uffff\uffff\uffff-tail");

      const planRows = await Effect.runPromise(
        managedDb.db.read((rawDb) =>
          rawDb.all<{ detail: string }>(
            sql`EXPLAIN QUERY PLAN SELECT id FROM lighthouse_runs WHERE id >= 'abcdef' AND id < 'abcdeg' ORDER BY id ASC LIMIT 6`,
          ),
        ),
      );
      const details = planRows.map((row) => row.detail).join(" | ");
      expect(details).toContain("SEARCH lighthouse_runs");
      expect(details).not.toContain("SCAN lighthouse_runs");
    });

    it("resolves supplementary Unicode IDs in SQLite UTF-8 byte order without surrogate corruption or \\uffff false matches", async () => {
      await store.insertRun(makeSampleRow({ id: "0123\uD800\uDFFF-run" }));
      await store.insertRun(makeSampleRow({ id: "01234\uffff999" }));
      await store.insertRun(makeSampleRow({ id: "01234🚀-tail" }));
      await store.insertRun(
        makeSampleRow({ id: "\uffff\uffff\uffff\uffff\uffff\uffff-tail" }),
      );
      await store.insertRun(makeSampleRow({ id: "🚀-rocket" }));
      await store.insertRun(makeSampleRow({ id: "01234\ud7ff-gap" }));
      await store.insertRun(makeSampleRow({ id: "01234\ue000-next" }));
      await store.insertRun(makeSampleRow({ id: "abcde\u{10FFFF}-carry" }));
      await store.insertRun(makeSampleRow({ id: "abcdf0-next" }));
      await store.insertRun(
        makeSampleRow({
          id: "\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}-max",
        }),
      );

      expect((await store.getRun("0123\uD800\uDFFF")).id).toBe(
        "0123\uD800\uDFFF-run",
      );
      expect((await store.getRun("01234\uffff")).id).toBe("01234\uffff999");
      expect((await store.getRun("01234🚀")).id).toBe("01234🚀-tail");
      expect(
        (await store.getRun("\uffff\uffff\uffff\uffff\uffff\uffff")).id,
      ).toBe("\uffff\uffff\uffff\uffff\uffff\uffff-tail");
      expect((await store.getRun("🚀-roc")).id).toBe("🚀-rocket");
      expect((await store.getRun("01234\ud7ff")).id).toBe("01234\ud7ff-gap");
      expect((await store.getRun("abcde\u{10FFFF}")).id).toBe(
        "abcde\u{10FFFF}-carry",
      );
      expect(
        (
          await store.getRun(
            "\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}",
          )
        ).id,
      ).toBe(
        "\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}\u{10FFFF}-max",
      );
    });

    it("aborts persistBatch without inserting or leaving artifacts if signal fires while db.write is reopening", async () => {
      const abortController = new AbortController();
      const delayedDb: typeof managedDb.db = {
        ...managedDb.db,
        write: (fn) =>
          Effect.gen(function* () {
            // Simulate reopening after idle-close where abort happens before tx callback executes.
            abortController.abort(new Error("cancelled during db reopen"));
            return yield* managedDb.db.write(fn);
          }),
      };
      const delayedStore = createLighthouseStore({
        db: delayedDb,
        artifactsDir,
      });
      const sample = makeSampleRow({ id: "template-run" });
      const batch: LighthouseBatchExecutionResult = {
        validatedUrl: sample.url,
        formFactor: sample.formFactor,
        throttlingMethod: sample.throttlingMethod,
        normalized: {
          requestedUrl: sample.url,
          finalUrl: sample.finalUrl,
          scores: {
            performanceScore: sample.performanceScore,
            accessibilityScore: sample.accessibilityScore,
            bestPracticesScore: sample.bestPracticesScore,
            seoScore: sample.seoScore,
          },
          metrics: {
            lcpMs: sample.lcpMs,
            cls: sample.cls,
            tbtMs: sample.tbtMs,
            fcpMs: sample.fcpMs,
            siMs: sample.siMs,
            ttfbMs: sample.ttfbMs,
          },
          summary: sample.summaryJson,
        },
        reportJson: '{"ok":true}',
        reportHtml: "<html></html>",
        durationMs: 1200,
        representativeRunIndex: 0,
        totalRuns: 1,
      };

      await expect(
        delayedStore.persistBatch(batch, { signal: abortController.signal }),
      ).rejects.toBeInstanceOf(AuditCancelledError);
      expect(await delayedStore.listRuns()).toEqual([]);
      expect(readdirSync(artifactsDir)).toEqual([]);

      const persisted = await store.persistBatch(batch);
      expect(persisted.run.url).toBe(sample.url);
    });

    it("rethrows unexpected non-domain errors from synchronous db.read callbacks", async () => {
      const boom = new Error("unexpected sqlite driver fault");
      const failingDb: typeof managedDb.db = {
        ...managedDb.db,
        read: (fn) =>
          Effect.sync(() =>
            fn({
              select: () => {
                throw boom;
              },
            } as never),
          ),
      };
      const failingStore = createLighthouseStore({
        db: failingDb,
        artifactsDir,
      });
      await expect(failingStore.getRun("any-id")).rejects.toThrow(
        "unexpected sqlite driver fault",
      );
    });
  });
});
