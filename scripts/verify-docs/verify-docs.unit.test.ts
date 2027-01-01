import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  checkAgentHarnessLeakage,
  checkCodeFences,
  checkDocumentedTsSignatures,
  checkMachinePaths,
  checkMarkdownLinks,
  checkOrphanEngineeringDocs,
  checkProductDocLinks,
  checkSkillPortability,
  checkSkillRepoPathLeakage,
  checkUnslop,
  discoverDocsFiles,
  extractHeadingSlugs,
  loadVendorSkillNames,
  parseFrontmatter,
  runDocsCli,
  slugifyHeading,
  toRepoRelative,
  validateDocFile,
  validateProductDocFile,
  validateProductDocsMetaFile,
  validateRuleFile,
  validateSkillFile,
  validateSkillOpenAiManifest,
  verifyDocs,
} from "./verify-docs";

describe("verify-docs", () => {
  describe("toRepoRelative", () => {
    it("converts absolute and relative paths to repository-relative with forward slashes", () => {
      const repoRoot = "/workspace/repo";
      expect(
        toRepoRelative(
          "/workspace/repo/.agents/skills/test/SKILL.md",
          repoRoot,
        ),
      ).toBe(".agents/skills/test/SKILL.md");
      expect(toRepoRelative(".agents/rules/frontend.md", repoRoot)).toBe(
        ".agents/rules/frontend.md",
      );
      expect(toRepoRelative("package.json")).toBe("package.json");
    });
  });

  describe("parseFrontmatter", () => {
    it("parses valid frontmatter, missing frontmatter, unclosed blocks, and YAML errors", () => {
      const valid = parseFrontmatter(
        '---\nname: my-skill\ndescription: "A valid skill description."\n---\n# Body',
      );
      expect(valid.exists).toBe(true);
      expect(valid.data).toEqual({
        name: "my-skill",
        description: "A valid skill description.",
      });
      expect(valid.body.trim()).toBe("# Body");

      const missing = parseFrontmatter("# Just a markdown document");
      expect(missing.exists).toBe(false);

      const unclosed = parseFrontmatter("---\nname: unclosed\n");
      expect(unclosed.error).toContain("missing closing '---'");

      const invalidYaml = parseFrontmatter(
        "---\nname: broken\ndescription: Run tests: generate output\n---\n",
      );
      expect(invalidYaml.error).toContain("YAML syntax error");
    });
  });

  describe("markdown body checks", () => {
    it("checks balanced, unclosed, and nested quadruple code fences", () => {
      expect(
        checkCodeFences("```ts\nconst x = 1;\n```\n", "test.md"),
      ).toHaveLength(0);

      const unclosed = checkCodeFences("```ts\nconst x = 1;\n", "test.md");
      expect(unclosed).toHaveLength(1);
      expect(unclosed[0]?.rule).toBe("code-fence/unclosed");

      expect(
        checkCodeFences(
          "````markdown\n```ts\nconst nested = true;\n```\n````",
          "test.md",
        ),
      ).toHaveLength(0);

      expect(
        checkCodeFences("~~~md\n```\nunclosed backtick\n~~~\n", "test.md"),
      ).toHaveLength(0);
      expect(checkCodeFences("~~~md\n```\n", "test.md")[0]?.rule).toBe(
        "code-fence/unclosed",
      );
    });

    it("flags leaked machine paths while allowing .scratch path segments and /path/to/", () => {
      expect(
        checkMachinePaths(
          "Output path is /home/agent/workspace/file.txt",
          "test.md",
        )[0]?.rule,
      ).toBe("path-portability/no-absolute-machine-path");
      expect(
        checkMachinePaths(
          "Saved to /home/agent/.scratch/file.md, /home/agent/.scratch, and `file:///path/to/file.md`",
          "test.md",
        ),
      ).toHaveLength(0);
      expect(
        checkMachinePaths(
          "Leaked /home/alice/my.scratch-repo/secret.ts and /home/alice/.scratch-notes/secret.ts",
          "test.md",
        ).map((f) => f.rule),
      ).toEqual([
        "path-portability/no-absolute-machine-path",
        "path-portability/no-absolute-machine-path",
      ]);
      expect(
        checkMachinePaths("apps/frontend/src/pages/home/index.ts", "test.md"),
      ).toHaveLength(0);
    });

    it("validates relative markdown links and ignores inline code, examples, and fences", () => {
      expect(
        checkMarkdownLinks(
          "See `[file](nonexistent.md)` and for example, [doc](/docs/sample)",
          ".agents/rules/test.md",
        ),
      ).toHaveLength(0);
      expect(
        checkMarkdownLinks(
          "```ts\nconst res = handlers[type](payload);\n```",
          ".agents/rules/test.md",
        ),
      ).toHaveLength(0);
      expect(
        checkMarkdownLinks(
          'See [package](../../../package.json "Package Root")',
          ".agents/skills/code-review/SKILL.md",
        ),
      ).toHaveLength(0);

      expect(
        checkMarkdownLinks(
          "See [missing](does-not-exist-12345.md)",
          "README.md",
        )[0]?.rule,
      ).toBe("markdown/broken-link");
    });

    it("extracts heading slugs and validates same-file and cross-file #heading anchors", () => {
      expect(slugifyHeading("Custom Title [#my-custom-id]")).toBe(
        "my-custom-id",
      );
      expect(
        slugifyHeading("Use `fallow:check` with **Bold** & <span>Tag</span>"),
      ).toBe("use-fallowcheck-with-bold--tag");
      expect(slugifyHeading("<scr<script>ipt>")).toBe("");
      expect(slugifyHeading("<<script>script>")).toBe("");
      expect(slugifyHeading("Title <scr<script>ipt> End")).toBe("title--end");
      expect(slugifyHeading("a <script b")).toBe("a");
      expect(slugifyHeading("a > b")).toBe("a--b");

      const slugs = extractHeadingSlugs(
        [
          "---",
          "# frontmatter comment",
          "title: Demo",
          "---",
          "# Overview",
          "## Overview",
          "### Overview",
          "## ???",
          "```bash",
          "# Ignored fenced heading",
          "```",
        ].join("\n"),
      );
      expect([...slugs]).toEqual(["overview", "overview-1", "overview-2"]);

      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-anchors-"));
      try {
        writeFileSync(
          join(tempDir, "target.md"),
          "# Target Heading\n\n## Second Section\n",
        );
        writeFileSync(join(tempDir, "data.json"), "{}\n");
        const source = [
          "# Local Intro",
          "",
          "See [self](#local-intro) and [range](target.md#L1-L2).",
          "See [wrapped\n  link](target.md#target-heading) and [second](target.md#second-section).",
          "See [json](data.json#ignored) and [missing self](#nope).",
          "See [missing target](target.md#missing%20heading) and [bad encode](target.md#%ZZ).",
        ].join("\n");

        const findings = checkMarkdownLinks(source, "source.md", tempDir);
        expect(findings.map((f) => f.rule)).toEqual([
          "markdown/broken-anchor",
          "markdown/broken-anchor",
          "markdown/broken-anchor",
        ]);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("flags em dashes and en dashes outside fences while passing spaced hyphens", () => {
      expect(checkUnslop("A—B", "test.md")[0]?.rule).toBe("unslop/no-em-dash");
      expect(checkUnslop("Write 1–3.", "test.md")[0]?.rule).toBe(
        "unslop/no-en-dash",
      );
      expect(
        checkUnslop("A - B\n```md\nA—B 1–3\n```\n", "test.md"),
      ).toHaveLength(0);
    });

    it("flags .scratch/ paths and agent-harness terms in Engineering Docs", () => {
      const findings = checkAgentHarnessLeakage(
        "Save to .scratch/out.json and dispatch a subagent with invoke_subagent.",
        "docs/testing/test-quality.md",
      );
      expect(findings.some((f) => f.rule === "docs/no-scratch-path")).toBe(
        true,
      );
      expect(
        findings.filter((f) => f.rule === "docs/no-agent-harness-leakage"),
      ).toHaveLength(2);
      expect(
        checkAgentHarnessLeakage("Run `bun run check`.", "REVIEW.md"),
      ).toHaveLength(0);
      expect(
        checkAgentHarnessLeakage(
          "```md\n.scratch/out.json subagent invoke_subagent\n```\n",
          "REVIEW.md",
        ),
      ).toHaveLength(0);
    });
  });

  describe("validateRuleFile and validateSkillFile", () => {
    it("validates rule frontmatter, triggers, globs, unknown keys, and descriptions", () => {
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          "---\ntrigger: always_on\n---\n# Rules",
        ),
      ).toHaveLength(0);
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          "---\ntrigger: manual\n---\n# Rules",
        ),
      ).toHaveLength(0);
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: model_decision\ndescription: "A valid rule description."\n---\n# Rules',
        ),
      ).toHaveLength(0);
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: glob\nglobs: "apps/**, site/content/docs/**"\ndescription: "A valid rule description."\n---\n# Rules',
        ),
      ).toHaveLength(0);
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: glob\nglob: "apps/**"\n---\n# Rules',
        ),
      ).toHaveLength(0);
      expect(
        validateRuleFile(".agents/rules/test.md", "# No frontmatter")[0]?.rule,
      ).toBe("rule/frontmatter-missing");
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          "---\ntrigger: a: b\n---\n",
        )[0]?.rule,
      ).toBe("rule/frontmatter-syntax");
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ndescription: "Valid description."\n---\n',
        )[0]?.rule,
      ).toBe("rule/trigger-required");
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: "apps/**"\n---\n',
        )[0]?.rule,
      ).toBe("rule/trigger-invalid");
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: glob\npaths:\n  - "apps/**"\n---\n',
        ).map((f) => f.rule),
      ).toEqual(["rule/unknown-frontmatter-key", "rule/globs-required"]);
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: glob\nglobs:\n  - "apps/**"\n---\n',
        )[0]?.rule,
      ).toBe("rule/globs-must-be-string");
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: glob\nglobs: " "\n---\n',
        )[0]?.rule,
      ).toBe("rule/globs-invalid");
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: model_decision\ndescription: "short"\n---\n',
        )[0]?.rule,
      ).toBe("rule/description-required");
      expect(
        validateRuleFile(
          ".agents/rules/test.md",
          '---\ntrigger: always_on\ndescription: "short"\n---\n',
        )[0]?.rule,
      ).toBe("rule/description-required");
    });

    it("validates local skills, vendor exemptions, harness tools, and repo-path leakage", () => {
      expect(
        validateSkillFile(
          ".agents/skills/my-skill/SKILL.md",
          '---\nname: my-skill\ndescription: "A valid local skill description."\n---\n# Skill',
          { isVendor: false, skillDirName: "my-skill", isMainSkillFile: true },
        ),
      ).toHaveLength(0);

      expect(
        validateSkillFile(
          ".agents/skills/my-skill/SKILL.md",
          '---\nname: other\ndescription: "A valid local skill description."\n---\n',
          { isVendor: false, skillDirName: "my-skill", isMainSkillFile: true },
        ).some((f) => f.rule === "skill/name-directory-mismatch"),
      ).toBe(true);
      expect(
        validateSkillFile(
          ".agents/skills/my-skill/SKILL.md",
          '---\ndescription: "Missing name field."\n---\n',
          { isVendor: false, skillDirName: "my-skill", isMainSkillFile: true },
        ).some((f) => f.rule === "skill/name-required"),
      ).toBe(true);

      const badSkill = validateSkillFile(
        ".agents/skills/my-skill/SKILL.md",
        [
          "---",
          "name: my-skill",
          "description: Valid skill description.",
          "---",
          "Read docs/testing/unit-tests.md and apps/cli/src/index.ts.",
          "Follow [.agents/skills/tdd/SKILL.md](../tdd/SKILL.md).",
          "Call invoke_subagent.",
          "```bash\ncat docs/ignored.md\n```",
          "For example, apps/web/index.ts is skipped.",
        ].join("\n"),
        { isVendor: false, skillDirName: "my-skill", isMainSkillFile: true },
      );
      expect(
        badSkill.filter((f) => f.rule === "skill/no-repo-path-leakage"),
      ).toHaveLength(2);
      expect(
        badSkill.some((f) => f.rule === "skill/no-hardcoded-agents-dir-link"),
      ).toBe(true);
      expect(
        badSkill.some((f) => f.rule === "skill/no-harness-tool-name"),
      ).toBe(true);

      expect(
        checkSkillPortability(
          "Never use invoke_subagent.",
          ".agents/skills/writing-for-agents/SKILL.md",
          "writing-for-agents",
        ),
      ).toHaveLength(0);
      expect(
        checkSkillRepoPathLeakage(
          "Organize docs/architecture/monorepo.md.",
          ".agents/skills/writing-docs/SKILL.md",
          "writing-docs",
        ),
      ).toHaveLength(0);
      expect(
        checkSkillRepoPathLeakage(
          "See docs/architecture/releases.md.",
          ".agents/skills/commit/SKILL.md",
          "commit",
        ).map((f) => f.rule),
      ).toEqual(["skill/no-repo-path-leakage"]);
      expect(
        checkSkillRepoPathLeakage(
          "See ../../../../docs/coding-standards/cli.md and [.agents/skills/commit/SKILL.md](../commit/SKILL.md).",
          ".agents/skills/pull-request/references/description-format.md",
          "pull-request",
        ).map((f) => f.rule),
      ).toEqual([
        "skill/no-hardcoded-agents-dir-link",
        "skill/no-repo-path-leakage",
      ]);

      const vendorFindings = validateSkillFile(
        ".agents/skills/vendor/SKILL.md",
        "---\nname: vendor\ndescription: Vendor—dash.\n---\ndocs/ignored.md",
        { isVendor: true, skillDirName: "vendor", isMainSkillFile: true },
      );
      expect(vendorFindings).toHaveLength(0);

      const badRef = validateSkillFile(
        ".agents/skills/my-skill/references/ref.md",
        "---\nbad: colon: here\n---\n",
        { isVendor: false, isMainSkillFile: false },
      );
      expect(badRef.some((f) => f.rule === "skill/frontmatter-syntax")).toBe(
        true,
      );

      expect(
        validateSkillFile(
          ".agents/skills/my-skill/SKILL.md",
          '---\nname: my-skill\ndescription: "Valid — dash in frontmatter."\n---\n',
          { isVendor: false, skillDirName: "my-skill", isMainSkillFile: true },
        ),
      ).toHaveLength(0);

      expect(
        validateSkillFile(
          ".agents/skills/my-skill/SKILL.md",
          `---\nname: my-skill\ndescription: "${"a".repeat(1025)}"\n---\n# Skill\n`,
          { isVendor: false, skillDirName: "my-skill", isMainSkillFile: true },
        ).some((f) => f.rule === "skill/description-too-long"),
      ).toBe(true);

      expect(
        validateSkillFile(
          ".agents/skills/my-skill/SKILL.md",
          '---\nname: my-skill\ndescription: "Valid skill description."\ndisable-model-invocation: "yes"\n---\n# Skill\n',
          { isVendor: false, skillDirName: "my-skill", isMainSkillFile: true },
        ).some((f) => f.rule === "skill/disable-model-invocation-invalid"),
      ).toBe(true);

      expect(
        checkSkillPortability(
          "```md\ninvoke_subagent\n```\n",
          ".agents/skills/my-skill/SKILL.md",
          "my-skill",
        ),
      ).toHaveLength(0);

      expect(
        checkMarkdownLinks(
          "See [missing](missing-before.md). For example, [sample](sample.md).",
          "README.md",
        ).map((f) => f.rule),
      ).toEqual(["markdown/broken-link"]);
      expect(
        checkMarkdownLinks(
          "For example, [first](first.md) and [second](second-broken.md).",
          "README.md",
        ).map((f) => f.rule),
      ).toEqual(["markdown/broken-link"]);

      expect(
        checkSkillRepoPathLeakage(
          "Read apps/cli/src/index.ts; for example, docs/sample.md.",
          ".agents/skills/my-skill/SKILL.md",
          "my-skill",
        ).map((f) => f.rule),
      ).toEqual(["skill/no-repo-path-leakage"]);
      expect(
        checkSkillRepoPathLeakage(
          "For example, a.md and docs/secret.md and apps/cli/index.ts.",
          ".agents/skills/my-skill/SKILL.md",
          "my-skill",
        ).map((f) => f.rule),
      ).toEqual(["skill/no-repo-path-leakage", "skill/no-repo-path-leakage"]);
      expect(
        checkSkillRepoPathLeakage(
          "Check [helper](../../../../scripts/workflow/pr-comments/pr_comments.py), ./docs/guide.md, and ./scripts/run.sh. Keep CONTRIBUTING.md, `just pr --help`, and `.agents/skills/teach/scripts/track.py` allowed.",
          ".agents/skills/my-skill/SKILL.md",
          "my-skill",
        ).map((f) => f.rule),
      ).toEqual([
        "skill/no-repo-path-leakage",
        "skill/no-repo-path-leakage",
        "skill/no-repo-path-leakage",
      ]);
    });

    it("validates Codex agents/openai.yaml manifests and invocation-mode parity", () => {
      expect(
        validateSkillOpenAiManifest(".agents/skills/ask/SKILL.md", {
          "disable-model-invocation": true,
        }),
      ).toHaveLength(0);

      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-openai-"));
      try {
        const writeManifest = (skill: string, yamlText?: string): string => {
          const skillDir = join(tempDir, ".agents", "skills", skill);
          mkdirSync(join(skillDir, "agents"), { recursive: true });
          const skillRel = `.agents/skills/${skill}/SKILL.md`;
          writeFileSync(join(skillDir, "SKILL.md"), "---\nname: x\n---\n");
          if (yamlText !== undefined) {
            writeFileSync(join(skillDir, "agents", "openai.yaml"), yamlText);
          }
          return skillRel;
        };

        const missingDir = join(tempDir, ".agents", "skills", "missing");
        mkdirSync(missingDir, { recursive: true });
        expect(
          validateSkillOpenAiManifest(
            ".agents/skills/missing/SKILL.md",
            {},
            tempDir,
          )[0]?.rule,
        ).toBe("skill/openai-manifest-missing");

        const badYaml = writeManifest("bad-yaml", "interface: [unclosed");
        expect(validateSkillOpenAiManifest(badYaml, {}, tempDir)[0]?.rule).toBe(
          "skill/openai-manifest-syntax",
        );

        const nonMap = writeManifest("non-map", "- item\n");
        expect(validateSkillOpenAiManifest(nonMap, {}, tempDir)[0]?.rule).toBe(
          "skill/openai-manifest-syntax",
        );

        const invalidIface = writeManifest(
          "bad-iface",
          'interface:\n  display_name: ""\n  short_description: "Ok"\n',
        );
        expect(
          validateSkillOpenAiManifest(invalidIface, {}, tempDir)[0]?.rule,
        ).toBe("skill/openai-manifest-invalid");

        const userMissingPolicy = writeManifest(
          "user-drift",
          'interface:\n  display_name: "User"\n  short_description: "User skill"\n',
        );
        expect(
          validateSkillOpenAiManifest(
            userMissingPolicy,
            { "disable-model-invocation": true },
            tempDir,
          )[0]?.rule,
        ).toBe("skill/openai-manifest-invocation-mismatch");

        const modelWithFalsePolicy = writeManifest(
          "model-drift",
          'interface:\n  display_name: "Model"\n  short_description: "Model skill"\npolicy:\n  allow_implicit_invocation: false\n',
        );
        expect(
          validateSkillOpenAiManifest(modelWithFalsePolicy, {}, tempDir)[0]
            ?.rule,
        ).toBe("skill/openai-manifest-invocation-mismatch");

        const validModel = writeManifest(
          "valid-model",
          'interface:\n  display_name: "Model"\n  short_description: "Model skill"\n',
        );
        expect(
          validateSkillOpenAiManifest(validModel, {}, tempDir),
        ).toHaveLength(0);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe("discoverDocsFiles, verifyDocs, and runDocsCli", () => {
    it("loads vendor skill names from skills-lock.json and handles malformed JSON", () => {
      const vendorNames = loadVendorSkillNames();
      expect(vendorNames.has("codebase-design")).toBe(true);
      expect(vendorNames.has("qa")).toBe(false);

      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-lock-"));
      try {
        writeFileSync(join(tempDir, "skills-lock.json"), "{not-valid-json");
        expect(loadVendorSkillNames(tempDir).size).toBe(0);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("discovers and passes clean full repository scan", () => {
      const files = discoverDocsFiles();
      expect(files.some((f) => f === "README.md")).toBe(true);
      expect(files.some((f) => f === "AGENTS.md")).toBe(true);
      expect(files.some((f) => f === "site/README.md")).toBe(true);
      expect(files.some((f) => f === "site/content/docs/meta.json")).toBe(true);
      expect(files.some((f) => f === "site/content/docs/index.mdx")).toBe(true);

      const result = verifyDocs();
      expect(result.scannedCount).toBeGreaterThan(0);
      expect(result.findings).toHaveLength(0);

      const partialSiteReadme = verifyDocs(["site/README.md"]);
      expect(partialSiteReadme.scannedCount).toBe(1);
      expect(partialSiteReadme.findings).toHaveLength(0);
    });

    it("detects orphan Engineering Docs on full scan while skipping partial scans", () => {
      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-orphan-"));
      try {
        mkdirSync(join(tempDir, "docs", "sub"), { recursive: true });
        writeFileSync(
          join(tempDir, "README.md"),
          [
            "# Root",
            "",
            "[External](https://example.com) [Anchor](#root) [Guide](docs/guide.md) [Asset](docs/img.png)",
          ].join("\n"),
        );
        writeFileSync(
          join(tempDir, "docs", "guide.md"),
          "# Guide\n\n[Child](sub/child.md)\n",
        );
        writeFileSync(join(tempDir, "docs", "sub", "child.md"), "# Child\n");
        writeFileSync(join(tempDir, "docs", "img.png"), "png\n");
        writeFileSync(join(tempDir, "docs", "orphan.md"), "# Orphan\n");

        const full = verifyDocs(undefined, tempDir);
        expect(full.findings.map((f) => `${f.file}:${f.rule}`)).toEqual([
          "docs/orphan.md:docs/orphan-document",
        ]);

        const partial = verifyDocs(["README.md"], tempDir);
        expect(partial.findings).toHaveLength(0);

        const directOrphans = checkOrphanEngineeringDocs(
          ["README.md", "docs/guide.md", "docs/orphan.md", "missing.md"],
          tempDir,
        );
        expect(directOrphans.map((f) => f.file)).toEqual(["docs/orphan.md"]);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("validates Product Docs .mdx pages and meta.json manifests", () => {
      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-product-"));
      try {
        mkdirSync(join(tempDir, "site", "content", "docs", "features", "sub"), {
          recursive: true,
        });
        writeFileSync(
          join(tempDir, "site", "content", "docs", "index.mdx"),
          [
            "---",
            "title: Home",
            "---",
            "",
            "# Welcome",
            "",
            "Em dashes — are allowed in Product Docs.",
            '<Card title="Quick" href="/docs/features/sub" />',
            "[Self](#welcome) [Root](/docs) [Sub\n  Page](/docs/features/sub#sub-heading)",
            "[Asset](./asset.txt#x)",
          ].join("\n"),
        );
        writeFileSync(
          join(tempDir, "site", "content", "docs", "asset.txt"),
          "asset",
        );
        writeFileSync(
          join(
            tempDir,
            "site",
            "content",
            "docs",
            "features",
            "sub",
            "index.mdx",
          ),
          "# Sub Heading\n",
        );
        writeFileSync(
          join(
            tempDir,
            "site",
            "content",
            "docs",
            "features",
            "sub",
            "detail.mdx",
          ),
          "# Detail\n",
        );
        writeFileSync(
          join(tempDir, "site", "content", "docs", "meta.json"),
          JSON.stringify({
            pages: [
              "---Start---",
              "...",
              "!hidden",
              "[GitHub](https://github.com)",
              "index",
              "features/sub",
            ],
          }),
        );
        writeFileSync(
          join(
            tempDir,
            "site",
            "content",
            "docs",
            "features",
            "sub",
            "meta.json",
          ),
          JSON.stringify({ pages: ["detail"] }),
        );

        const clean = verifyDocs(
          [
            "site/content/docs/index.mdx",
            "site/content/docs/meta.json",
            "site/content/docs/features/sub/meta.json",
          ],
          tempDir,
        );
        expect(clean.findings).toHaveLength(0);

        const brokenMdx = validateProductDocFile(
          "site/content/docs/broken.mdx",
          [
            "# Broken",
            "",
            "[Missing](/docs/does-not-exist)",
            '<Card href="/docs/missing-card" />',
            "[Bad Anchor](#missing-anchor)",
            "Path /home/agent/secret.txt",
            "```ts",
          ].join("\n"),
          tempDir,
        );
        expect(brokenMdx.map((f) => f.rule)).toEqual([
          "code-fence/unclosed",
          "path-portability/no-absolute-machine-path",
          "product-docs/broken-link",
          "markdown/broken-anchor",
          "product-docs/broken-link",
        ]);

        expect(
          checkProductDocLinks(
            "[External](https://example.com)",
            "site/content/docs/index.mdx",
            tempDir,
          ),
        ).toHaveLength(0);

        expect(
          validateProductDocsMetaFile(
            "site/content/docs/meta.json",
            "{bad-json",
            tempDir,
          )[0]?.rule,
        ).toBe("product-docs/invalid-meta-json");

        expect(
          validateProductDocsMetaFile(
            "site/content/docs/meta.json",
            JSON.stringify({ pages: [123] }),
            tempDir,
          )[0]?.rule,
        ).toBe("product-docs/invalid-meta-json");

        const metaIssues = validateProductDocsMetaFile(
          "site/content/docs/meta.json",
          JSON.stringify({ pages: ["missing-page"] }),
          tempDir,
        );
        expect(metaIssues.map((f) => f.rule)).toEqual([
          "product-docs/meta-missing-target",
          "product-docs/meta-unlisted-page",
          "product-docs/meta-unlisted-page",
        ]);

        const emptyMetaIssues = validateProductDocsMetaFile(
          "site/content/docs/features/sub/meta.json",
          "{}",
          tempDir,
        );
        expect(emptyMetaIssues.map((f) => f.rule)).toEqual([
          "product-docs/meta-unlisted-page",
        ]);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("validates explicit targets, Engineering Docs, and CLI exit codes", () => {
      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-unified-"));
      try {
        mkdirSync(join(tempDir, "docs"), { recursive: true });
        mkdirSync(join(tempDir, ".agents", "rules"), { recursive: true });
        writeFileSync(join(tempDir, "README.md"), "# Clean\n");
        writeFileSync(join(tempDir, "AGENTS.md"), "# Clean\n");
        writeFileSync(join(tempDir, "docs", "bad.md"), "Bad — dash.\n");
        writeFileSync(
          join(tempDir, ".agents", "rules", "bad.md"),
          "# Missing frontmatter\n",
        );

        expect(runDocsCli(["README.md", "AGENTS.md"], tempDir)).toBe(0);
        expect(runDocsCli([], tempDir)).toBe(1);

        const scoped = verifyDocs(
          ["README.md", "missing.md", "scripts/ignored.ts", "other/ignored.md"],
          tempDir,
        );
        expect(scoped.scannedCount).toBe(1);
        expect(
          validateDocFile("docs/bad.md", "See .scratch/x.md", tempDir).some(
            (f) => f.rule === "docs/no-scratch-path",
          ),
        ).toBe(true);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("excludes generated root CHANGELOG.md from discovery and direct checks", () => {
      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-changelog-"));
      try {
        writeFileSync(join(tempDir, "README.md"), "# Clean\n");
        writeFileSync(
          join(tempDir, "CHANGELOG.md"),
          "# Changelog\n\n* feat: generated — entry\n",
        );

        expect(discoverDocsFiles(tempDir)).toEqual(["README.md"]);

        const direct = verifyDocs(["CHANGELOG.md"], tempDir);
        expect(direct.scannedCount).toBe(0);
        expect(direct.findings).toHaveLength(0);

        expect(runDocsCli(["CHANGELOG.md"], tempDir)).toBe(0);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("validates targeted agents/openai.yaml files directly without duplicating SKILL.md findings", () => {
      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-openai-"));
      try {
        const askDir = join(tempDir, ".agents", "skills", "ask");
        mkdirSync(join(askDir, "agents"), { recursive: true });
        writeFileSync(
          join(askDir, "SKILL.md"),
          [
            "---",
            "name: ask",
            "description: Ask questions cleanly.",
            "disable-model-invocation: true",
            "---",
            "",
            "# Ask",
            "",
          ].join("\n"),
        );
        writeFileSync(
          join(askDir, "agents", "openai.yaml"),
          [
            "interface:",
            '  display_name: "Ask"',
            '  short_description: "Ask questions"',
            "policy:",
            "  allow_implicit_invocation: true",
            "",
          ].join("\n"),
        );

        const yamlOnly = verifyDocs(
          [".agents/skills/ask/agents/openai.yaml"],
          tempDir,
        );
        expect(yamlOnly.scannedCount).toBe(1);
        expect(yamlOnly.findings).toHaveLength(1);
        expect(yamlOnly.findings[0]?.rule).toBe(
          "skill/openai-manifest-invocation-mismatch",
        );

        const both = verifyDocs(
          [
            ".agents/skills/ask/SKILL.md",
            ".agents/skills/ask/agents/openai.yaml",
          ],
          tempDir,
        );
        expect(both.findings).toHaveLength(1);

        mkdirSync(
          join(tempDir, "nested", ".agents", "skills", "ask", "agents"),
          {
            recursive: true,
          },
        );
        writeFileSync(
          join(
            tempDir,
            "nested",
            ".agents",
            "skills",
            "ask",
            "agents",
            "openai.yaml",
          ),
          "interface:\n  display_name: Ask\n",
        );
        writeFileSync(
          join(askDir, "agents", "openai.yaml.bak"),
          "interface:\n  display_name: Ask\n",
        );
        const nonAnchored = verifyDocs(
          [
            "nested/.agents/skills/ask/agents/openai.yaml",
            ".agents/skills/ask/agents/openai.yaml.bak",
          ],
          tempDir,
        );
        expect(nonAnchored.scannedCount).toBe(0);
        expect(nonAnchored.findings).toHaveLength(0);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe("checkDocumentedTsSignatures", () => {
    it("flags drifted return types for exported functions and arrow constants referencing an existing source file", () => {
      const tempDir = mkdtempSync(join(tmpdir(), "verify-docs-ts-sig-"));
      try {
        mkdirSync(join(tempDir, "apps/api/src"), { recursive: true });
        mkdirSync(join(tempDir, "docs"), { recursive: true });
        writeFileSync(
          join(tempDir, "apps/api/src/app.ts"),
          [
            "export function createAppEffect(",
            "  options: CreateAppOptions = {},",
            "): Effect.Effect<ApiApp, RuntimeConfigError, Scope.Scope> {",
            "  return make(options);",
            "}",
            "",
            "export const runCliEffect = (",
            "  args: ReadonlyArray<string>,",
            "): Effect.Effect<number, never, CliRuntimeServices> => make(args);",
            "",
            "export function inferredHelper(x: number) {",
            "  return x + 1;",
            "}",
            "",
            'export const complexFn = (label = "a\\")b"): { ok: boolean; items: string[] } => ({ ok: true, items: [label] });',
            "",
            "export function overloaded(x: number): string;",
          ].join("\n"),
        );

        const matchingDoc = [
          "Defined in `apps/api/src/app.ts`:",
          "",
          "```ts",
          "export function createAppEffect(",
          "  options: CreateAppOptions = {},",
          "): Effect.Effect<ApiApp, RuntimeConfigError, Scope.Scope> {",
          "  // ok",
          "}",
          "export const runCliEffect = (",
          "  args: ReadonlyArray<string>,",
          "): Effect.Effect<number, never, CliRuntimeServices> => {};",
          "```",
        ].join("\n");
        expect(
          checkDocumentedTsSignatures(matchingDoc, "docs/api.md", tempDir),
        ).toEqual([]);

        const driftedDoc = [
          "Defined in `apps/api/src/app.ts`:",
          "",
          "```ts",
          "export function createAppEffect(",
          "  options: CreateAppOptions = {},",
          "): Effect.Effect<ApiApp, never, Scope.Scope> {",
          "  // drifted error channel",
          "}",
          "```",
          "",
          "```typescript",
          "// apps/api/src/app.ts",
          "export const runCliEffect = (args: ReadonlyArray<string>): Promise<number> => {};",
          "```",
        ].join("\n");
        const findings = checkDocumentedTsSignatures(
          driftedDoc,
          "docs/api.md",
          tempDir,
        );
        expect(findings).toHaveLength(2);
        expect(findings[0]?.rule).toBe("docs/ts-return-type-drift");
        expect(findings[0]?.message).toContain("createAppEffect");
        expect(findings[0]?.message).toContain("RuntimeConfigError");
        expect(findings[1]?.rule).toBe("docs/ts-return-type-drift");
        expect(findings[1]?.message).toContain("runCliEffect");
        expect(findings[1]?.message).toContain("(Promise<number>)");

        // Skips illustrative blocks without source file, inferred return types, ambiguous multi-file refs, and non-TS blocks
        const skippedDoc = [
          "Illustrative snippet:",
          "",
          "```ts",
          "export function createAppEffect(): string {}",
          "```",
          "",
          "Inferred source return type in `apps/api/src/app.ts`:",
          "",
          "```ts",
          "export function inferredHelper(x: number): string {}",
          "```",
          "",
          "Shell block referencing `apps/api/src/app.ts`:",
          "",
          "```bash",
          "export function createAppEffect(): string {}",
          "```",
        ].join("\n");
        expect(
          checkDocumentedTsSignatures(skippedDoc, "docs/api.md", tempDir),
        ).toEqual([]);

        // Also covers quoted/escaped default args, nested object/array return types, overloads, unclosed parens, and unterminated annotations
        const edgeDoc = [
          "Edge cases in `apps/api/src/app.ts`:",
          "",
          "```ts",
          'export const complexFn = (label = "a\\")b"): { ok: boolean; items: string[] } => ({ ok: true, items: [label] });',
          "export function overloaded(x: number): string;",
          "export function unclosed(x: number",
          "```",
          "",
          "Unterminated annotation in `apps/api/src/app.ts`:",
          "",
          "```ts",
          "export function unterminated(): Promise<string>",
          "```",
        ].join("\n");
        expect(
          checkDocumentedTsSignatures(edgeDoc, "docs/api.md", tempDir),
        ).toEqual([]);

        // Also wired into validateDocFile
        expect(
          validateDocFile("docs/api.md", driftedDoc, tempDir).some(
            (f) => f.rule === "docs/ts-return-type-drift",
          ),
        ).toBe(true);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("rejects path traversal and handles generic arrows, object-literal returns, trailing semicolons, and nested delimiters", () => {
      const parentDir = mkdtempSync(join(tmpdir(), "verify-docs-ts-edge-"));
      const tempDir = join(parentDir, "repo");
      try {
        mkdirSync(join(tempDir, "apps/api/src"), { recursive: true });
        mkdirSync(join(tempDir, "docs"), { recursive: true });
        writeFileSync(
          join(parentDir, "outside.ts"),
          "export function secret(): string { return 'x'; }\n",
        );
        writeFileSync(
          join(tempDir, "apps/api/src/types.ts"),
          [
            "export const genericArrow = (): Effect.Effect<() => void, () => string> => make();",
            "export function genericArrowFn(): Effect.Effect<() => void, () => string> { return make(); }",
            "export function objReturn(): { a: string; b: number } { return { a: 'x', b: 1 }; }",
            "export function unionObjReturn(): string | { a: string } { return 'x'; }",
            "export function intersectObjReturn(): Base & { a: string } { return base; }",
            "export function condObjReturn<T>(): T extends string ? { a: string } : { b: number } { return x; }",
            "export function fnReturningObj(): () => { a: string } { return () => ({ a: 'x' }); }",
            "export function mapObj(): Map<string, { a: number }> { return new Map(); }",
            "export function nestedObj(): { a: { x: number } } { return { a: { x: 1 } }; }",
            "export const cbReturn = (): ((a: { x: number; y: string }) => number) => () => 1;",
            "export const tupleReturn = (): [() => number, { a: string; b: number }] => [() => 1, { a: 'x', b: 1 }];",
            "export function spacedColon()",
            "  : string {",
            "  return 'ok';",
            "}",
            "export function eofNoColon()",
          ].join("\n"),
        );

        // Path traversal via leading comment, absolute path, and prose ref must be rejected
        const traversalDoc = [
          "```ts",
          "// ../outside.ts",
          "export function secret(): number { return 1; }",
          "```",
          "",
          "```ts",
          `// ${join(parentDir, "outside.ts")}`,
          "export function secret(): number { return 1; }",
          "```",
          "",
          "Ref `apps/api/src/../../../outside.ts`:",
          "",
          "```ts",
          "export function secret(): number { return 1; }",
          "```",
        ].join("\n");
        expect(
          checkDocumentedTsSignatures(traversalDoc, "docs/sec.md", tempDir),
        ).toEqual([]);

        // Trailing semicolon normalization (;}) and object-literal/whitespace matching must pass
        const normalizedMatchDoc = [
          "Defined in `apps/api/src/types.ts`:",
          "",
          "```ts",
          "export function objReturn(): { a: string; b: number; } {}",
          "export function nestedObj(): { a: { x: number; }; } {}",
          "export function unionObjReturn(): string | { a: string; } {}",
          "export function intersectObjReturn(): Base & { a: string; } {}",
          "export function condObjReturn<T>(): T extends string ? { a: string; } : { b: number; } {}",
          "export function fnReturningObj(): () => { a: string; } {}",
          "export function mapObj(): Map<string, { a: number; }> {}",
          "export function spacedColon()",
          "  : string {}",
          "export function eofNoColon()",
          "```",
        ].join("\n");
        expect(
          checkDocumentedTsSignatures(
            normalizedMatchDoc,
            "docs/types.md",
            tempDir,
          ),
        ).toEqual([]);

        // Drift inside generic arrow, object-literal function return, callback, tuple, and nested object must all be flagged
        const driftDoc = [
          "Defined in `apps/api/src/types.ts`:",
          "",
          "```ts",
          "export const genericArrow = (): Effect.Effect<() => void, () => number> => {};",
          "export function genericArrowFn(): Effect.Effect<() => void, () => number> {}",
          "export function objReturn(): Promise<string> {}",
          "export function mapObj(): Map<string, { a: string }> {}",
          "export function nestedObj(): { a: { x: string } } {}",
          "export const cbReturn = (): ((a: { x: number; y: string }) => string) => {};",
          "export const tupleReturn = (): [() => string, { a: string; b: number }] => {};",
          "export function spacedColon() : number {}",
          "```",
        ].join("\n");
        const driftFindings = checkDocumentedTsSignatures(
          driftDoc,
          "docs/types.md",
          tempDir,
        );
        expect(driftFindings.map((f) => f.message)).toEqual([
          'Documented return type for "genericArrow" (Effect.Effect<() => void, () => number>) does not match "apps/api/src/types.ts" (Effect.Effect<() => void, () => string>).',
          'Documented return type for "genericArrowFn" (Effect.Effect<() => void, () => number>) does not match "apps/api/src/types.ts" (Effect.Effect<() => void, () => string>).',
          'Documented return type for "objReturn" (Promise<string>) does not match "apps/api/src/types.ts" ({ a: string; b: number }).',
          'Documented return type for "mapObj" (Map<string, { a: string }>) does not match "apps/api/src/types.ts" (Map<string, { a: number }>).',
          'Documented return type for "nestedObj" ({ a: { x: string } }) does not match "apps/api/src/types.ts" ({ a: { x: number } }).',
          'Documented return type for "cbReturn" (((a: { x: number; y: string }) => string)) does not match "apps/api/src/types.ts" (((a: { x: number; y: string }) => number)).',
          'Documented return type for "tupleReturn" ([() => string, { a: string; b: number }]) does not match "apps/api/src/types.ts" ([() => number, { a: string; b: number }]).',
          'Documented return type for "spacedColon" (number) does not match "apps/api/src/types.ts" (string).',
        ]);
      } finally {
        rmSync(parentDir, { recursive: true, force: true });
      }
    });
  });
});
