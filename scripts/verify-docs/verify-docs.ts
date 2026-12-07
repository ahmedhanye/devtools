#!/usr/bin/env bun
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { YAML } from "bun";

/**
 * Documentation & Agent Governance Validator
 *
 * Enforces formatting, link integrity, portability, and boundary rules across:
 * - Root `*.md` and `docs/**\/*.md` (Engineering Docs): code fences, machine paths, relative links, unslop, no `.scratch/` or agent-harness leakage.
 * - `.agents/rules/*.md`: frontmatter trigger globs, descriptions, and local Markdown checks.
 * - `.agents/skills/<name>/SKILL.md` and skill references: frontmatter, directory name match, portability, and `skills-lock.json` vendor exemptions.
 * - `.agents/AGENTS.md`: local Markdown checks.
 */

export interface Finding {
  file: string;
  line?: number;
  rule: string;
  message: string;
  severity: "error" | "warning";
}

export interface ParsedFrontmatterError {
  exists: boolean;
  data: Record<string, unknown> | null;
  body: string;
  error?: string;
  errorLine?: number;
}

const MACHINE_PATH_REGEX =
  /(?:file:\/\/\/(?!path\/to\/)[a-zA-Z0-9_\-./]+|(?<=^|[\s"'`([<{])(?:\/home\/|\/Users\/)[a-zA-Z0-9_\-./]+)/g;
const MARKDOWN_LINK_REGEX = /\[([^\]]*)\]\(([^)]+)\)/g;

const SKIPPED_LINK_PREFIXES = [
  "http://",
  "https://",
  "mailto:",
  "file://",
  "#",
  "data:",
  "/docs/",
  "/path/to/",
  "path/to/",
] as const;

const HARNESS_TOOL_REGEX =
  /\b(?:invoke_subagent|write_file|edit_file|read_file|run_command|manage_task|manage_subagents|send_message|ArtifactMetadata|Call the Skill tool|Skill tool)\b/g;

const REPO_PATH_LEAKAGE_REGEX =
  /(?:^|[\s"'`([<])((?:docs|apps|packages|site)\/[a-zA-Z0-9_.*-]+)/g;

const HARDCODED_AGENTS_LINK_REGEX =
  /\[[^\]]*\.agents\/skills\/[^\]]*\]\([^)]+\)/g;

const DOCS_HARNESS_RULES = [
  {
    regex: /\.scratch\//g,
    rule: "docs/no-scratch-path",
    message: (match: string): string =>
      `Found agent-workflow path "${match}" in Engineering Docs. Use a generic temporary path or move agent conventions to .agents/.`,
  },
  {
    regex:
      /\b(?:subagent|ArtifactMetadata|invoke_subagent|write_file|edit_file|read_file|run_command|manage_task|manage_subagents|send_message|ask the user for confirmation|mark the task blocked|mark the task complete)\b/g,
    rule: "docs/no-agent-harness-leakage",
    message: (match: string): string =>
      `Found agent-harness term "${match}" in Engineering Docs. Keep Engineering Docs human-first and move orchestration rules to .agents/.`,
  },
] as const;

/**
 * Normalizes a filesystem path to be repository-relative using forward slashes.
 *
 * @param filePath - Absolute or relative path to normalize.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Repository-relative path string with `/` separators.
 */
export function toRepoRelative(
  filePath: string,
  repoRoot: string = process.cwd(),
): string {
  const abs = isAbsolute(filePath) ? filePath : resolve(repoRoot, filePath);
  return relative(repoRoot, abs).replace(/\\/g, "/");
}

/**
 * Parses YAML frontmatter delimited by `---` at the start of a Markdown document.
 *
 * @param content - Raw Markdown file content.
 * @returns Parsed frontmatter metadata, body text, or syntax error details.
 */
