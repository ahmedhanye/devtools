import { describe, expect, it } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parseVerifyBinArgs,
  runVerifyBinMain,
  verifyStandaloneBinary,
} from "./verify-bin";

function createFakeBinary(dir: string): string {
  const binPath = join(dir, "devtools");
  writeFileSync(
    binPath,
    `#!/usr/bin/env node
const http = require("node:http");
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("0.1.0");
} else if (args[0] === "--help") {
  console.log("devtools CLI");
} else if (args[0] === "browser") {
  console.log("{}");
} else if (args[0] === "update") {
  Promise.all([
    fetch(process.env.DEVTOOLS_RELEASE_BASE_URL + "/latest", { redirect: "manual" }),
    fetch(process.env.DEVTOOLS_RELEASE_BASE_URL + "/missing"),
  ]).then(() => {
    console.log(JSON.stringify({ status: "update_available" }));
  });
} else if (args[0] === "lighthouse") {
  fetch(args[1]).then(() => {
    console.log(JSON.stringify({ finalUrl: args[1] ?? "http://127.0.0.1/" }));
  });
} else if (args[0] === "web") {
  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];
    if (pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end('<html><script src="/_next/static/chunks/app.js"></script></html>');
    } else if (pathname === "/_next/static/chunks/app.js") {
      res.writeHead(200, { "Content-Type": "application/javascript" });
      res.end("console.log('ok');");
    } else if (pathname === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
    } else if (pathname === "/api/lighthouse/audits/active") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ active: false, job: null }));
    } else if (pathname.startsWith("/api/")) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Route not found" } }));
    } else {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><body>404</body></html>");
    }
  });
  server.listen(0, "127.0.0.1", () => {
    const addr = server.address();
    console.log(\`http://127.0.0.1:\${addr.port}\`);
  });
  process.on("SIGTERM", () => {
    server.close();
    process.exit(0);
  });
}
`,
  );
  chmodSync(binPath, 0o755);
  return binPath;
}

describe("verify-bin script (Unit)", () => {
  it("parses --bin, --archive, --with-lighthouse, and --chrome-path flags", () => {
    expect(parseVerifyBinArgs([])).toEqual({
      binPath: undefined,
      archivePath: undefined,
      withLighthouse: false,
      chromePath: undefined,
    });
    expect(
      parseVerifyBinArgs([
        "--bin",
        "dist/devtools",
        "--with-lighthouse",
        "--chrome-path",
        "/usr/bin/chromium",
      ]),
    ).toEqual({
      binPath: "dist/devtools",
      archivePath: undefined,
      withLighthouse: true,
      chromePath: "/usr/bin/chromium",
    });
    expect(
      parseVerifyBinArgs([
        "--archive=dist/devtools-linux-x64.tar.gz",
        "--chrome-path=/bin/chrome",
      ]),
    ).toEqual({
      binPath: undefined,
      archivePath: "dist/devtools-linux-x64.tar.gz",
      withLighthouse: false,
      chromePath: "/bin/chrome",
    });
    expect(
      parseVerifyBinArgs([
        "--bin=/tmp/build=prod/devtools",
        "--archive=/tmp/rel=v1/devtools-linux-x64.tar.gz",
        "--chrome-path=/opt/chrome=canary/chrome",
      ]),
    ).toEqual({
      binPath: "/tmp/build=prod/devtools",
      archivePath: "/tmp/rel=v1/devtools-linux-x64.tar.gz",
      withLighthouse: false,
      chromePath: "/opt/chrome=canary/chrome",
    });
  });

  it("throws actionable errors when binary or archive path does not exist", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-verify-missing-"));
    try {
      await expect(
        verifyStandaloneBinary({ binPath: join(tmpDir, "missing-bin") }),
      ).rejects.toThrow("Compiled binary not found");
      await expect(
        verifyStandaloneBinary({ archivePath: join(tmpDir, "missing.tar.gz") }),
      ).rejects.toThrow("Release archive not found");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifies a hermetic binary outside repo and runVerifyBinMain", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-verify-bin-"));
    try {
      const binPath = createFakeBinary(tmpDir);
      await verifyStandaloneBinary({ binPath });
      expect(await runVerifyBinMain(false)).toBe(false);
      expect(
        await runVerifyBinMain(true, ["--bin", binPath], async () => {}),
      ).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifies a hermetic .tar.gz archive with --with-lighthouse and --chrome-path", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-verify-tar-"));
    try {
      const srcDir = join(tmpDir, "pkg");
      Bun.spawnSync(["mkdir", "-p", srcDir]);
      const binPath = createFakeBinary(srcDir);
      const archivePath = join(tmpDir, "devtools-test.tar.gz");
      await Bun.Archive.write(
        archivePath,
        { devtools: await Bun.file(binPath).bytes() },
        { compress: "gzip" },
      );
      await verifyStandaloneBinary({
        archivePath,
        withLighthouse: true,
        chromePath: "/mock/chrome",
      });

      const prevBrowsersDir = process.env.DEVTOOLS_BROWSERS_DIR;
      process.env.DEVTOOLS_BROWSERS_DIR = "/mock/browsers";
      try {
        await verifyStandaloneBinary({ archivePath });
      } finally {
        if (prevBrowsersDir === undefined) {
          delete process.env.DEVTOOLS_BROWSERS_DIR;
        } else {
          process.env.DEVTOOLS_BROWSERS_DIR = prevBrowsersDir;
        }
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15_000);

  it("times out and terminates child when web command stays silent without printing a port banner", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-verify-timeout-"));
    try {
      const binPath = join(tmpDir, "devtools");
      writeFileSync(
        binPath,
        `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("0.1.0");
} else if (args[0] === "--help") {
  console.log("devtools CLI");
} else if (args[0] === "browser") {
  console.log("{}");
} else if (args[0] === "update") {
  console.log(JSON.stringify({ status: "update_available" }));
} else if (args[0] === "web") {
  const timer = setInterval(() => {}, 1000);
  process.on("SIGTERM", () => {
    clearInterval(timer);
    process.exit(0);
  });
}
`,
      );
      chmodSync(binPath, 0o755);

      await expect(
        verifyStandaloneBinary({ binPath, webStartupTimeoutMs: 150 }),
      ).rejects.toThrow("devtools web failed to bind port");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
