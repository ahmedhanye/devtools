#!/usr/bin/env bun
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { YAML } from "bun";

/**
 * Documentation & Agent Governance Validator
 *
 * Enforces formatting, link integrity, portability, and boundary rules across:
 * - Root `*.md`, `docs/**\/*.md`, and `site/README.md` (Engineering Docs): code fences, machine paths, relative links and `#heading` anchors, orphan detection, unslop, no `.scratch/` or agent-harness leakage.
 * - `site/content/docs/**\/*.mdx` and `meta.json` (Product Docs): code fences, machine paths, internal `/docs/...` and relative links, `#heading` anchors, and `meta.json` completeness.
 * - `.agents/rules/*.md`: Antigravity frontmatter (`trigger`, `globs`/`glob`, `description`), unknown-key rejection, and local Markdown checks.
 * - `.agents/skills/<name>/SKILL.md` and skill references: frontmatter, directory name match, portability, and `skills-lock.json` vendor exemptions.
 * - `AGENTS.md`: local Markdown checks.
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
const MULTILINE_MARKDOWN_LINK_REGEX =
  /\[[^\]\n]*(?:\n[^\]\n]*)?\]\(([^)\n]+)\)/g;
const JSX_DOCS_HREF_REGEX = /\bhref=["'](\/docs[^"']*)["']/g;

const EXTERNAL_OR_PLACEHOLDER_PREFIXES = [
  "http://",
  "https://",
  "mailto:",
  "file://",
  "data:",
  "/path/to/",
  "path/to/",
] as const;

const HARNESS_TOOL_REGEX =
  /\b(?:invoke_subagent|write_file|edit_file|read_file|run_command|manage_task|manage_subagents|send_message|ArtifactMetadata|Call the Skill tool|Skill tool)\b/g;

const REPO_PATH_LEAKAGE_REGEX =
  /(?:^|[\s"'`([<])((?:docs|apps|packages|site)\/[a-zA-Z0-9_.*-]+)/g;

const HARDCODED_AGENTS_LINK_REGEX =
  /\[[^\]]*\.agents\/skills\/[^\]]*\]\([^)]+\)/g;

const REPO_WORKFLOW_SKILLS = new Set([
  "commit",
  "push",
  "pull-request",
  "pr-loop",
  "issues",
  "issue-to-plan",
]);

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
    const lineMatch = /line (\d+)/i.exec(errorMsg);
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
    const match = /^(\s*)(`{3,}|~{3,})/.exec(lines[i] ?? "");
    if (match?.[2] === undefined || match[2].length === 0) continue;

    const marker = match[2];
    if (!insideFence) {
      insideFence = true;
      fenceMarker = marker;
      openLine = i + 1;
    } else if (
      marker.length >= fenceMarker.length &&
      marker.startsWith(fenceMarker.slice(0, 1))
    ) {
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
    const fenceMatch = /^(\s*)(`{3,}|~{3,})/.exec(line);
    if (fenceMatch?.[2] !== undefined && fenceMatch[2].length > 0) {
      const marker = fenceMatch[2];
      if (!fenceMarker) {
        fenceMarker = marker;
      } else if (
        marker.length >= fenceMarker.length &&
        marker.startsWith(fenceMarker.slice(0, 1))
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

function shouldSkipExternalOrPlaceholder(rawTarget: string): boolean {
  if (rawTarget === "url" || rawTarget === "path") return true;
  return EXTERNAL_OR_PLACEHOLDER_PREFIXES.some((prefix) =>
    rawTarget.startsWith(prefix),
  );
}

function stripHtmlTags(input: string): string {
  let result = "";
  let depth = 0;

  for (const char of input) {
    if (char === "<") {
      depth += 1;
    } else if (char === ">") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0) {
      result += char;
    }
  }

  return result;
}

/**
 * Converts a Markdown/MDX heading into a GitHub/Fumadocs-compatible anchor slug.
 *
 * @param rawHeading - Raw ATX heading text without leading `#` markers.
 * @returns Lowercase heading slug (or explicit `[#custom-id]` when present).
 */