export function parseFrontmatter(content: string): ParsedFrontmatterError {
  const trimmed = content.trimStart();
  if (!trimmed.startsWith("---")) {
    return { exists: false, data: null, body: content };
  }

  const lines = content.split("\n");
  const closingIndex = lines.findIndex(
    (line, idx) => idx > 0 && line.trim() === "---",
  );

  if (closingIndex === -1) {
    return {
      exists: true,
      data: null,
      body: content,
      error: "Unclosed YAML frontmatter: missing closing '---' delimiter",
      errorLine: 1,
    };
  }

  const frontmatterYaml = lines.slice(1, closingIndex).join("\n");
  const body = lines.slice(closingIndex + 1).join("\n");

  try {
    const parsed: unknown = YAML.parse(frontmatterYaml);
    const data: Record<string, unknown> =
      typeof parsed === "object" && parsed !== null
        ? Object.fromEntries(Object.entries(parsed))
        : {};
    return { exists: true, data, body };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    const lineMatch = errorMsg.match(/line (\d+)/i);
    const parsedLine = lineMatch ? Number(lineMatch[1]) + 1 : 2;
    return {
      exists: true,
      data: null,
      body,
      error: `YAML syntax error in frontmatter: ${errorMsg}`,
      errorLine: parsedLine,
    };
  }
}

/**
 * Verifies that Markdown code fences (`` ``` `` or ```` ```` ````) are balanced.
 *
 * @param content - Raw Markdown file content.
 * @param filePath - File path used in reported {@link Finding} items.
 * @returns Array of unclosed code-fence findings.
 */
export function checkCodeFences(content: string, filePath: string): Finding[] {
  const lines = content.split("\n");
  let insideFence = false;
  let fenceMarker = "";
  let openLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const match = (lines[i] ?? "").match(/^(\s*)(`{3,})/);
    if (!match?.[2]) continue;

    const marker = match[2];
    if (!insideFence) {
      insideFence = true;
      fenceMarker = marker;
      openLine = i + 1;
    } else if (marker.length >= fenceMarker.length) {
      insideFence = false;
      fenceMarker = "";
    }
  }

  if (!insideFence) return [];

  return [
    {
      file: filePath,
      line: openLine,
      rule: "code-fence/unclosed",
      message: `Unclosed code fence (${fenceMarker}) opened at line ${openLine}`,
      severity: "error",
    },
  ];
}

/**
 * Iterates over non-fenced lines in a Markdown document, tracking `` ``` `` and `~~~` code fences.
 *
 * @param content - Raw Markdown content.
 * @param visitor - Callback invoked with each non-fenced line and its 1-based line number.
 */
export function forEachNonFencedLine(
  content: string,
  visitor: (line: string, lineNumber: number) => void,
): void {
  const lines = content.split("\n");
  let fenceMarker = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})/);
    if (fenceMatch?.[2]) {
      const marker = fenceMatch[2];
      if (!fenceMarker) {
        fenceMarker = marker;
      } else if (
        marker.length >= fenceMarker.length &&
        marker[0] === fenceMarker[0]
      ) {
        fenceMarker = "";
      }
      continue;
    }
    if (!fenceMarker) {
      visitor(line, i + 1);
    }
  }
}

/**
 * Checks for leaked local absolute machine paths (`/home/`, `/Users/`, `file:///`) in tracked files.
 *
 * @param content - Raw Markdown file content.
 * @param filePath - File path used in reported {@link Finding} items.
 * @returns Array of machine-path leak findings.
 */
export function checkMachinePaths(
  content: string,
  filePath: string,
): Finding[] {
  return content.split("\n").flatMap((line, idx) => {
    const matches = line.match(MACHINE_PATH_REGEX);
    if (!matches) return [];
    return matches
      .filter((m) => !m.includes(".scratch") && !m.includes("/path/to/"))
      .map((match): Finding => ({
        file: filePath,
        line: idx + 1,
        rule: "path-portability/no-absolute-machine-path",
        message: `Found leaked absolute machine path "${match}". Use repository-relative paths instead.`,
        severity: "error",
      }));
  });
}

