import { describe, expect, it } from "bun:test";
import {
  defaultGitCommand,
  defaultRunFallow,
  type GitCommandResult,
  isSecurityScannedSourceFile,
  runCli,
  type SpawnSyncFn,
  verifySecurityDiff,
} from "./verify-security-diff";

describe("verify-security-diff", () => {
  describe("isSecurityScannedSourceFile", () => {
    it("matches JS/TS source files under apps/, packages/, and site/", () => {
      expect(isSecurityScannedSourceFile("apps/cli/src/index.ts")).toBe(true);
      expect(isSecurityScannedSourceFile("packages/core/src/config.tsx")).toBe(
        true,
      );
      expect(isSecurityScannedSourceFile("site/next.config.mjs")).toBe(true);
      expect(isSecurityScannedSourceFile("apps\\api\\src\\app.js")).toBe(true);
    });

    it("ignores docs, scripts, agent skills, and root config files", () => {
      expect(isSecurityScannedSourceFile("docs/contributing/branches.md")).toBe(
        false,
      );
      expect(
        isSecurityScannedSourceFile(".agents/skills/implement/SKILL.md"),
      ).toBe(false);
      expect(
        isSecurityScannedSourceFile(
          "scripts/verify-security-diff/verify-security-diff.ts",
        ),
      ).toBe(false);
      expect(isSecurityScannedSourceFile("package.json")).toBe(false);
    });
  });

  describe("defaultGitCommand and defaultRunFallow", () => {
    it("normalizes git stdout/stderr and fallow exit status via injected spawn", () => {
      const mockSpawn: SpawnSyncFn = (command, args, opts) => {
        if (command === "git") {
          expect(args).toEqual(["status", "--short"]);
          return { status: 0, stdout: "ok\n", stderr: "" };
        }
        expect(command).toContain("fallow");
        expect(args).toContain("--changed-since");
        expect(opts.env?.FALLOW_UPDATE_CHECK).toBe("off");
        return { status: null };
      };

      expect(defaultGitCommand(["status", "--short"], mockSpawn)).toEqual({
        status: 0,
        stdout: "ok\n",
        stderr: "",
      });
      expect(defaultRunFallow("origin/main", mockSpawn)).toBe(1);
    });
  });

  describe("verifySecurityDiff", () => {
    it("skips fallow when only docs or config files changed", () => {
      let fallowCalled = false;
      const logs: string[] = [];
      const code = verifySecurityDiff({
        baseRef: "origin/main",
        gitCommand: (args): GitCommandResult => {
          if (args[0] === "merge-base") {
            return { status: 0, stdout: "abc123\n", stderr: "" };
          }
          if (args[0] === "diff") {
            return {
              status: 0,
              stdout: "docs/contributing/branches.md\nturbo.json\n",
              stderr: "",
            };
          }
          return { status: 0, stdout: "", stderr: "" };
        },
        runFallow: () => {
          fallowCalled = true;
          return 0;
        },
        log: (msg) => logs.push(msg),
      });

      expect(code).toBe(0);
      expect(fallowCalled).toBe(false);
      expect(logs[0]).toContain("SKIPPED");
    });

    it("runs fallow when a tracked JS/TS file under apps/ changed", () => {
      let receivedBase = "";
      const code = verifySecurityDiff({
        baseRef: "origin/main",
        gitCommand: (args): GitCommandResult => {
          if (args[0] === "merge-base") {
            return { status: 1, stdout: "", stderr: "" };
          }
          if (args[0] === "diff") {
            expect(args[2]).toBe("origin/main");
            return {
              status: 0,
              stdout: "apps/api/src/index.ts\n",
              stderr: "",
            };
          }
          return { status: 0, stdout: "", stderr: "" };
        },
        runFallow: (base) => {
          receivedBase = base;
          return 0;
        },
      });

      expect(code).toBe(0);
      expect(receivedBase).toBe("origin/main");
    });

    it("runs fallow via defaultGitCommand/defaultRunFallow when an untracked JS/TS file exists", () => {
      const spawnCalls: string[] = [];
      const code = runCli({
        spawn: (command, args): { status: number; stdout: string } => {
          spawnCalls.push(`${command}:${args[0]}`);
          if (command === "git" && args[0] === "merge-base") {
            return { status: 0, stdout: "def456\n" };
          }
          if (command === "git" && args[0] === "diff") {
            return { status: 0, stdout: "README.md\n" };
          }
          if (command === "git" && args[0] === "status") {
            return {
              status: 0,
              stdout: ' M README.md\n?? "packages/core/src/new file.ts"\n',
            };
          }
          return { status: 2, stdout: "" };
        },
      });

      expect(code).toBe(2);
      expect(spawnCalls.length).toBe(4);
    });

    it("fails closed when git diff returns a non-zero exit code", () => {
      const errors: string[] = [];
      const code = verifySecurityDiff({
        baseRef: "origin/missing",
        gitCommand: (args): GitCommandResult => {
          if (args[0] === "merge-base") {
            return { status: 1, stdout: "", stderr: "" };
          }
          return { status: 128, stdout: "", stderr: "bad revision" };
        },
        error: (msg) => errors.push(msg),
      });

      expect(code).toBe(1);
      expect(errors[0]).toContain("bad revision");
    });
  });
});