export function slugifyHeading(rawHeading: string): string {
  const customMatch = /\s*\[#([^\]]+)\]\s*$/.exec(rawHeading);
  if (customMatch?.[1] !== undefined && customMatch[1].length > 0) {
    return customMatch[1].trim().toLowerCase();
  }

  return stripHtmlTags(
    rawHeading.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/`/g, ""),
  )
    .replace(/\*\*|__|~~|\*/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/ /g, "-");
}

/**
 * Extracts all heading anchor slugs from a Markdown/MDX document, ignoring frontmatter and fenced code blocks.
 *
 * @param content - Raw Markdown or MDX file content.
 * @returns Set of unique heading slugs (including `-1`, `-2` suffixes for duplicates).
 */
export function extractHeadingSlugs(content: string): Set<string> {
  const fm = parseFrontmatter(content);
  const slugs = new Set<string>();
  const counts = new Map<string, number>();

  forEachNonFencedLine(fm.body, (line) => {
    const match = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (match?.[1] === undefined || match[1].length === 0) return;

    const base = slugifyHeading(match[1]);
    if (!base) return;

    const count = counts.get(base) ?? 0;
    slugs.add(count === 0 ? base : `${base}-${count}`);
    counts.set(base, count + 1);
  });

  return slugs;
}

function stripFencedCodeLines(content: string): string {
  const lines = content.split("\n");
  const masked = Array.from<string>({ length: lines.length }).fill("");
  forEachNonFencedLine(content, (line, lineNumber) => {
    masked[lineNumber - 1] = line;
  });
  return masked.join("\n");
}

function isPrecededByExamplePhrase(
  line: string,
  matchIndexInLine: number,
): boolean {
  const before = line.slice(0, matchIndexInLine);
  const lastClauseBreak = Math.max(
    before.lastIndexOf(". "),
    before.lastIndexOf("; "),
  );
  const clause =
    lastClauseBreak === -1 ? before : before.slice(lastClauseBreak + 2);
  return /\bfor example,/i.test(clause);
}

function isExampleOrCodeWrapped(
  maskedContent: string,
  match: RegExpExecArray,
): boolean {
  const idx = match.index;
  const before = idx > 0 ? maskedContent[idx - 1] : "";
  const after = maskedContent[idx + match[0].length] ?? "";
  if (before === "`" && after === "`") return true;

  const lineStart = maskedContent.lastIndexOf("\n", idx) + 1;
  const lineEndIdx = maskedContent.indexOf("\n", idx + match[0].length);
  const snippet = maskedContent.slice(
    lineStart,
    lineEndIdx === -1 ? maskedContent.length : lineEndIdx,
  );
  return isPrecededByExamplePhrase(snippet, idx - lineStart);
}

function forEachNonFencedMarkdownLink(
  content: string,
  visitor: (link: { rawTarget: string; lineNumber: number }) => void,
): void {
  const maskedContent = stripFencedCodeLines(content);
  for (const match of maskedContent.matchAll(MULTILINE_MARKDOWN_LINK_REGEX)) {
    if (isExampleOrCodeWrapped(maskedContent, match)) continue;
    const rawTarget = match[1]
      ?.trim()
      .split(/\s+["']/)[0]
      ?.trim();
    if (rawTarget === undefined || rawTarget.length === 0) continue;

    let lineNumber = 1;
    for (let i = 0; i < match.index; i++) {
      if (maskedContent[i] === "\n") lineNumber++;
    }
    visitor({ rawTarget, lineNumber });
  }
}

function isLineRangeAnchor(fragment: string): boolean {
  return /^L\d+(?:-L?\d+)?$/.test(fragment);
}

function decodeAnchor(fragment: string): string {
  try {
    return decodeURIComponent(fragment).toLowerCase();
  } catch {
    return fragment.toLowerCase();
  }
}

function getFileHeadingSlugs(
  absPath: string,
  slugCache: Map<string, Set<string>>,
): Set<string> {
  const cached = slugCache.get(absPath);
  if (cached) return cached;
  const slugs = extractHeadingSlugs(readFileSync(absPath, "utf8"));
  slugCache.set(absPath, slugs);
  return slugs;
}

function validateAnchorAgainstFile(
  absPath: string,
  fragment: string,
  rawTarget: string,
  filePath: string,
  lineNumber: number,
  slugCache: Map<string, Set<string>>,
): Finding | null {
  if (!fragment || isLineRangeAnchor(fragment)) return null;
  const decoded = decodeAnchor(fragment);
  const slugs = getFileHeadingSlugs(absPath, slugCache);
  if (slugs.has(decoded)) return null;

  return {
    file: filePath,
    line: lineNumber,
    rule: "markdown/broken-anchor",
    message: `Markdown link "${rawTarget}" references missing heading anchor "#${fragment}"`,
    severity: "error",
  };
}

type LinkTargetContext = {
  absSource: string;
  fileDir: string;
  slugCache: Map<string, Set<string>>;
};

function scanMarkdownTargets(
  content: string,
  filePath: string,
  repoRoot: string,
  onTarget: (
    rawTarget: string,
    lineNumber: number,
    ctx: LinkTargetContext,
  ) => Finding | null,
): Finding[] {
  const findings: Finding[] = [];
  const absSource = resolve(repoRoot, filePath);
  const ctx: LinkTargetContext = {
    absSource,
    fileDir: dirname(absSource),
    slugCache: new Map<string, Set<string>>([
      [absSource, extractHeadingSlugs(content)],
    ]),
  };

  forEachNonFencedMarkdownLink(content, ({ rawTarget, lineNumber }) => {
    const finding = onTarget(rawTarget, lineNumber, ctx);
    if (finding) findings.push(finding);
  });

  return findings;
}

function validateStandardMarkdownTarget(
  rawTarget: string,
  filePath: string,
  lineNumber: number,
  repoRoot: string,
  ctx: LinkTargetContext,
): Finding | null {
  if (
    shouldSkipExternalOrPlaceholder(rawTarget) ||
    rawTarget.startsWith("/docs/")
  ) {
    return null;
  }

  if (rawTarget.startsWith("#")) {
    return validateAnchorAgainstFile(
      ctx.absSource,
      rawTarget.slice(1),
      rawTarget,
      filePath,
      lineNumber,
      ctx.slugCache,
    );
  }

  const [pathPart = "", fragment = ""] = rawTarget.split("#");
  const cleanTarget = pathPart.split("?")[0] ?? "";
  if (!cleanTarget) return null;

  const resolvedPath = cleanTarget.startsWith("/")
    ? join(repoRoot, cleanTarget)
    : resolve(ctx.fileDir, cleanTarget);

  if (!existsSync(resolvedPath)) {
    return {
      file: filePath,
      line: lineNumber,
      rule: "markdown/broken-link",
      message: `Relative markdown link "${rawTarget}" points to non-existent path "${toRepoRelative(resolvedPath, repoRoot)}"`,
      severity: "error",
    };
  }

  if (resolvedPath.endsWith(".md") || resolvedPath.endsWith(".mdx")) {
    return validateAnchorAgainstFile(
      resolvedPath,
      fragment,
      rawTarget,
      filePath,
      lineNumber,
      ctx.slugCache,
    );
  }

  return null;
}

/**
 * Validates that local relative Markdown links and `#heading` anchors resolve to existing files and headings.
 *
 * @param content - Markdown body content to scan.
 * @param filePath - Repository-relative path of the Markdown file being checked.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of broken-link and broken-anchor findings.
 */
export function checkMarkdownLinks(
  content: string,
  filePath: string,
  repoRoot: string = process.cwd(),
): Finding[] {
  return scanMarkdownTargets(
    content,
    filePath,
    repoRoot,
    (rawTarget, lineNumber, ctx) =>
      validateStandardMarkdownTarget(
        rawTarget,
        filePath,
        lineNumber,
        repoRoot,
        ctx,
      ),
  );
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

  forEachNonFencedLine(content, (line, lineNumber) => {
    if (line.includes("—")) {
      findings.push({
        file: filePath,
        line: lineNumber,
        rule: "unslop/no-em-dash",
        message:
          "Found prohibited em dash ('—'). Use periods or commas per .agents/skills/unslop.",
        severity: "error",
      });
    }
    if (line.includes("–")) {
      findings.push({
        file: filePath,
        line: lineNumber,
        rule: "unslop/no-en-dash",
        message:
          "Found prohibited en dash ('–'). Use 'to', commas, or hyphens per .agents/skills/unslop.",
        severity: "error",
      });
    }
  });

  return findings;
}

function collectNonFencedRegexFindings(
  content: string,
  filePath: string,
  specs: ReadonlyArray<{
    regex: RegExp;
    rule: string;
    message: (match: RegExpExecArray) => string;
  }>,
): Finding[] {
  const findings: Finding[] = [];
  forEachNonFencedLine(content, (line, lineNumber) => {
    for (const spec of specs) {
      for (const match of line.matchAll(spec.regex)) {
        findings.push({
          file: filePath,
          line: lineNumber,
          rule: spec.rule,
          message: spec.message(match),
          severity: "error",
        });
      }
    }
  });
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
  return collectNonFencedRegexFindings(content, filePath, [
    {
      regex: HARNESS_TOOL_REGEX,
      rule: "skill/no-harness-tool-name",
      message: (match) =>
        `Found harness-specific tool reference "${match[0]}". Keep skill instructions agent-agnostic.`,
    },
  ]);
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

  const findings = collectNonFencedRegexFindings(content, filePath, [
    {
      regex: HARDCODED_AGENTS_LINK_REGEX,
      rule: "skill/no-hardcoded-agents-dir-link",
      message: (match) =>
        `Found hardcoded ".agents/skills/" in link display text "${match[0]}". Use relative sibling links without ".agents/skills/" in the label.`,
    },
  ]);

  if (skillDirName !== undefined && REPO_WORKFLOW_SKILLS.has(skillDirName)) {
    return findings;
  }

  forEachNonFencedLine(content, (line, lineNumber) => {
    for (const match of line.matchAll(REPO_PATH_LEAKAGE_REGEX)) {
      if (isPrecededByExamplePhrase(line, match.index)) continue;
      findings.push({
        file: filePath,
        line: lineNumber,
        rule: "skill/no-repo-path-leakage",
        message: `Found repo-specific path reference "${match[1]}". Keep general skills repository-agnostic.`,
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
  return collectNonFencedRegexFindings(
    content,
    filePath,
    DOCS_HARNESS_RULES.map((spec) => ({
      regex: spec.regex,
      rule: spec.rule,
      message: (match) => spec.message(match[0]),
    })),
  );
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
  if (fm.error !== undefined && fm.error.length > 0) {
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
    typeof data.description !== "string" ||
    data.description.trim().length < 10
  ) {
    return {
      file: filePath,
      line: 3,
      rule: `${prefix}/description-required`,
      message: `${label} frontmatter must define a 'description' string with at least 10 characters.`,
      severity: "error",
    };
  }
  if (prefix === "skill" && data.description.trim().length > 1024) {
    return {
      file: filePath,
      line: 3,
      rule: "skill/description-too-long",
      message:
        "SKILL.md frontmatter 'description' must be 1,024 characters or fewer.",
      severity: "error",
    };
  }
  return null;
}

const VALID_RULE_TRIGGERS = new Set([
  "always_on",
  "model_decision",
  "glob",
  "manual",
]);

const VALID_RULE_FRONTMATTER_KEYS = new Set([
  "trigger",
  "description",
  "globs",
  "glob",
]);

function validateRuleUnknownKeys(
  data: Record<string, unknown>,
  filePath: string,
): Finding[] {
  const findings: Finding[] = [];
  for (const key of Object.keys(data)) {
    if (!VALID_RULE_FRONTMATTER_KEYS.has(key)) {
      findings.push({
        file: filePath,
        line: 2,
        rule: "rule/unknown-frontmatter-key",
        message: `Unsupported rule frontmatter key '${key}'. Antigravity only supports trigger, description, and globs/glob.`,
        severity: "error",
      });
    }
  }
  return findings;
}

function validateRuleTriggerField(
  data: Record<string, unknown>,
  filePath: string,
): Finding | null {
  if (data.trigger === undefined) {
    return {
      file: filePath,
      line: 2,
      rule: "rule/trigger-required",
      message:
        "Rule frontmatter must define 'trigger' as one of: always_on, model_decision, glob, manual.",
      severity: "error",
    };
  }
  if (
    typeof data.trigger !== "string" ||
    !VALID_RULE_TRIGGERS.has(data.trigger)
  ) {
    return {
      file: filePath,
      line: 2,
      rule: "rule/trigger-invalid",
      message:
        "Rule 'trigger' must be one of: always_on, model_decision, glob, manual.",
      severity: "error",
    };
  }
  return null;
}

function validateRuleGlobsField(
  data: Record<string, unknown>,
  filePath: string,
): Finding | null {
  const globsValue = data.globs ?? data.glob;
  if (globsValue === undefined) {
    return {
      file: filePath,
      line: 3,
      rule: "rule/globs-required",
      message:
        "Rule with 'trigger: glob' must define 'globs' (or 'glob') as a comma-separated pattern string.",
      severity: "error",
    };
  }
  if (Array.isArray(globsValue)) {
    return {
      file: filePath,
      line: 3,
      rule: "rule/globs-must-be-string",
      message:
        "Rule 'globs' must be a comma-separated string, not a YAML array.",
      severity: "error",
    };
  }
  if (typeof globsValue !== "string" || !globsValue.trim()) {
    return {
      file: filePath,
      line: 3,
      rule: "rule/globs-invalid",
      message:
        "Rule 'globs' must be a non-empty comma-separated pattern string.",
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
    ...checkUnslop(bodyForLinks, filePath),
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
  const findings: Finding[] = [...validateRuleUnknownKeys(data, filePath)];

  const triggerError = validateRuleTriggerField(data, filePath);
  if (triggerError) findings.push(triggerError);

  if (data.trigger === "glob") {
    const globsError = validateRuleGlobsField(data, filePath);
    if (globsError) findings.push(globsError);
  }

  if (data.trigger === "model_decision" || data.description !== undefined) {
    const descError = validateDescriptionField(data, filePath, "rule", "Rule");
    if (descError) findings.push(descError);
  }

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
  if (typeof data.name !== "string" || data.name.length === 0) {
    return {
      file: filePath,
      line: 2,
      rule: "skill/name-required",
      message: "SKILL.md frontmatter must provide a 'name' string.",
      severity: "error",
    };
  }
  if (
    !isVendor &&
    skillDirName !== undefined &&
    skillDirName.length > 0 &&
    data.name !== skillDirName
  ) {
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

  if (options.isMainSkillFile === true) {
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

    if (
      "disable-model-invocation" in data &&
      typeof data["disable-model-invocation"] !== "boolean"
    ) {
      findings.push({
        file: filePath,
        line: 4,
        rule: "skill/disable-model-invocation-invalid",
        message:
          "SKILL.md frontmatter 'disable-model-invocation' must be a boolean.",
        severity: "error",
      });
    }
  } else if (fm.exists && fm.error !== undefined && fm.error.length > 0) {
    findings.push({
      file: filePath,
      line: fm.errorLine ?? 1,
      rule: "skill/frontmatter-syntax",
      message: fm.error,
      severity: "error",
    });
  }

  if (!options.isVendor) {
    const body = fm.exists ? fm.body : content;
    findings.push(
      ...checkMarkdownLinks(body, filePath, repoRoot),
      ...checkUnslop(body, filePath),
      ...checkSkillPortability(body, filePath, options.skillDirName),
      ...checkSkillRepoPathLeakage(body, filePath, options.skillDirName),
    );
  }

  return findings;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

/**
 * Validates a non-vendor skill's Codex `agents/openai.yaml` manifest for existence, syntax,
 * required interface metadata, and invocation-mode parity with `SKILL.md`.
 *
 * @param skillFilePath - Repository-relative path to the skill's `SKILL.md`.
 * @param frontmatterData - Parsed YAML frontmatter from `SKILL.md`.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of manifest validation findings.
 */
export function validateSkillOpenAiManifest(
  skillFilePath: string,
  frontmatterData: Record<string, unknown>,
  repoRoot: string = process.cwd(),
): Finding[] {
  const manifestAbs = join(
    dirname(resolve(repoRoot, skillFilePath)),
    "agents",
    "openai.yaml",
  );
  const manifestRel = toRepoRelative(manifestAbs, repoRoot);

  if (!existsSync(manifestAbs)) {
    return [
      {
        file: manifestRel,
        line: 1,
        rule: "skill/openai-manifest-missing",
        message: `Non-vendor skill '${skillFilePath}' is missing Codex manifest '${manifestRel}'.`,
        severity: "error",
      },
    ];
  }

  let parsed: unknown;
  try {
    parsed = YAML.parse(readFileSync(manifestAbs, "utf8"));
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return [
      {
        file: manifestRel,
        line: 1,
        rule: "skill/openai-manifest-syntax",
        message: `Invalid YAML in '${manifestRel}': ${errorMsg}`,
        severity: "error",
      },
    ];
  }

  const root = asRecord(parsed);
  if (!root) {
    return [
      {
        file: manifestRel,
        line: 1,
        rule: "skill/openai-manifest-syntax",
        message: `Codex manifest '${manifestRel}' must be a YAML mapping.`,
        severity: "error",
      },
    ];
  }

  const findings: Finding[] = [];
  const iface = asRecord(root.interface);
  const displayName = iface?.display_name;
  const shortDesc = iface?.short_description;
  if (
    typeof displayName !== "string" ||
    !displayName.trim() ||
    typeof shortDesc !== "string" ||
    !shortDesc.trim()
  ) {
    findings.push({
      file: manifestRel,
      line: 1,
      rule: "skill/openai-manifest-invalid",
      message:
        "Codex manifest must define non-empty string 'interface.display_name' and 'interface.short_description'.",
      severity: "error",
    });
  }

  const disableModelInvocation =
    frontmatterData["disable-model-invocation"] === true;
  const policy = asRecord(root.policy);
  const allowImplicit = policy?.allow_implicit_invocation;
  if (disableModelInvocation && allowImplicit !== false) {
    findings.push({
      file: manifestRel,
      line: 1,
      rule: "skill/openai-manifest-invocation-mismatch",
      message:
        "SKILL.md sets 'disable-model-invocation: true', so agents/openai.yaml must set 'policy.allow_implicit_invocation: false'.",
      severity: "error",
    });
  } else if (!disableModelInvocation && allowImplicit === false) {
    findings.push({
      file: manifestRel,
      line: 1,
      rule: "skill/openai-manifest-invocation-mismatch",
      message:
        "SKILL.md omits 'disable-model-invocation: true', so agents/openai.yaml must not set 'policy.allow_implicit_invocation: false'.",
      severity: "error",
    });
  }

  return findings;
}

const TS_SOURCE_PATH_REGEX =
  /(?:^|[\s"'`(])((?:apps|packages|site|scripts)\/[a-zA-Z0-9_./-]+\.(?:[mc]?ts|tsx))/g;
const TS_FENCE_OPEN_REGEX = /^(\s*)(`{3,}|~{3,})\s*(ts|typescript)\b/i;
const FENCE_ANY_OPEN_REGEX = /^(\s*)(`{3,}|~{3,})/;
const EXPORTED_DECL_REGEX =
  /export\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]*>)?\s*\(|export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:<[^>]*>)?\s*\(/g;

function findMatchingParen(source: string, openIndex: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i] ?? "";
    if (quote !== null) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isTypeLiteralBrace(source: string, braceIndex: number): boolean {
  let prev = braceIndex - 1;
  while (prev >= 0 && /\s/.test(source[prev] ?? "")) prev--;
  const prevCh = source[prev] ?? "";
  if (prevCh === ":" || prevCh === "|" || prevCh === "&" || prevCh === "?") {
    return true;
  }
  return prevCh === ">" && source[prev - 1] === "=";
}

function readReturnTypeAnnotation(
  source: string,
  afterCloseParen: number,
  isArrow: boolean,
): string | null {
  let idx = afterCloseParen;
  while (idx < source.length && /\s/.test(source[idx] ?? "")) idx++;
  if (source[idx] !== ":") return null;
  idx++;

  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  const start = idx;

  while (idx < source.length) {
    const ch = source[idx] ?? "";
    const next = source[idx + 1] ?? "";
    if (ch === "<") angle++;
    else if (ch === ">" && source[idx - 1] !== "=")
      angle = Math.max(0, angle - 1);
    else if (ch === "(") paren++;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);
    else if (ch === "{") {
      if (
        !isArrow &&
        angle === 0 &&
        paren === 0 &&
        bracket === 0 &&
        brace === 0 &&
        !isTypeLiteralBrace(source, idx)
      ) {
        return source.slice(start, idx).trim();
      }
      brace++;
    } else if (ch === "}") brace = Math.max(0, brace - 1);
    else if (
      isArrow &&
      ch === "=" &&
      next === ">" &&
      angle === 0 &&
      paren === 0 &&
      bracket === 0 &&
      brace === 0
    ) {
      return source.slice(start, idx).trim();
    } else if (
      !isArrow &&
      ch === ";" &&
      angle === 0 &&
      paren === 0 &&
      bracket === 0 &&
      brace === 0
    ) {
      return source.slice(start, idx).trim();
    }
    idx++;
  }
  return null;
}

function normalizeTsType(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/\s*([<>(),:|&;{}])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}

function extractExportedReturnTypes(
  source: string,
): Map<string, { returnType: string; lineOffset: number }> {
  const result = new Map<string, { returnType: string; lineOffset: number }>();
  for (const match of source.matchAll(EXPORTED_DECL_REGEX)) {
    const fnName = match[1];
    const constName = match[2];
    const name = fnName ?? constName;
    if (name === undefined || name.length === 0) continue;

    const openParen = match.index + match[0].length - 1;
    const closeParen = findMatchingParen(source, openParen);
    if (closeParen === -1) continue;

    const returnType = readReturnTypeAnnotation(
      source,
      closeParen + 1,
      constName !== undefined,
    );
    if (returnType === null || returnType.length === 0) continue;

    let lineOffset = 0;
    for (let i = 0; i < match.index; i++) {
      if (source[i] === "\n") lineOffset++;
    }
    if (!result.has(name)) {
      result.set(name, { returnType, lineOffset });
    }
  }
  return result;
}

function isPathWithinRepo(candidatePath: string, repoRoot: string): boolean {
  if (isAbsolute(candidatePath)) return false;
  const resolvedRoot = resolve(repoRoot);
  const resolvedTarget = resolve(resolvedRoot, candidatePath);
  const rel = relative(resolvedRoot, resolvedTarget);
  return (
    rel.length > 0 &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

function resolveDocBlockSourceFile(
  lines: string[],
  openLineIndex: number,
  blockLines: string[],
  repoRoot: string,
): string | null {
  const firstNonEmpty = blockLines.find((line) => line.trim().length > 0);
  if (firstNonEmpty !== undefined) {
    const headerMatch = /^\s*\/\/\s*([a-zA-Z0-9_./-]+\.(?:[mc]?ts|tsx))\b/.exec(
      firstNonEmpty,
    );
    const headerPath = headerMatch?.[1];
    if (
      headerPath !== undefined &&
      isPathWithinRepo(headerPath, repoRoot) &&
      existsSync(resolve(repoRoot, headerPath))
    ) {
      return headerPath;
    }
  }

  const candidates = new Set<string>();
  const minLine = Math.max(0, openLineIndex - 6);
  for (let i = openLineIndex - 1; i >= minLine; i--) {
    const line = lines[i] ?? "";
    if (/^#{1,6}\s/.test(line) || FENCE_ANY_OPEN_REGEX.test(line)) break;
    for (const match of line.matchAll(TS_SOURCE_PATH_REGEX)) {
      const rel = match[1];
      if (
        rel !== undefined &&
        isPathWithinRepo(rel, repoRoot) &&
        existsSync(resolve(repoRoot, rel))
      ) {
        candidates.add(rel);
      }
    }
  }
  if (candidates.size !== 1) return null;
  return candidates.values().next().value ?? null;
}

/**
 * Verifies explicitly annotated exported TS function and arrow-const return types in
 * fenced `ts`/`typescript` blocks against their referenced live source file.
 *
 * Skips blocks without a single unambiguous existing repo-relative source file reference
 * (leading `// path` comment or prose within 6 lines above) and skips declarations
 * without an explicit return type annotation in source.
 *
 * @param content - Raw Markdown content to scan.
 * @param filePath - Repository-relative path of the Markdown file being checked.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of return-type drift findings.
 */
export function checkDocumentedTsSignatures(
  content: string,
  filePath: string,
  repoRoot: string = process.cwd(),
): Finding[] {
  const lines = content.split("\n");
  const findings: Finding[] = [];
  const sourceCache = new Map<
    string,
    Map<string, { returnType: string; lineOffset: number }>
  >();

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const tsMatch = TS_FENCE_OPEN_REGEX.exec(line);
    if (tsMatch?.[2] === undefined || tsMatch[2].length === 0) {
      const anyMatch = FENCE_ANY_OPEN_REGEX.exec(line);
      if (anyMatch?.[2] !== undefined && anyMatch[2].length > 0) {
        const marker = anyMatch[2];
        i++;
        while (i < lines.length) {
          const inner = (lines[i] ?? "").trimStart();
          i++;
          if (inner.startsWith(marker)) {
            break;
          }
        }
        continue;
      }
      i++;
      continue;
    }

    const marker = tsMatch[2];
    const openIndex = i;
    i++;
    const blockLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i] ?? "";
      const closeMatch = FENCE_ANY_OPEN_REGEX.exec(current);
      if (
        closeMatch?.[2] !== undefined &&
        closeMatch[2].length >= marker.length &&
        closeMatch[2].startsWith(marker.slice(0, 1))
      ) {
        i++;
        break;
      }
      blockLines.push(current);
      i++;
    }

    const sourceRel = resolveDocBlockSourceFile(
      lines,
      openIndex,
      blockLines,
      repoRoot,
    );
    if (sourceRel === null) continue;

    let liveExports = sourceCache.get(sourceRel);
    if (!liveExports) {
      liveExports = extractExportedReturnTypes(
        readFileSync(resolve(repoRoot, sourceRel), "utf8"),
      );
      sourceCache.set(sourceRel, liveExports);
    }

    const docExports = extractExportedReturnTypes(blockLines.join("\n"));
    for (const [symbol, docInfo] of docExports) {
      const liveInfo = liveExports.get(symbol);
      if (!liveInfo) continue;
      if (
        normalizeTsType(docInfo.returnType) !==
        normalizeTsType(liveInfo.returnType)
      ) {
        findings.push({
          file: filePath,
          line: openIndex + 2 + docInfo.lineOffset,
          rule: "docs/ts-return-type-drift",
          message: `Documented return type for "${symbol}" (${docInfo.returnType}) does not match "${sourceRel}" (${liveInfo.returnType}).`,
          severity: "error",
        });
      }
    }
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
    ...checkDocumentedTsSignatures(content, filePath, repoRoot),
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

function resolveProductDocsRoute(
  routePath: string,
  repoRoot: string,
): string | null {
  const docsRoot = join(repoRoot, "site/content/docs");
  const subPath = routePath.replace(/^\/docs\/?/, "").replace(/\/$/, "");
  const candidates = subPath
    ? [join(docsRoot, `${subPath}.mdx`), join(docsRoot, subPath, "index.mdx")]
    : [join(docsRoot, "index.mdx")];

  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function validateProductTarget(
  rawTarget: string,
  filePath: string,
  lineNumber: number,
  fileDir: string,
  absSource: string,
  repoRoot: string,
  slugCache: Map<string, Set<string>>,
): Finding | null {
  if (shouldSkipExternalOrPlaceholder(rawTarget)) return null;

  if (rawTarget.startsWith("#")) {
    return validateAnchorAgainstFile(
      absSource,
      rawTarget.slice(1),
      rawTarget,
      filePath,
      lineNumber,
      slugCache,
    );
  }

  const [pathPart = "", fragment = ""] = rawTarget.split("#");
  const cleanTarget = pathPart.split("?")[0] ?? "";
  if (!cleanTarget) return null;

  const resolvedPath =
    cleanTarget === "/docs" || cleanTarget.startsWith("/docs/")
      ? resolveProductDocsRoute(cleanTarget, repoRoot)
      : (() => {
          const localPath = cleanTarget.startsWith("/")
            ? join(repoRoot, cleanTarget)
            : resolve(fileDir, cleanTarget);
          return existsSync(localPath) ? localPath : null;
        })();

  if (resolvedPath === null || resolvedPath.length === 0) {
    return {
      file: filePath,
      line: lineNumber,
      rule: "product-docs/broken-link",
      message: `Product Docs link "${rawTarget}" does not resolve to an existing page or file.`,
      severity: "error",
    };
  }

  return resolvedPath.endsWith(".mdx") || resolvedPath.endsWith(".md")
    ? validateAnchorAgainstFile(
        resolvedPath,
        fragment,
        rawTarget,
        filePath,
        lineNumber,
        slugCache,
      )
    : null;
}

/**
 * Validates internal `/docs/...` links, relative links, and `#heading` anchors inside a Product Docs `.mdx` page.
 *
 * @param content - Raw MDX file content.
 * @param filePath - Repository-relative path to the `.mdx` file.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of broken-link and broken-anchor findings.
 */
export function checkProductDocLinks(
  content: string,
  filePath: string,
  repoRoot: string = process.cwd(),
): Finding[] {
  let sharedCtx: LinkTargetContext | null = null;
  const findings = scanMarkdownTargets(
    content,
    filePath,
    repoRoot,
    (rawTarget, lineNumber, ctx) => {
      sharedCtx = ctx;
      return validateProductTarget(
        rawTarget,
        filePath,
        lineNumber,
        ctx.fileDir,
        ctx.absSource,
        repoRoot,
        ctx.slugCache,
      );
    },
  );

  const absSource = resolve(repoRoot, filePath);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- sharedCtx is assigned inside scanMarkdownTargets callback
  const ctx: LinkTargetContext = sharedCtx ?? {
    absSource,
    fileDir: dirname(absSource),
    slugCache: new Map<string, Set<string>>([
      [absSource, extractHeadingSlugs(content)],
    ]),
  };

  forEachNonFencedLine(content, (line, lineNumber) => {
    for (const match of line.matchAll(JSX_DOCS_HREF_REGEX)) {
      const href = match[1];
      if (href === undefined || href.length === 0) continue;
      const err = validateProductTarget(
        href,
        filePath,
        lineNumber,
        ctx.fileDir,
        ctx.absSource,
        repoRoot,
        ctx.slugCache,
      );
      if (err) findings.push(err);
    }
  });

  return findings;
}

/**
 * Validates a Product Docs `.mdx` file (balanced code fences, machine paths, and internal/anchor links).
 *
 * @param filePath - Repository-relative path to the `.mdx` file.
 * @param content - Raw MDX file content.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of structural Product Docs findings.
 */
export function validateProductDocFile(
  filePath: string,
  content: string,
  repoRoot: string = process.cwd(),
): Finding[] {
  return [
    ...checkCodeFences(content, filePath),
    ...checkMachinePaths(content, filePath),
    ...checkProductDocLinks(content, filePath, repoRoot),
  ];
}

function isMetaSpecialEntry(entry: string): boolean {
  return (
    entry === "..." ||
    /^---.*---$/.test(entry) ||
    entry.startsWith("!") ||
    entry.startsWith("[") ||
    entry.startsWith("http://") ||
    entry.startsWith("https://")
  );
}

function collectMetaExpectedEntries(
  dir: string,
  prefix: string,
  skipRootIndex: boolean,
): string[] {
  const expected: string[] = [];
  const entries = readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    const relKey = prefix ? `${prefix}/${entry.name}` : entry.name;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (existsSync(join(fullPath, "meta.json"))) {
        expected.push(relKey);
      } else {
        expected.push(
          ...collectMetaExpectedEntries(fullPath, relKey, skipRootIndex),
        );
      }
    } else if (entry.name.endsWith(".mdx")) {
      const pageKey = relKey.slice(0, -4);
      if (!(skipRootIndex && pageKey === "index")) {
        expected.push(pageKey);
      }
    }
  }

  return expected;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

/**
 * Validates a Product Docs `meta.json` navigation manifest for JSON syntax, target existence, and page completeness.
 *
 * @param filePath - Repository-relative path to `meta.json`.
 * @param content - Raw JSON file content.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of `meta.json` validation findings.
 */
export function validateProductDocsMetaFile(
  filePath: string,
  content: string,
  repoRoot: string = process.cwd(),
): Finding[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [
      {
        file: filePath,
        line: 1,
        rule: "product-docs/invalid-meta-json",
        message: "Invalid JSON syntax in Product Docs meta.json.",
        severity: "error",
      },
    ];
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    ("pages" in parsed &&
      parsed.pages !== undefined &&
      !isStringArray(parsed.pages))
  ) {
    return [
      {
        file: filePath,
        line: 1,
        rule: "product-docs/invalid-meta-json",
        message:
          "Product Docs meta.json must be a JSON object with an optional string[] 'pages' field.",
        severity: "error",
      },
    ];
  }

  const pages =
    "pages" in parsed && isStringArray(parsed.pages) ? parsed.pages : [];
  const metaDir = dirname(resolve(repoRoot, filePath));
  const findings: Finding[] = [];
  const listed = new Set<string>();

  for (const entry of pages) {
    if (isMetaSpecialEntry(entry)) continue;
    listed.add(entry);
    const exists =
      existsSync(join(metaDir, `${entry}.mdx`)) ||
      existsSync(join(metaDir, entry, "index.mdx")) ||
      existsSync(join(metaDir, entry, "meta.json"));
    if (!exists) {
      findings.push({
        file: filePath,
        rule: "product-docs/meta-missing-target",
        message: `Navigation entry "${entry}" does not match any .mdx page or folder under "${toRepoRelative(metaDir, repoRoot)}".`,
        severity: "error",
      });
    }
  }

  const expected = collectMetaExpectedEntries(
    metaDir,
    "",
    filePath !== "site/content/docs/meta.json",
  );
  for (const pageKey of expected) {
    if (!listed.has(pageKey)) {
      findings.push({
        file: filePath,
        rule: "product-docs/meta-unlisted-page",
        message: `Product Docs page or folder "${pageKey}" is missing from meta.json 'pages'.`,
        severity: "error",
      });
    }
  }

  return findings;
}

/**
 * Flags Engineering Docs under `docs/**\/*.md` that are not reachable from any root `*.md` hub or parent guide.
 *
 * @param files - Repository-relative file paths discovered in the repository.
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Array of orphan-document findings.
 */
export function checkOrphanEngineeringDocs(
  files: string[],
  repoRoot: string = process.cwd(),
): Finding[] {
  const docsFiles = files.filter(
    (file) => file.startsWith("docs/") && file.endsWith(".md"),
  );
  const docsSet = new Set(docsFiles);
  const visited = new Set<string>();
  const queue = files.filter(
    (file) => !file.includes("/") && file.endsWith(".md"),
  );

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || current.length === 0) continue;
    const absCurrent = resolve(repoRoot, current);
    if (!existsSync(absCurrent)) continue;

    const sourceDir = dirname(absCurrent);
    const content = readFileSync(absCurrent, "utf8");
    forEachNonFencedMarkdownLink(content, ({ rawTarget }) => {
      if (
        shouldSkipExternalOrPlaceholder(rawTarget) ||
        rawTarget.startsWith("#") ||
        rawTarget.startsWith("/docs/")
      ) {
        return;
      }
      const clean = rawTarget.split("#")[0]?.split("?")[0] ?? "";
      if (!clean.endsWith(".md")) return;

      const targetAbs = clean.startsWith("/")
        ? join(repoRoot, clean)
        : resolve(sourceDir, clean);
      const targetRel = toRepoRelative(targetAbs, repoRoot);
      if (docsSet.has(targetRel) && !visited.has(targetRel)) {
        visited.add(targetRel);
        queue.push(targetRel);
      }
    });
  }

  return docsFiles
    .filter((file) => !visited.has(file))
    .map((file) => ({
      file,
      rule: "docs/orphan-document",
      message:
        "Engineering Doc is not linked from any root *.md hub or parent guide.",
      severity: "error" as const,
    }));
}

/**
 * Recursively collects all files matching `suffixes` under `dir` as repository-relative paths.
 *
 * @param dir - Absolute directory path to walk.
 * @param repoRoot - Repository root directory.
 * @param suffixes - Allowed filename suffixes (defaults to `[".md"]`).
 * @returns Array of repository-relative file paths.
 */
export function walkMarkdownFiles(
  dir: string,
  repoRoot: string,
  suffixes: readonly string[] = [".md"],
): string[] {
  const discovered: string[] = [];
  if (!existsSync(dir)) return discovered;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      discovered.push(...walkMarkdownFiles(fullPath, repoRoot, suffixes));
    } else if (suffixes.some((suffix) => entry.name.endsWith(suffix))) {
      discovered.push(toRepoRelative(fullPath, repoRoot));
    }
  }

  return discovered;
}

const GENERATED_ROOT_DOCS = new Set(["CHANGELOG.md"]);

/**
 * Discovers all Engineering Docs (`*.md`, `docs/**\/*.md`), Product Docs (`site/content/docs/**`), and `.agents/**\/*.md` files.
 *
 * @param repoRoot - Repository root directory. Defaults to `process.cwd()`.
 * @returns Sorted array of repository-relative documentation and governance paths.
 */
export function discoverDocsFiles(repoRoot: string = process.cwd()): string[] {
  const rootFiles = readdirSync(repoRoot, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".md") &&
        !GENERATED_ROOT_DOCS.has(entry.name),
    )
    .map((entry) => entry.name);

  const siteReadme = existsSync(join(repoRoot, "site/README.md"))
    ? ["site/README.md"]
    : [];

  return [
    ...rootFiles,
    ...siteReadme,
    ...walkMarkdownFiles(join(repoRoot, "docs"), repoRoot),
    ...walkMarkdownFiles(join(repoRoot, ".agents"), repoRoot),
    ...walkMarkdownFiles(join(repoRoot, "site/content/docs"), repoRoot, [
      ".mdx",
      "meta.json",
    ]),
  ].toSorted();
}

const SKILL_OPENAI_MANIFEST_RE =
  /^\.agents\/skills\/([^/]+)\/agents\/openai\.yaml$/;

function isSupportedDocOrAgentPath(rel: string): boolean {
  if (rel === "site/README.md") return true;
  if (SKILL_OPENAI_MANIFEST_RE.test(rel)) return true;
  if (
    rel.startsWith("site/content/docs/") &&
    (rel.endsWith(".mdx") ||
      rel === "site/content/docs/meta.json" ||
      rel.endsWith("/meta.json"))
  ) {
    return true;
  }
  if (!rel.endsWith(".md") || GENERATED_ROOT_DOCS.has(rel)) return false;
  if (!rel.includes("/") || rel.startsWith("docs/")) return true;
  return rel.startsWith(".agents/rules/") || rel.startsWith(".agents/skills/");
}

function validateSingleFile(
  relFile: string,
  content: string,
  vendorSkills: Set<string>,
  repoRoot: string,
): Finding[] {
  if (relFile.startsWith("site/content/docs/")) {
    return relFile.endsWith(".mdx")
      ? validateProductDocFile(relFile, content, repoRoot)
      : validateProductDocsMetaFile(relFile, content, repoRoot);
  }
  if (relFile.startsWith(".agents/rules/")) {
    return validateRuleFile(relFile, content, repoRoot);
  }
  const manifestMatch = SKILL_OPENAI_MANIFEST_RE.exec(relFile);
  if (manifestMatch) {
    const skillDirName = manifestMatch[1] ?? "";
    if (vendorSkills.has(skillDirName)) return [];
    const skillMdRel = `.agents/skills/${skillDirName}/SKILL.md`;
    const skillMdAbs = resolve(repoRoot, skillMdRel);
    if (!existsSync(skillMdAbs)) return [];
    const fm = parseFrontmatter(readFileSync(skillMdAbs, "utf8"));
    return validateSkillOpenAiManifest(skillMdRel, fm.data ?? {}, repoRoot);
  }
  if (relFile.startsWith(".agents/skills/")) {
    const parts = relFile.split("/");
    const skillDirName = parts[2] ?? "";
    const isVendor = vendorSkills.has(skillDirName);
    const isMainSkillFile = parts[parts.length - 1] === "SKILL.md";
    const skillFindings = validateSkillFile(relFile, content, {
      isVendor,
      skillDirName,
      isMainSkillFile,
      repoRoot,
    });
    if (!isVendor && isMainSkillFile) {
      const fm = parseFrontmatter(content);
      if (fm.exists && fm.data) {
        skillFindings.push(
          ...validateSkillOpenAiManifest(relFile, fm.data, repoRoot),
        );
      }
    }
    return skillFindings;
  }
  if (relFile === "AGENTS.md") {
    return runLocalMarkdownChecks(content, content, relFile, repoRoot);
  }
  return validateDocFile(relFile, content, repoRoot);
}

/**
 * Runs unified validation across Engineering Docs (`*.md`, `docs/**`), Product Docs (`site/content/docs/**`), and `.agents/` files.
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
  const isFullScan = !targetFiles || targetFiles.length === 0;
  const filesToScan = isFullScan
    ? discoverDocsFiles(repoRoot)
    : targetFiles
        .map((file) => toRepoRelative(file, repoRoot))
        .filter(isSupportedDocOrAgentPath);

  const findings: Finding[] = [];
  const fileSet = new Set(filesToScan);
  let scannedCount = 0;

  for (const relFile of filesToScan) {
    const manifestMatch = SKILL_OPENAI_MANIFEST_RE.exec(relFile);
    if (
      manifestMatch &&
      fileSet.has(`.agents/skills/${manifestMatch[1]}/SKILL.md`)
    ) {
      continue;
    }
    const absPath = resolve(repoRoot, relFile);
    if (!existsSync(absPath)) continue;

    scannedCount++;
    const content = readFileSync(absPath, "utf8");
    findings.push(
      ...validateSingleFile(relFile, content, vendorSkills, repoRoot),
    );
  }

  if (isFullScan) {
    findings.push(...checkOrphanEngineeringDocs(filesToScan, repoRoot));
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
      const loc =
        err.line !== undefined && err.line !== 0 ? `:${err.line}` : "";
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
