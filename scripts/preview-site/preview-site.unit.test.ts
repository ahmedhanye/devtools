import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startPreviewServer, startPreviewServerCli } from "./preview-site";

const tempDirs: string[] = [];
const servers: ReturnType<typeof Bun.serve>[] = [];

function makeOutDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "preview-site-"));
  tempDirs.push(dir);
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "index.html"), "<h1>Home</h1>");
  writeFileSync(path.join(dir, "docs", "index.html"), "<h1>Docs</h1>");
  writeFileSync(path.join(dir, "about.html"), "<h1>About</h1>");
  writeFileSync(path.join(dir, "404.html"), "<h1>Custom 404</h1>");
  writeFileSync(path.join(dir, "install.sh"), "#!/bin/sh\necho hi\n");
  return dir;
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    await server?.stop(true);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("startPreviewServer", () => {
  it("serves static export mounted at /devtools with redirects, fallbacks, and 404 handling", async () => {
    const outDir = makeOutDir();
    const server = startPreviewServer({
      outDir,
      port: 0,
      basePath: "devtools/",
    });
    servers.push(server);
    const origin = `http://127.0.0.1:${server.port}`;

    const rootRes = await fetch(`${origin}/`, { redirect: "manual" });
    expect(rootRes.status).toBe(302);
    expect(rootRes.headers.get("location")).toBe("/devtools/");

    const baseRes = await fetch(`${origin}/devtools`, { redirect: "manual" });
    expect(baseRes.status).toBe(302);
    expect(baseRes.headers.get("location")).toBe("/devtools/");

    const homeRes = await fetch(`${origin}/devtools/`);
    expect(homeRes.status).toBe(200);
    expect(await homeRes.text()).toContain("<h1>Home</h1>");

    const docsRes = await fetch(`${origin}/devtools/docs/`);
    expect(docsRes.status).toBe(200);
    expect(await docsRes.text()).toContain("<h1>Docs</h1>");

    const aboutRes = await fetch(`${origin}/devtools/about`);
    expect(aboutRes.status).toBe(200);
    expect(await aboutRes.text()).toContain("<h1>About</h1>");

    const installerRes = await fetch(`${origin}/devtools/install.sh`);
    expect(installerRes.status).toBe(200);
    expect(await installerRes.text()).toContain("echo hi");

    const outsideRes = await fetch(`${origin}/other`);
    expect(outsideRes.status).toBe(404);
    expect(await outsideRes.text()).toContain("Custom 404");

    const missingRes = await fetch(`${origin}/devtools/missing`);
    expect(missingRes.status).toBe(404);
    expect(await missingRes.text()).toContain("Custom 404");

    const traversalRes = await fetch(`${origin}/devtools/%2e%2e/etc/passwd`);
    expect(traversalRes.status).toBe(404);

    const malformedPctRes = await fetch(`${origin}/devtools/%E0%A4%A`);
    expect(malformedPctRes.status).toBe(404);

    const barePctRes = await fetch(`${origin}/devtools/%`);
    expect(barePctRes.status).toBe(404);
  });

  it("supports root basePath and plain 404 when 404.html is absent", async () => {
    const outDir = mkdtempSync(path.join(os.tmpdir(), "preview-root-"));
    tempDirs.push(outDir);
    writeFileSync(path.join(outDir, "index.html"), "<h1>Root</h1>");

    const server = startPreviewServer({
      outDir,
      basePath: "/",
      port: 0,
      env: { PORT: "not-a-number" },
    });
    servers.push(server);
    const origin = `http://127.0.0.1:${server.port}`;

    const homeRes = await fetch(`${origin}/`);
    expect(homeRes.status).toBe(200);
    expect(await homeRes.text()).toContain("<h1>Root</h1>");

    const missingRes = await fetch(`${origin}/nope`);
    expect(missingRes.status).toBe(404);
    expect(await missingRes.text()).toBe("Not Found");
  });

  it("uses default hostname and /devtools basePath when options are omitted", async () => {
    const server = startPreviewServer({ env: { PORT: "0" } });
    servers.push(server);
    expect(server.hostname).toBe("127.0.0.1");
    expect(server.port).toBeGreaterThan(0);

    const redirectRes = await fetch(`http://127.0.0.1:${server.port}/`, {
      redirect: "manual",
    });
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get("location")).toBe("/devtools/");
  });

  it("derives basePath from NEXT_PUBLIC_SITE_URL when basePath option is omitted", async () => {
    const outDir = makeOutDir();

    const rootEnvServer = startPreviewServer({
      outDir,
      port: 0,
      env: { NEXT_PUBLIC_SITE_URL: "https://example.com/" },
    });
    servers.push(rootEnvServer);
    const rootRes = await fetch(`http://127.0.0.1:${rootEnvServer.port}/`);
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toContain("<h1>Home</h1>");

    const customEnvServer = startPreviewServer({
      outDir,
      port: 0,
      env: { NEXT_PUBLIC_SITE_URL: "https://example.com/custom-docs///" },
    });
    servers.push(customEnvServer);
    const customRedirect = await fetch(
      `http://127.0.0.1:${customEnvServer.port}/`,
      { redirect: "manual" },
    );
    expect(customRedirect.status).toBe(302);
    expect(customRedirect.headers.get("location")).toBe("/custom-docs/");

    const defaultEnvServer = startPreviewServer({
      outDir,
      port: 0,
      env: { NEXT_PUBLIC_SITE_URL: "   " },
    });
    servers.push(defaultEnvServer);
    const defaultRedirect = await fetch(
      `http://127.0.0.1:${defaultEnvServer.port}/`,
      { redirect: "manual" },
    );
    expect(defaultRedirect.status).toBe(302);
    expect(defaultRedirect.headers.get("location")).toBe("/devtools/");

    const overrideServer = startPreviewServer({
      outDir,
      port: 0,
      basePath: "/override",
      env: { NEXT_PUBLIC_SITE_URL: "https://example.com/" },
    });
    servers.push(overrideServer);
    const overrideRedirect = await fetch(
      `http://127.0.0.1:${overrideServer.port}/`,
      { redirect: "manual" },
    );
    expect(overrideRedirect.status).toBe(302);
    expect(overrideRedirect.headers.get("location")).toBe("/override/");
  });

  it("starts and logs the normalized basePath via startPreviewServerCli", () => {
    const outDir = makeOutDir();
    const writes: string[] = [];
    const originalWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    };

    try {
      const defaultServer = startPreviewServerCli({ outDir, port: 0 });
      servers.push(defaultServer);
      expect(writes.at(-1)).toBe(
        `Preview server listening at http://${defaultServer.hostname}:${defaultServer.port}/devtools/\n`,
      );

      const customServer = startPreviewServerCli({
        outDir,
        port: 0,
        basePath: "docs/",
      });
      servers.push(customServer);
      expect(writes.at(-1)).toBe(
        `Preview server listening at http://${customServer.hostname}:${customServer.port}/docs/\n`,
      );

      const rootServer = startPreviewServerCli({
        outDir,
        port: 0,
        basePath: "/",
      });
      servers.push(rootServer);
      expect(writes.at(-1)).toBe(
        `Preview server listening at http://${rootServer.hostname}:${rootServer.port}/\n`,
      );
    } finally {
      process.stdout.write = originalWrite;
    }
  });
});
