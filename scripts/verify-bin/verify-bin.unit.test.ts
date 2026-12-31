import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertLoopbackUrl,
  parseVerifyBinArgs,
  verifyStandaloneBinary,
} from "./verify-bin";

describe("verify-bin script (Unit)", () => {
  it("parses --bin, --archive, --with-lighthouse, and --chrome-path flags", () => {
    expect(parseVerifyBinArgs([])).toEqual({
      withLighthouse: false,
    });
    expect(
      parseVerifyBinArgs([
        "positional-ignored",
        "--bin",
        "dist/devtools",
        "--with-lighthouse",
        "--chrome-path",
        "/usr/bin/chromium",
      ]),
    ).toEqual({
      binPath: "dist/devtools",
      withLighthouse: true,
      chromePath: "/usr/bin/chromium",
    });
    expect(
      parseVerifyBinArgs([
        "--archive=dist/devtools-linux-x64.tar.gz",
        "--chrome-path=/bin/chrome",
      ]),
    ).toEqual({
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

  it("enforces loopback URLs in assertLoopbackUrl", () => {
    expect(() =>
      assertLoopbackUrl("http://127.0.0.1:4000/api/health"),
    ).not.toThrow();
    expect(() => assertLoopbackUrl("https://example.com/")).toThrow(
      "Refusing to fetch non-loopback URL",
    );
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
});
