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
    it("matches JS/TS source files under apps/, packages/, site/, and scripts/", () => {
      expect(isSecurityScannedSourceFile("apps/cli/src/index.ts")).toBe(true);
      expect(isSecurityScannedSourceFile("packages/core/src/config.tsx")).toBe(
        true,
      );
      expect(isSecurityScannedSourceFile("site/next.config.mjs")).toBe(true);
      expect(
        isSecurityScannedSourceFile(
          "scripts/verify-security-diff/verify-security-diff.ts",
        ),
      ).toBe(true);
      expect(isSecurityScannedSourceFile("apps\\api\\src\\app.js")).toBe(true);
      expect(isSecurityScannedSourceFile("apps/api/src/new.mts")).toBe(true);
      expect(isSecurityScannedSourceFile("packages/core/src/new.cts")).toBe(
        true,
      );
      expect(isSecurityScannedSourceFile("apps/api/src/line\nbreak.ts")).toBe(
        true,
      );
    });

    it("ignores docs, agent skills, and root config files", () => {
      expect(isSecurityScannedSourceFile("docs/architecture/releases.md")).toBe(
        false,
      );
      expect(
        isSecurityScannedSourceFile(".agents/skills/implement/SKILL.md"),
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

    it("passes newly-reachable gate and optional --sarif-file to fallow", () => {
      let capturedArgs: readonly string[] = [];
      const mockSpawn: SpawnSyncFn = (_command, args) => {
        capturedArgs = args;
        return { status: 0 };
      };

      expect(
        defaultRunFallow("origin/main", mockSpawn, "coverage/fallow.sarif"),
      ).toBe(0);
      expect(capturedArgs).toEqual([
        "security",
        "--gate",
        "newly-reachable",
        "--changed-since",
        "origin/main",
        "--sarif-file",
        "coverage/fallow.sarif",
      ]);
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
              stdout: "docs/architecture/releases.md\0turbo.json\0",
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
            expect(args).toEqual(["diff", "--name-only", "-z", "origin/main"]);
            return {
              status: 0,
              stdout: "apps/api/src/index.ts\0",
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

    it("runs fallow when a tracked JS/TS path contains non-ASCII or quote characters", () => {
      let fallowCalled = false;
      const code = verifySecurityDiff({
        baseRef: "origin/main",
        gitCommand: (args): GitCommandResult => {
          if (args[0] === "merge-base") {
            return { status: 0, stdout: "abc123\n", stderr: "" };
          }
          if (args[0] === "diff") {
            expect(args).toContain("-z");
            return {
              status: 0,
              stdout: 'packages/core/src/café "quoted".ts\0',
              stderr: "",
            };
          }
          return { status: 0, stdout: "", stderr: "" };
        },
        runFallow: () => {
          fallowCalled = true;
          return 0;
        },
      });

      expect(code).toBe(0);
      expect(fallowCalled).toBe(true);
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
            return { status: 0, stdout: "README.md\0" };
          }
          if (command === "git" && args[0] === "status") {
            expect(args).toEqual([
              "status",
              "--porcelain",
              "-z",
              "--untracked-files=all",
            ]);
            return {
              status: 0,
              stdout: " M README.md\0?? packages/core/src/café file.ts\0",
            };
          }
          return { status: 2, stdout: "" };
        },
      });

      expect(code).toBe(2);
      expect(spawnCalls.length).toBe(4);
    });

    it("forwards --sarif-file flag to runFallow in runCli", () => {
      let receivedSarif: string | undefined;
      const code = runCli(
        {
          gitCommand: (args): GitCommandResult => {
            if (args[0] === "merge-base") {
              return { status: 0, stdout: "abc123\n", stderr: "" };
            }
            if (args[0] === "diff") {
              return {
                status: 0,
                stdout:
                  "scripts/verify-security-diff/verify-security-diff.ts\0",
                stderr: "",
              };
            }
            return { status: 0, stdout: "", stderr: "" };
          },
          runFallow: (_base, sarifFile) => {
            receivedSarif = sarifFile;
            return 0;
          },
        },
        ["--sarif-file", "coverage/fallow.sarif"],
      );

      expect(code).toBe(0);
      expect(receivedSarif).toBe("coverage/fallow.sarif");

      // Default baseRef fallback and env BASE_REF/SARIF_FILE parsing
      const prevBase = process.env.BASE_REF;
      const prevSarif = process.env.SARIF_FILE;
      process.env.BASE_REF = "origin/env-base";
      process.env.SARIF_FILE = "env.sarif";
      let seenBase = "";
      let seenSarif: string | undefined;
      try {
        expect(
          runCli({
            gitCommand: (args) => {
              if (args[0] === "merge-base") {
                seenBase = args[1] ?? "";
                return { status: 0, stdout: "abc\n", stderr: "" };
              }
              if (args[0] === "diff") {
                return {
                  status: 0,
                  stdout: "packages/core/src/index.ts\0",
                  stderr: "",
                };
              }
              return { status: 0, stdout: "", stderr: "" };
            },
            runFallow: (base, sarif) => {
              seenBase = base;
              seenSarif = sarif;
              return 0;
            },
          }),
        ).toBe(0);
        expect(seenBase).toBe("origin/env-base");
        expect(seenSarif).toBe("env.sarif");
      } finally {
        if (prevBase === undefined) delete process.env.BASE_REF;
        else process.env.BASE_REF = prevBase;
        if (prevSarif === undefined) delete process.env.SARIF_FILE;
        else process.env.SARIF_FILE = prevSarif;
      }

      expect(
        verifySecurityDiff({
          gitCommand: () => ({ status: 0, stdout: "", stderr: "" }),
          log: () => {},
        }),
      ).toBe(0);
    });

    it("trims BASE_REF and falls back to origin/main when BASE_REF is whitespace-only", () => {
      const prevBase = process.env.BASE_REF;
      const seenBases: string[] = [];
      const gitCommand = (args: string[]): GitCommandResult => {
        if (args[0] === "merge-base") {
          seenBases.push(args[1] ?? "");
          return { status: 0, stdout: "abc123\n", stderr: "" };
        }
        if (args[0] === "diff") {
          return {
            status: 0,
            stdout: "packages/core/src/index.ts\0",
            stderr: "",
          };
        }
        return { status: 0, stdout: "", stderr: "" };
      };
      const runFallow = (base: string) => {
        seenBases.push(`fallow:${base}`);
        return 0;
      };
      try {
        process.env.BASE_REF = "   \t  ";
        expect(runCli({ gitCommand, runFallow })).toBe(0);
        process.env.BASE_REF = "  origin/trimmed  ";
        expect(runCli({ gitCommand, runFallow })).toBe(0);
        expect(
          verifySecurityDiff({ baseRef: "   ", gitCommand, runFallow }),
        ).toBe(0);
        expect(seenBases).toEqual([
          "origin/main",
          "fallow:origin/main",
          "origin/trimmed",
          "fallow:origin/trimmed",
          "origin/main",
          "fallow:origin/main",
        ]);
      } finally {
        if (prevBase === undefined) delete process.env.BASE_REF;
        else process.env.BASE_REF = prevBase;
      }
    });

    it("prints usage and exits 0 on --help or -h in runCli", () => {
      const logs: string[] = [];
      expect(runCli({ log: (msg) => logs.push(msg) }, ["--help"])).toBe(0);
      expect(runCli({ log: (msg) => logs.push(msg) }, ["-h"])).toBe(0);
      expect(logs).toHaveLength(2);
      expect(logs[0]).toContain("Usage: verify-security-diff.ts");
    });

    it("rejects missing --sarif-file values and unknown flags with exit code 2", () => {
      const errors: string[] = [];
      const error = (msg: string) => {
        errors.push(msg);
      };

      expect(runCli({ error }, ["--sarif-file"])).toBe(2);
      expect(runCli({ error }, ["--sarif-file", ""])).toBe(2);
      expect(runCli({ error }, ["--sarif-file", "--bogus"])).toBe(2);
      expect(runCli({ error }, ["--bogus"])).toBe(2);
      expect(runCli({ error }, ["--sarif=out.sarif"])).toBe(2);

      expect(errors[0]).toContain("Missing value for --sarif-file");
      expect(errors[1]).toContain("Missing value for --sarif-file");
      expect(errors[2]).toContain("Missing value for --sarif-file");
      expect(errors[3]).toContain("Unknown argument: --bogus");
      expect(errors[4]).toContain("Unknown argument: --sarif=out.sarif");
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

    it("fails closed when git status returns a non-zero exit code", () => {
      const errors: string[] = [];
      let fallowCalled = false;
      const code = verifySecurityDiff({
        baseRef: "origin/main",
        gitCommand: (args): GitCommandResult => {
          if (args[0] === "merge-base") {
            return { status: 0, stdout: "abc123\n", stderr: "" };
          }
          if (args[0] === "diff") {
            return { status: 0, stdout: "README.md\0", stderr: "" };
          }
          return { status: 128, stdout: "", stderr: "fatal: status failed" };
        },
        runFallow: () => {
          fallowCalled = true;
          return 0;
        },
        error: (msg) => errors.push(msg),
      });

      expect(code).toBe(1);
      expect(fallowCalled).toBe(false);
      expect(errors[0]).toContain("fatal: status failed");
    });
  });
});
