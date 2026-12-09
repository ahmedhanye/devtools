import { createHash } from "node:crypto";
import { describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const INSTALL_SH_PATH = resolve(import.meta.dir, "install.sh");

function resolveTargetAssetName(): string {
  const os = process.platform === "darwin" ? "darwin" : "linux";
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  return `devtools-${os}-${arch}.tar.gz`;
}

describe("scripts/install/install.sh (Integration)", () => {
  it("resolves /releases/latest redirect, verifies SHA256SUMS.txt, installs binary, and configures PATH idempotently", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-install-sh-"));
    const buildDir = join(tmpDir, "pkg");
    const homeDir = join(tmpDir, "home");
    const installDir = join(homeDir, ".local/bin");
    Bun.spawnSync(["mkdir", "-p", buildDir, homeDir]);

    const binScript = "#!/bin/sh\necho 0.1.0\n";
    writeFileSync(join(buildDir, "devtools"), binScript, "utf8");
    chmodSync(join(buildDir, "devtools"), 0o755);
    const assetName = resolveTargetAssetName();
    const tarPath = join(tmpDir, assetName);
    Bun.spawnSync(["tar", "-czf", tarPath, "-C", buildDir, "devtools"]);
    const archiveBytes = new Uint8Array(readFileSync(tarPath));
    const sha256 = createHash("sha256").update(archiveBytes).digest("hex");

    let port = 0;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        if (pathname === "/releases/latest") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: `http://127.0.0.1:${port}/releases/tag/v0.1.0`,
            },
          });
        }
        if (pathname === "/releases/tag/v0.1.0") {
          return new Response("ok", { status: 200 });
        }
        if (pathname === "/releases/download/v0.1.0/SHA256SUMS.txt") {
          return new Response(`${sha256}  ${assetName}\n`);
        }
        if (pathname === `/releases/download/v0.1.0/${assetName}`) {
          return new Response(Buffer.from(archiveBytes));
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    port = server.port ?? 0;

    try {
      const proc = Bun.spawn(["sh", INSTALL_SH_PATH], {
        env: {
          HOME: homeDir,
          SHELL: "/bin/bash",
          PATH: "/usr/local/bin:/usr/bin:/bin",
          DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [exitCode, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stderr).text(),
      ]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      expect(existsSync(join(installDir, "devtools"))).toBe(true);
      expect(readFileSync(join(installDir, "devtools"), "utf8")).toBe(
        binScript,
      );

      const rcPath =
        process.platform === "darwin"
          ? join(homeDir, ".bash_profile")
          : join(homeDir, ".bashrc");
      const rcFirst = readFileSync(rcPath, "utf8");
      expect(rcFirst).toContain(installDir);

      // Re-run without --no-modify-path to verify idempotent PATH modification
      const proc2 = Bun.spawn(["sh", INSTALL_SH_PATH], {
        env: {
          HOME: homeDir,
          SHELL: "/bin/bash",
          PATH: "/usr/local/bin:/usr/bin:/bin",
          DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(await proc2.exited).toBe(0);
      expect(readFileSync(rcPath, "utf8")).toBe(rcFirst);
    } finally {
      void server.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("aborts without installing when SHA256SUMS.txt checksum mismatches", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-install-badsha-"));
    const buildDir = join(tmpDir, "pkg");
    const homeDir = join(tmpDir, "home");
    Bun.spawnSync(["mkdir", "-p", buildDir, homeDir]);

    writeFileSync(join(buildDir, "devtools"), "#!/bin/sh\necho 0.1.0\n");
    chmodSync(join(buildDir, "devtools"), 0o755);
    const assetName = resolveTargetAssetName();
    const tarPath = join(tmpDir, assetName);
    Bun.spawnSync(["tar", "-czf", tarPath, "-C", buildDir, "devtools"]);
    const archiveBytes = new Uint8Array(readFileSync(tarPath));

    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        if (pathname === "/releases/tag/v0.1.0") {
          return new Response("ok", { status: 200 });
        }
        if (pathname === "/releases/download/v0.1.0/SHA256SUMS.txt") {
          return new Response(`${"0".repeat(64)}  ${assetName}\n`);
        }
        if (pathname === `/releases/download/v0.1.0/${assetName}`) {
          return new Response(Buffer.from(archiveBytes));
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    try {
      const proc = Bun.spawn(
        ["sh", INSTALL_SH_PATH, "--version", "0.1.0", "--no-modify-path"],
        {
          env: {
            HOME: homeDir,
            PATH: "/usr/local/bin:/usr/bin:/bin",
            DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const [exitCode, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stderr).text(),
      ]);
      expect(exitCode).toBe(1);
      expect(stderr).toContain("SHA-256 mismatch");
      expect(existsSync(join(homeDir, ".local/bin/devtools"))).toBe(false);
    } finally {
      void server.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("falls back to ~/.profile when SHELL is unset", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-install-noshell-"));
    const buildDir = join(tmpDir, "pkg");
    const homeDir = join(tmpDir, "home");
    Bun.spawnSync(["mkdir", "-p", buildDir, homeDir]);

    writeFileSync(join(buildDir, "devtools"), "#!/bin/sh\necho 0.1.0\n");
    chmodSync(join(buildDir, "devtools"), 0o755);
    const assetName = resolveTargetAssetName();
    const tarPath = join(tmpDir, assetName);
    Bun.spawnSync(["tar", "-czf", tarPath, "-C", buildDir, "devtools"]);
    const archiveBytes = new Uint8Array(readFileSync(tarPath));
    const sha256 = createHash("sha256").update(archiveBytes).digest("hex");

    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        if (pathname === "/releases/download/v0.1.0/SHA256SUMS.txt") {
          return new Response(`${sha256}  ${assetName}\n`);
        }
        if (pathname === `/releases/download/v0.1.0/${assetName}`) {
          return new Response(Buffer.from(archiveBytes));
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    try {
      const proc = Bun.spawn(["sh", INSTALL_SH_PATH, "--version", "0.1.0"], {
        env: {
          HOME: homeDir,
          PATH: "/usr/local/bin:/usr/bin:/bin",
          DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [exitCode, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stderr).text(),
      ]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      expect(readFileSync(join(homeDir, ".profile"), "utf8")).toContain(
        join(homeDir, ".local/bin"),
      );
    } finally {
      void server.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("resolves relative --install-dir to an absolute path before installing and updating shell profile", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-install-rel-"));
    const buildDir = join(tmpDir, "pkg");
    const homeDir = join(tmpDir, "home");
    const workDir = join(tmpDir, "work");
    Bun.spawnSync(["mkdir", "-p", buildDir, homeDir, workDir]);

    writeFileSync(join(buildDir, "devtools"), "#!/bin/sh\necho 0.1.0\n");
    chmodSync(join(buildDir, "devtools"), 0o755);
    const assetName = resolveTargetAssetName();
    const tarPath = join(tmpDir, assetName);
    Bun.spawnSync(["tar", "-czf", tarPath, "-C", buildDir, "devtools"]);
    const archiveBytes = new Uint8Array(readFileSync(tarPath));
    const sha256 = createHash("sha256").update(archiveBytes).digest("hex");

    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        if (pathname === "/releases/download/v0.1.0/SHA256SUMS.txt") {
          return new Response(`${sha256}  ${assetName}\n`);
        }
        if (pathname === `/releases/download/v0.1.0/${assetName}`) {
          return new Response(Buffer.from(archiveBytes));
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    try {
      const proc = Bun.spawn(
        [
          "sh",
          INSTALL_SH_PATH,
          "--version",
          "0.1.0",
          "--install-dir",
          "./rel-bin",
        ],
        {
          cwd: workDir,
          env: {
            HOME: homeDir,
            SHELL: "/bin/bash",
            PATH: "/usr/local/bin:/usr/bin:/bin",
            DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const [exitCode, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stderr).text(),
      ]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);

      const expectedAbsDir = realpathSync(join(workDir, "rel-bin"));
      expect(existsSync(join(expectedAbsDir, "devtools"))).toBe(true);

      const rcPath =
        process.platform === "darwin"
          ? join(homeDir, ".bash_profile")
          : join(homeDir, ".bashrc");
      const rcContent = readFileSync(rcPath, "utf8");
      expect(rcContent).toContain(`export PATH="${expectedAbsDir}:$PATH"`);
      expect(rcContent).not.toContain("./rel-bin");
    } finally {
      void server.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("escapes special shell characters in PATH entries for POSIX and fish profiles idempotently", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-install-escape-"));
    const buildDir = join(tmpDir, "pkg");
    const homeDir = join(tmpDir, "home");
    const specialInstallDir = join(tmpDir, 'dir "q" $HOME `id`');
    Bun.spawnSync(["mkdir", "-p", buildDir, homeDir, specialInstallDir]);

    writeFileSync(join(buildDir, "devtools"), "#!/bin/sh\necho 0.1.0\n");
    chmodSync(join(buildDir, "devtools"), 0o755);
    const assetName = resolveTargetAssetName();
    const tarPath = join(tmpDir, assetName);
    Bun.spawnSync(["tar", "-czf", tarPath, "-C", buildDir, "devtools"]);
    const archiveBytes = new Uint8Array(readFileSync(tarPath));
    const sha256 = createHash("sha256").update(archiveBytes).digest("hex");

    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        if (pathname === "/releases/download/v0.1.0/SHA256SUMS.txt") {
          return new Response(`${sha256}  ${assetName}\n`);
        }
        if (pathname === `/releases/download/v0.1.0/${assetName}`) {
          return new Response(Buffer.from(archiveBytes));
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    try {
      const canonicalInstallDir = realpathSync(specialInstallDir);

      // 1. POSIX shell (bash)
      const bashProc1 = Bun.spawn(
        [
          "sh",
          INSTALL_SH_PATH,
          "--version",
          "0.1.0",
          "--install-dir",
          specialInstallDir,
        ],
        {
          env: {
            HOME: homeDir,
            SHELL: "/bin/bash",
            PATH: "/usr/local/bin:/usr/bin:/bin",
            DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      expect(await bashProc1.exited).toBe(0);

      const rcPath =
        process.platform === "darwin"
          ? join(homeDir, ".bash_profile")
          : join(homeDir, ".bashrc");
      const rcFirst = readFileSync(rcPath, "utf8");

      const bashProc2 = Bun.spawn(
        [
          "sh",
          INSTALL_SH_PATH,
          "--version",
          "0.1.0",
          "--install-dir",
          specialInstallDir,
        ],
        {
          env: {
            HOME: homeDir,
            SHELL: "/bin/bash",
            PATH: "/usr/local/bin:/usr/bin:/bin",
            DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      expect(await bashProc2.exited).toBe(0);
      expect(readFileSync(rcPath, "utf8")).toBe(rcFirst);

      // Source the generated profile in POSIX sh and verify $PATH starts with canonicalInstallDir
      const evalProc = Bun.spawn(
        ["sh", "-c", '. "$1"; printf "%s" "$PATH"', "_", rcPath],
        {
          env: {
            HOME: homeDir,
            PATH: "/usr/local/bin:/usr/bin:/bin",
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const [evalExit, evalStdout, evalStderr] = await Promise.all([
        evalProc.exited,
        new Response(evalProc.stdout).text(),
        new Response(evalProc.stderr).text(),
      ]);
      expect(evalStderr).toBe("");
      expect(evalExit).toBe(0);
      expect(evalStdout.startsWith(`${canonicalInstallDir}:`)).toBe(true);

      // 2. Fish shell
      const fishProc1 = Bun.spawn(
        [
          "sh",
          INSTALL_SH_PATH,
          "--version",
          "0.1.0",
          "--install-dir",
          specialInstallDir,
        ],
        {
          env: {
            HOME: homeDir,
            SHELL: "/usr/bin/fish",
            PATH: "/usr/local/bin:/usr/bin:/bin",
            DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      expect(await fishProc1.exited).toBe(0);

      const fishRcPath = join(homeDir, ".config/fish/conf.d/devtools.fish");
      const fishRcFirst = readFileSync(fishRcPath, "utf8");
      const expectedFishEscaped = canonicalInstallDir
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\$/g, "\\$");
      expect(fishRcFirst).toContain(`fish_add_path "${expectedFishEscaped}"`);

      const fishProc2 = Bun.spawn(
        [
          "sh",
          INSTALL_SH_PATH,
          "--version",
          "0.1.0",
          "--install-dir",
          specialInstallDir,
        ],
        {
          env: {
            HOME: homeDir,
            SHELL: "/usr/bin/fish",
            PATH: "/usr/local/bin:/usr/bin:/bin",
            DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      expect(await fishProc2.exited).toBe(0);
      expect(readFileSync(fishRcPath, "utf8")).toBe(fishRcFirst);

      // 3. Fish shell with custom XDG_CONFIG_HOME
      const customXdgConfig = join(tmpDir, "xdg-config");
      const fishXdgProc = Bun.spawn(
        [
          "sh",
          INSTALL_SH_PATH,
          "--version",
          "0.1.0",
          "--install-dir",
          specialInstallDir,
        ],
        {
          env: {
            HOME: homeDir,
            SHELL: "/usr/bin/fish",
            XDG_CONFIG_HOME: customXdgConfig,
            PATH: "/usr/local/bin:/usr/bin:/bin",
            DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases`,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      expect(await fishXdgProc.exited).toBe(0);
      const customFishRcPath = join(
        customXdgConfig,
        "fish/conf.d/devtools.fish",
      );
      expect(existsSync(customFishRcPath)).toBe(true);
      expect(readFileSync(customFishRcPath, "utf8")).toContain(
        `fish_add_path "${expectedFishEscaped}"`,
      );
    } finally {
      void server.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