function shouldSkipLinkTarget(rawTarget: string): boolean {
  if (rawTarget === "url" || rawTarget === "path") return true;
  return SKIPPED_LINK_PREFIXES.some((prefix) => rawTarget.startsWith(prefix));
}

function isInlineCodeWrapped(line: string, match: RegExpExecArray): boolean {
  const matchIndex = match.index ?? 0;
  const beforeChar = matchIndex > 0 ? line[matchIndex - 1] : "";
  const afterChar = line[matchIndex + match[0].length] ?? "";
  return beforeChar === "`" && afterChar === "`";
}

function extractLocalLinkTarget(
  line: string,
  match: RegExpExecArray,
): { rawTarget: string; cleanTarget: string } | null {
  if (isInlineCodeWrapped(line, match)) return null;
  const rawTarget = match[2]
    ?.trim()
    .split(/\s+["']/)[0]
    ?.trim();
  if (!rawTarget || shouldSkipLinkTarget(rawTarget)) return null;
  const cleanTarget = rawTarget.split("#")[0]?.split("?")[0];
  return cleanTarget ? { rawTarget, cleanTarget } : null;
}

function checkLineMarkdownLinks(
  line: string,
  lineNumber: number,
  filePath: string,
  fileDir: string,
  repoRoot: string,
): Finding[] {
  if (line.includes("for example,") || line.includes("For example,")) {
    return [];
  }

  const findings: Finding[] = [];
  for (const match of line.matchAll(MARKDOWN_LINK_REGEX)) {
    const extracted = extractLocalLinkTarget(line, match);
    if (!extracted) continue;

    const resolvedPath = extracted.cleanTarget.startsWith("/")
      ? join(repoRoot, extracted.cleanTarget)
      : resolve(fileDir, extracted.cleanTarget);

    if (!existsSync(resolvedPath)) {
      findings.push({
        file: filePath,
        line: lineNumber,
        rule: "markdown/broken-link",
        message: `Relative markdown link "${extracted.rawTarget}" points to non-existent path "${toRepoRelative(resolvedPath, repoRoot)}"`,
        severity: "error",
      });
    }
  }
  return findings;
}

/**
 * Validates that local relative Markdown links point to existing files on disk.
 *
 * @param content - Markdown body content to scan.
 * @param filePath - Repository-relative path of the Markdown file being checked.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of broken-link findings.
 */
export function checkMarkdownLinks(
  content: string,
  filePath: string,
  repoRoot: string = process.cwd(),
): Finding[] {
  const findings: Finding[] = [];
  const fileDir = dirname(resolve(repoRoot, filePath));

  forEachNonFencedLine(content, (line, lineNumber) => {
    findings.push(
      ...checkLineMarkdownLinks(line, lineNumber, filePath, fileDir, repoRoot),
    );
  });

  return findings;
}

/**
 * Checks for prohibited unslop punctuation patterns (em dashes `—` and en dashes `–`).
 *
 * @param content - Raw Markdown file content.
 * @param filePath - File path used in reported {@link Finding} items.
 * @returns Array of unslop findings.
 */
export function checkUnslop(content: string, filePath: string): Finding[] {
  const findings: Finding[] = [];
  const lines = content.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.includes("—")) {
      findings.push({
        file: filePath,
        line: i + 1,
        rule: "unslop/no-em-dash",
        message:
          "Found prohibited em dash ('—'). Use periods or commas per .agents/skills/unslop.",
        severity: "error",
      });
    }
    if (line.includes("–")) {
      findings.push({
        file: filePath,
        line: i + 1,
        rule: "unslop/no-en-dash",
        message:
          "Found prohibited en dash ('–'). Use 'to', commas, or hyphens per .agents/skills/unslop.",
        severity: "error",
      });
    }
  }

  return findings;
}

