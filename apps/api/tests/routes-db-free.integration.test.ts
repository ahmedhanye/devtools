import { describe, expect, it } from "bun:test";

describe("DB-free API route module loading", () => {
  it("loads health and lighthouse route modules without pulling in @devtools/db, drizzle-orm, or @devtools/lighthouse/wiring", async () => {
    const apiDir = `${import.meta.dir}/..`;
    const script = [
      'await import("./src/modules/health/index.ts");',
      'await import("./src/modules/lighthouse/index.ts");',
      "const loaded = [...Object.keys(require.cache)];",
      "const pattern = /(packages\\/db|@devtools\\/db|drizzle-orm|packages\\/lighthouse\\/src\\/wiring|@devtools\\/lighthouse\\/wiring|bun:sqlite)/;",
      "const forbidden = loaded.filter((id) => pattern.test(id));",
      "console.log(JSON.stringify({ loadedCount: loaded.length, forbidden }));",
    ].join("\n");

    const proc = Bun.spawn([process.execPath, "-e", script], {
      cwd: apiDir,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(exitCode, stderr).toBe(0);
    const parsed = JSON.parse(stdout.trim()) as {
      loadedCount: number;
      forbidden: string[];
    };
    expect(parsed.loadedCount).toBeGreaterThan(0);
    expect(parsed.forbidden).toEqual([]);
  });
});
