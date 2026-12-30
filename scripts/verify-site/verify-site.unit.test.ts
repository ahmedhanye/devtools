import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  resolveStaticTarget,
  runVerifySiteCli,
  verifySiteExport,
} from "./verify-site";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "verify-site-"));
  tempDirs.push(dir);
  return dir;
}

function seedValidExport(
  outDir: string,
  installerContent = "#!/bin/sh\necho ok\n",
): string {
  const sourceDir = makeTempDir();
  const installerSourcePath = path.join(sourceDir, "install.sh");
  writeFileSync(installerSourcePath, installerContent);

  mkdirSync(path.join(outDir, "api"), { recursive: true });
  mkdirSync(path.join(outDir, "docs"), { recursive: true });
  mkdirSync(path.join(outDir, "_next", "static"), { recursive: true });

  writeFileSync(path.join(outDir, ".nojekyll"), "");
  writeFileSync(path.join(outDir, "install.sh"), installerContent);
  writeFileSync(path.join(outDir, "sitemap.xml"), "<urlset></urlset>");
  writeFileSync(path.join(outDir, "robots.txt"), "User-agent: *");
  writeFileSync(path.join(outDir, "llms.txt"), "# DevTools");
  writeFileSync(path.join(outDir, "llms-full.txt"), "# DevTools Full");
  writeFileSync(
    path.join(outDir, "api", "search"),
    JSON.stringify({ docs: ["/docs"] }),
  );
  writeFileSync(
    path.join(outDir, "_next", "static", "app.js"),
    "console.log(1);",
  );
  writeFileSync(
    path.join(outDir, "index.html"),
    '<html><body><a href="/devtools/docs/">Docs</a><script src="/devtools/_next/static/app.js"></script><a href="https://example.com">Ext</a><a href="#top">Top</a><a href="?tab=overview">Query</a><a href="relative.html">Rel</a></body></html>',
  );
  writeFileSync(
    path.join(outDir, "docs", "index.html"),
    '<html><body><a href="/devtools/">Home</a><a href="/devtools/docs">Docs Root</a><a href="/devtools/standalone">Fallback</a></body></html>',
  );
  writeFileSync(path.join(outDir, "standalone.html"), "<html></html>");
  writeFileSync(path.join(outDir, "relative.html"), "<html></html>");
  writeFileSync(path.join(outDir, "404.html"), "<html>404</html>");
  return installerSourcePath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined && dir.length > 0) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("verifySiteExport", () => {
  it("passes on a valid static export with basePath, search JSON, and installer parity", () => {
    const outDir = makeTempDir();
    const installerSourcePath = seedValidExport(outDir);

    const result = verifySiteExport({
      outDir,
      installerSourcePath,
      basePath: "/devtools",
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.checkedHtmlFiles).toBe(5);
    expect(result.checkedLinks).toBe(6);
  });

  it("reports missing export directory", () => {
    const missing = path.join(makeTempDir(), "does-not-exist");
    const result = verifySiteExport({ outDir: missing });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("Export directory not found");
  });

  it("reports missing required files, empty files, and missing installer source", () => {
    const outDir = makeTempDir();
    writeFileSync(path.join(outDir, "index.html"), "");
    const result = verifySiteExport({
      outDir,
      installerSourcePath: path.join(outDir, "missing-install.sh"),
    });

    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes(".nojekyll"))).toBe(true);
    expect(result.errors.some((e) => e.includes("404.html"))).toBe(true);
    expect(
      result.errors.some((e) =>
        e.includes("Required file is empty: index.html"),
      ),
    ).toBe(true);
    expect(
      result.errors.some((e) =>
        e.includes("Missing canonical installer source"),
      ),
    ).toBe(true);
  });

  it("reports install.sh byte mismatch and invalid search index JSON", () => {
    const outDir = makeTempDir();
    const installerSourcePath = seedValidExport(outDir);
    writeFileSync(path.join(outDir, "install.sh"), "#!/bin/sh\necho drift\n");
    writeFileSync(path.join(outDir, "api", "search"), "not-json");

    let result = verifySiteExport({ outDir, installerSourcePath });
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) => e.includes("install.sh byte mismatch")),
    ).toBe(true);
    expect(result.errors.some((e) => e.includes("invalid JSON"))).toBe(true);

    writeFileSync(path.join(outDir, "api", "search"), "[]");
    result = verifySiteExport({ outDir, installerSourcePath });
    expect(result.errors.some((e) => e.includes("must be a JSON object"))).toBe(
      true,
    );

    writeFileSync(
      path.join(outDir, "api", "search"),
      JSON.stringify({ empty: true }),
    );
    result = verifySiteExport({ outDir, installerSourcePath });
    expect(
      result.errors.some((e) => e.includes("does not contain /docs")),
    ).toBe(true);
  });

  it("reports missing basePath prefix, broken links, and path traversal", () => {
    const outDir = makeTempDir();
    const installerSourcePath = seedValidExport(outDir);
    writeFileSync(
      path.join(outDir, "index.html"),
      '<a href="/unprefixed/">Bad</a><a href="/devtools/missing/">Missing</a><a href="/devtools/../../etc/passwd">Traversal</a>',
    );

    const result = verifySiteExport({ outDir, installerSourcePath });
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) => e.includes("missing basePath prefix")),
    ).toBe(true);
    expect(
      result.errors.some((e) =>
        e.includes("broken internal link '/devtools/missing/'"),
      ),
    ).toBe(true);
    expect(
      result.errors.some((e) =>
        e.includes("broken internal link '/devtools/../../etc/passwd'"),
      ),
    ).toBe(true);
  });

  it("validates relative links against the page directory and rejects broken or escaping targets", () => {
    const outDir = makeTempDir();
    const installerSourcePath = seedValidExport(outDir);
    writeFileSync(
      path.join(outDir, "index.html"),
      '<a href="./missing/">Missing</a><a href="../nope.html">Escape</a><a href="relative.html">Ok</a>',
    );
    writeFileSync(
      path.join(outDir, "docs", "index.html"),
      '<a href="../standalone.html">Parent</a><a href="./missing-doc/">MissingDoc</a>',
    );

    const result = verifySiteExport({ outDir, installerSourcePath });
    expect(result.ok).toBe(false);
    expect(result.errors.toSorted()).toEqual([
      "docs/index.html: broken relative link './missing-doc/'",
      "index.html: broken relative link '../nope.html'",
      "index.html: broken relative link './missing/'",
    ]);
  });

  it("supports root basePath '/' without prefix errors", () => {
    const outDir = makeTempDir();
    const installerSourcePath = seedValidExport(outDir);
    writeFileSync(
      path.join(outDir, "index.html"),
      '<a href="/docs/">Docs</a><a href="/missing-root/">Missing</a>',
    );
    writeFileSync(
      path.join(outDir, "docs", "index.html"),
      '<a href="/">Home</a>',
    );

    const result = verifySiteExport({
      outDir,
      installerSourcePath,
      basePath: "/",
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      "index.html: broken internal link '/missing-root/'",
    ]);
  });

  it("returns 0 on success and 1 on failure from runVerifySiteCli", () => {
    const outDir = makeTempDir();
    const installerSourcePath = seedValidExport(outDir);
    expect(runVerifySiteCli({ outDir, installerSourcePath })).toBe(0);
    expect(
      runVerifySiteCli({
        outDir: path.join(makeTempDir(), "missing"),
        installerSourcePath,
      }),
    ).toBe(1);
  });

  it("handles malformed percent-encoding, multi-slash paths, missing root index, and real outside files in resolveStaticTarget", () => {
    const parentDir = makeTempDir();
    const outDir = path.join(parentDir, "out");
    mkdirSync(path.join(outDir, "docs"), { recursive: true });
    writeFileSync(path.join(parentDir, "secret.txt"), "top-secret");
    writeFileSync(path.join(parentDir, "out.html"), "<h1>Sibling</h1>");
    writeFileSync(path.join(outDir, "docs", "index.html"), "<h1>Docs</h1>");

    expect(resolveStaticTarget(outDir, "/%E0%A4%A")).toBeNull();
    expect(resolveStaticTarget(outDir, "/%")).toBeNull();
    expect(resolveStaticTarget(outDir, "/")).toBeNull();
    expect(resolveStaticTarget(outDir, "/%2e%2f")).toBeNull();
    expect(resolveStaticTarget(outDir, "../secret.txt")).toBeNull();
    expect(resolveStaticTarget(outDir, "//docs/")).toBe(
      path.join(path.resolve(outDir), "docs", "index.html"),
    );

    const installerSourcePath = seedValidExport(outDir);
    writeFileSync(
      path.join(outDir, "index.html"),
      '<a href="/devtools/%E0%A4%A">BadPct</a><a href="/devtools/%">BarePct</a><a href="/devtools/../secret.txt">Outside</a>',
    );
    const result = verifySiteExport({ outDir, installerSourcePath });
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) =>
        e.includes("broken internal link '/devtools/%E0%A4%A'"),
      ),
    ).toBe(true);
    expect(
      result.errors.some((e) =>
        e.includes("broken internal link '/devtools/%'"),
      ),
    ).toBe(true);
    expect(
      result.errors.some((e) =>
        e.includes("broken internal link '/devtools/../secret.txt'"),
      ),
    ).toBe(true);
  });
});