/**
 * Checks non-vendor, non-meta skills for hardcoded harness-specific tool names.
 *
 * @param content - Raw Markdown file content.
 * @param filePath - Repository-relative path to the skill file.
 * @param skillDirName - Parent skill directory name under `.agents/skills/`.
 * @returns Array of portability findings.
 */
export function checkSkillPortability(
  content: string,
  filePath: string,
  skillDirName?: string,
): Finding[] {
  if (skillDirName === "writing-for-agents") return [];

  const findings: Finding[] = [];
  for (const [idx, line] of content.split("\n").entries()) {
    for (const match of line.matchAll(HARNESS_TOOL_REGEX)) {
      findings.push({
        file: filePath,
        line: idx + 1,
        rule: "skill/no-harness-tool-name",
        message: `Found harness-specific tool reference "${match[0]}". Keep skill instructions agent-agnostic.`,
        severity: "error",
      });
    }
  }
  return findings;
}

/**
 * Checks non-vendor, non-doc-authoring skills for repository-specific path leakage
 * and hardcoded `.agents/skills/` link labels.
 *
 * @param content - Markdown body content to scan.
 * @param filePath - Repository-relative path to the skill file.
 * @param skillDirName - Parent skill directory name under `.agents/skills/`.
 * @returns Array of repo-path leakage findings.
 */
export function checkSkillRepoPathLeakage(
  content: string,
  filePath: string,
  skillDirName?: string,
): Finding[] {
  if (
    skillDirName === "writing-docs" ||
    skillDirName === "writing-for-agents"
  ) {
    return [];
  }

  const findings: Finding[] = [];

  forEachNonFencedLine(content, (line, lineNumber) => {
    if (!line.includes("for example,") && !line.includes("For example,")) {
      for (const match of line.matchAll(REPO_PATH_LEAKAGE_REGEX)) {
        findings.push({
          file: filePath,
          line: lineNumber,
          rule: "skill/no-repo-path-leakage",
          message: `Found repo-specific path reference "${match[1]}". Keep general skills repository-agnostic.`,
          severity: "error",
        });
      }
    }

    for (const match of line.matchAll(HARDCODED_AGENTS_LINK_REGEX)) {
      findings.push({
        file: filePath,
        line: lineNumber,
        rule: "skill/no-hardcoded-agents-dir-link",
        message: `Found hardcoded ".agents/skills/" in link display text "${match[0]}". Use relative sibling links without ".agents/skills/" in the label.`,
        severity: "error",
      });
    }
  });

  return findings;
}

/**
 * Checks Engineering Docs for agent-harness mechanics and `.scratch/` session paths.
 *
 * @param content - Raw Markdown file content.
 * @param filePath - Repository-relative path to the Engineering Doc.
 * @returns Array of agent-harness leakage findings.
 */
export function checkAgentHarnessLeakage(
  content: string,
  filePath: string,
): Finding[] {
  const findings: Finding[] = [];
  for (const [idx, line] of content.split("\n").entries()) {
    for (const spec of DOCS_HARNESS_RULES) {
      for (const match of line.matchAll(spec.regex)) {
        findings.push({
          file: filePath,
          line: idx + 1,
          rule: spec.rule,
          message: spec.message(match[0]),
          severity: "error",
        });
      }
    }
  }
  return findings;
}

function validateFrontmatterPresence(
  fm: ParsedFrontmatterError,
  filePath: string,
  prefix: "rule" | "skill",
  label: string,
): Finding | null {
  if (!fm.exists) {
    return {
      file: filePath,
      line: 1,
      rule: `${prefix}/frontmatter-missing`,
      message: `${label} must include YAML frontmatter delimited by '---'.`,
      severity: "error",
    };
  }
  if (fm.error) {
    return {
      file: filePath,
      line: fm.errorLine ?? 1,
      rule: `${prefix}/frontmatter-syntax`,
      message: fm.error,
      severity: "error",
    };
  }
  return null;
}

function validateDescriptionField(
  data: Record<string, unknown>,
  filePath: string,
  prefix: "rule" | "skill",
  label: string,
): Finding | null {
  if (
    typeof data.description === "string" &&
    data.description.trim().length >= 10
  ) {
    return null;
  }
  return {
    file: filePath,
    line: 3,
    rule: `${prefix}/description-required`,
    message: `${label} frontmatter must define a 'description' string with at least 10 characters.`,
    severity: "error",
  };
}

function validateRuleTriggerField(
  data: Record<string, unknown>,
  filePath: string,
): Finding | null {
  if (!data.trigger) {
    return {
      file: filePath,
      line: 2,
      rule: "rule/trigger-required",
      message:
        "Rule frontmatter must define a 'trigger' string pattern (e.g. 'apps/frontend/**' or '{package.json,bun.lock}').",
      severity: "error",
    };
  }
  if (Array.isArray(data.trigger)) {
    return {
      file: filePath,
      line: 2,
      rule: "rule/trigger-must-be-string",
      message:
        "Rule 'trigger' must be a single glob string, not a YAML sequence (array). Use brace expansion instead, for example: trigger: \"{package.json,bun.lock}\"",
      severity: "error",
    };
  }
  if (typeof data.trigger !== "string" || !data.trigger.trim()) {
    return {
      file: filePath,
      line: 2,
      rule: "rule/trigger-invalid",
      message: "Rule 'trigger' must be a non-empty glob string.",
      severity: "error",
    };
  }
  return null;
}

function runLocalMarkdownChecks(
  content: string,
  bodyForLinks: string,
  filePath: string,
  repoRoot: string,
): Finding[] {
  return [
    ...checkCodeFences(content, filePath),
    ...checkMachinePaths(content, filePath),
    ...checkMarkdownLinks(bodyForLinks, filePath, repoRoot),
    ...checkUnslop(content, filePath),
  ];
}

/**
 * Validates a rule file (`.agents/rules/*.md`).
 *
 * @param filePath - Repository-relative path to the rule file.
 * @param content - Raw Markdown content of the rule file.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of validation findings.
 */
export function validateRuleFile(
  filePath: string,
  content: string,
  repoRoot: string = process.cwd(),
): Finding[] {
  const fm = parseFrontmatter(content);
  const envelopeError = validateFrontmatterPresence(
    fm,
    filePath,
    "rule",
    "Rule file",
  );
  if (envelopeError) return [envelopeError];

  const data = fm.data ?? {};
  const findings: Finding[] = [];

  const triggerError = validateRuleTriggerField(data, filePath);
  if (triggerError) findings.push(triggerError);

  const descError = validateDescriptionField(data, filePath, "rule", "Rule");
  if (descError) findings.push(descError);

  findings.push(
    ...runLocalMarkdownChecks(content, fm.body, filePath, repoRoot),
  );
  return findings;
}

function validateSkillNameField(
  data: Record<string, unknown>,
  filePath: string,
  isVendor: boolean,
  skillDirName?: string,
): Finding | null {
  if (!data.name || typeof data.name !== "string") {
    return {
      file: filePath,
      line: 2,
      rule: "skill/name-required",
      message: "SKILL.md frontmatter must provide a 'name' string.",
      severity: "error",
    };
  }
  if (!isVendor && skillDirName && data.name !== skillDirName) {
    return {
      file: filePath,
      line: 2,
      rule: "skill/name-directory-mismatch",
      message: `Skill name '${data.name}' does not match directory name '${skillDirName}'.`,
      severity: "error",
    };
  }
  return null;
}

/**
 * Validates a skill file (`.agents/skills/<name>/SKILL.md` or supporting reference Markdown).
 *
 * @param filePath - Repository-relative path to the skill Markdown file.
 * @param content - Raw Markdown content of the skill file.
 * @param options - Vendor status, skill directory name, main-file flag, and repository root options.
 * @returns Array of validation findings.
 */
export function validateSkillFile(
  filePath: string,
  content: string,
  options: {
    isVendor: boolean;
    skillDirName?: string;
    isMainSkillFile?: boolean;
    repoRoot?: string;
  },
): Finding[] {
  const findings: Finding[] = [...checkCodeFences(content, filePath)];
  const repoRoot = options.repoRoot ?? process.cwd();
  const fm = parseFrontmatter(content);

  if (!options.isVendor) {
    findings.push(...checkMachinePaths(content, filePath));
  }

  if (options.isMainSkillFile) {
    const envelopeError = validateFrontmatterPresence(
      fm,
      filePath,
      "skill",
      "SKILL.md",
    );
    if (envelopeError) return [...findings, envelopeError];

    const data = fm.data ?? {};
    const nameError = validateSkillNameField(
      data,
      filePath,
      options.isVendor,
      options.skillDirName,
    );
    if (nameError) findings.push(nameError);

    const descError = validateDescriptionField(
      data,
      filePath,
      "skill",
      "SKILL.md",
    );
    if (descError) findings.push(descError);
  } else if (fm.exists && fm.error) {
    findings.push({
      file: filePath,
      line: fm.errorLine ?? 1,
      rule: "skill/frontmatter-syntax",
      message: fm.error,
      severity: "error",
    });
  }

  if (!options.isVendor) {
    findings.push(
      ...checkMarkdownLinks(fm.body || content, filePath, repoRoot),
      ...checkUnslop(content, filePath),
      ...checkSkillPortability(content, filePath, options.skillDirName),
      ...checkSkillRepoPathLeakage(
        fm.body || content,
        filePath,
        options.skillDirName,
      ),
    );
  }

  return findings;
}

/**
 * Validates an Engineering Doc file (root `*.md` or `docs/**\/*.md`).
 *
 * @param filePath - Repository-relative path to the Markdown file.
 * @param content - Raw Markdown content.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of validation findings.
 */
export function validateDocFile(
  filePath: string,
  content: string,
  repoRoot: string = process.cwd(),
): Finding[] {
  return [
    ...runLocalMarkdownChecks(content, content, filePath, repoRoot),
    ...checkAgentHarnessLeakage(content, filePath),
  ];
}

/**
 * Loads vendor-managed skill directory names from `skills-lock.json`.
 *
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Set of skill names declared in `skills-lock.json`.
 */
export function loadVendorSkillNames(
  repoRoot: string = process.cwd(),
): Set<string> {
  const lockPath = join(repoRoot, "skills-lock.json");
  if (!existsSync(lockPath)) return new Set();

  try {
    const parsed: unknown = JSON.parse(readFileSync(lockPath, "utf8"));
    const skills =
      typeof parsed === "object" &&
      parsed !== null &&
      "skills" in parsed &&
      typeof parsed.skills === "object" &&
      parsed.skills !== null
        ? Object.fromEntries(Object.entries(parsed.skills))
        : {};
    return new Set(Object.keys(skills));
  } catch {
    return new Set();
  }
}

/**
 * Recursively collects all `.md` files under `dir` as repository-relative paths.
 *
 * @param dir - Absolute directory path to walk.
 * @param repoRoot - Repository root directory.
 * @returns Array of repository-relative `.md` paths.
 */
export function walkMarkdownFiles(dir: string, repoRoot: string): string[] {
  const discovered: string[] = [];
  if (!existsSync(dir)) return discovered;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      discovered.push(...walkMarkdownFiles(fullPath, repoRoot));
    } else if (entry.name.endsWith(".md")) {
      discovered.push(toRepoRelative(fullPath, repoRoot));
    }
  }

  return discovered;
}

/**
 * Discovers all Engineering Docs (`*.md`, `docs/**\/*.md`) and `.agents/**\/*.md` files.
 *
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Sorted array of repository-relative Markdown paths.
 */
export function discoverDocsFiles(repoRoot: string = process.cwd()): string[] {
  const rootFiles = readdirSync(repoRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name);

  return [
    ...rootFiles,
    ...walkMarkdownFiles(join(repoRoot, "docs"), repoRoot),
    ...walkMarkdownFiles(join(repoRoot, ".agents"), repoRoot),
  ].toSorted();
}

function isSupportedDocOrAgentPath(rel: string): boolean {
  if (!rel.endsWith(".md")) return false;
  if (!rel.includes("/") || rel.startsWith("docs/")) return true;
  return (
    rel.startsWith(".agents/rules/") ||
    rel.startsWith(".agents/skills/") ||
    rel === ".agents/AGENTS.md"
  );
}

function validateSingleFile(
  relFile: string,
  content: string,
  vendorSkills: Set<string>,
  repoRoot: string,
): Finding[] {
  if (relFile.startsWith(".agents/rules/")) {
    return validateRuleFile(relFile, content, repoRoot);
  }
  if (relFile.startsWith(".agents/skills/")) {
    const parts = relFile.split("/");
    const skillDirName = parts[2] ?? "";
    return validateSkillFile(relFile, content, {
      isVendor: vendorSkills.has(skillDirName),
      skillDirName,
      isMainSkillFile: parts[parts.length - 1] === "SKILL.md",
      repoRoot,
    });
  }
  if (relFile === ".agents/AGENTS.md") {
    return runLocalMarkdownChecks(content, content, relFile, repoRoot);
  }
  return validateDocFile(relFile, content, repoRoot);
}

/**
 * Runs unified validation across Engineering Docs (`*.md`, `docs/**`) and `.agents/` files.
 *
 * @param targetFiles - Optional explicit list of file paths to validate.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Object containing all `findings` and `scannedCount`.
 */
export function verifyDocs(
  targetFiles?: string[],
  repoRoot: string = process.cwd(),
): { findings: Finding[]; scannedCount: number } {
  const vendorSkills = loadVendorSkillNames(repoRoot);
  const filesToScan =
    targetFiles && targetFiles.length > 0
      ? targetFiles
          .map((file) => toRepoRelative(file, repoRoot))
          .filter(isSupportedDocOrAgentPath)
      : discoverDocsFiles(repoRoot);

  const findings: Finding[] = [];
  let scannedCount = 0;

  for (const relFile of filesToScan) {
    const absPath = resolve(repoRoot, relFile);
    if (!existsSync(absPath)) continue;

    scannedCount++;
    const content = readFileSync(absPath, "utf8");
    findings.push(
      ...validateSingleFile(relFile, content, vendorSkills, repoRoot),
    );
  }

  return { findings, scannedCount };
}

/**
 * CLI execution entrypoint for `bun scripts/verify-docs/verify-docs.ts`.
 *
 * @param args - Optional explicit file paths to validate.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Process exit code (`0` when clean, `1` when errors exist).
 */
export function runDocsCli(
  args: string[] = process.argv.slice(2),
  repoRoot: string = process.cwd(),
): number {
  const startTime = performance.now();
  const { findings, scannedCount } = verifyDocs(
    args.length > 0 ? args : undefined,
    repoRoot,
  );
  const elapsed = (performance.now() - startTime).toFixed(1);

  if (findings.length > 0) {
    console.error(
      `\n❌ Docs verification failed with ${findings.length} error(s) across ${scannedCount} file(s) in ${elapsed}ms:\n`,
    );
    for (const err of findings) {
      const loc = err.line ? `:${err.line}` : "";
      console.error(`  - ${err.file}${loc} [${err.rule}] ${err.message}`);
    }
    return 1;
  }

  console.log(
    `✅ Docs verification passed (${scannedCount} file(s) checked in ${elapsed}ms).`,
  );
  return 0;
}

if (import.meta.main) process.exit(runDocsCli());
