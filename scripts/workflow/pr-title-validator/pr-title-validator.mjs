import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Allowed lowercase Conventional Commits types for PR titles.
 */
export const ALLOWED_TYPES = new Set([
  "feat",
  "fix",
  "perf",
  "revert",
  "docs",
  "style",
  "refactor",
  "test",
  "build",
  "ci",
  "chore",
]);

const HEADER_REGEX = /^([a-zA-Z]+)(?:\(([^)]*)\))?(!)?:(?: (.*))?$/;
const CLEAN_SCOPE_REGEX = /^[a-z0-9-]+$/;
const ISSUE_REF_REGEX = /(?:^|\s|\()#\d+\b/;
const UPPER_START_REGEX = /^[\p{Lu}\p{Lt}]/u;

const DEFAULT_CLI_IO = {
  /** @param {string} msg - Message to log. */
  log: (msg) => {
    console.log(msg);
  },
  /** @param {string} msg - Error message to log. */
  error: (msg) => {
    console.error(msg);
  },
  /** @param {number} code - Exit code. */
  exit: (code) => process.exit(code),
};

/**
 * Validates a PR title header against Conventional Commits and repository rules.
 *
 * @param {string} rawTitle - Candidate PR title.
 * @param {{ prNumber?: number; author?: string }} [options] - Optional PR number and author login.
 * @returns {object} Validation result containing `valid`, `type`, `length`, `maxLength`, `isDependabot`, and `errors`.
 */
export function validatePrTitleHeader(rawTitle, options = {}) {
  const title = rawTitle.trim();
  const prNumber = options.prNumber ?? 0;
  const isDependabot = (options.author ?? "").trim() === "dependabot[bot]";
  const maxLength = prNumber > 0 ? 72 - ` (#${prNumber})`.length : 65;
  const errors = [];

  const match = HEADER_REGEX.exec(title);
  if (!match) {
    errors.push(
      `PR title "${title}" must follow Conventional Commits ("<type>[optional scope][!]: <subject>").`,
    );
    return {
      valid: false,
      type: "",
      length: title.length,
      maxLength,
      isDependabot,
      errors,
    };
  }

  const [, type = "", , , subject = ""] = match;
  if (type !== type.toLowerCase() || !ALLOWED_TYPES.has(type)) {
    errors.push(
      `PR title type "${type}" must be lowercase and one of: ${[...ALLOWED_TYPES].join(", ")}.`,
    );
  }

  const rawScope = match.at(2);
  if (rawScope !== undefined) {
    if (rawScope.length === 0) {
      errors.push('PR title scope "()" must not be empty.');
    } else if (!CLEAN_SCOPE_REGEX.test(rawScope)) {
      errors.push(
        `Scope "${rawScope}" must be flat lowercase letters, numbers, or hyphens.`,
      );
    }
  }

  if (!subject.trim()) {
    errors.push("PR title subject must not be empty.");
  } else {
    if (/^\s/.test(subject)) {
      errors.push(
        'PR title subject must not start with leading whitespace after ": ".',
      );
    }
    if (subject.endsWith(".") && !subject.endsWith("...")) {
      errors.push("PR title subject must not end with a period.");
    }
    if (UPPER_START_REGEX.test(subject)) {
      errors.push(
        "PR title subject must not start with an uppercase letter (sentence/start/pascal/upper case).",
      );
    }
    if (ISSUE_REF_REGEX.test(subject)) {
      errors.push(
        'PR title subject must not contain an issue reference ("#123").',
      );
    }
  }

  if (!isDependabot && title.length > maxLength) {
    errors.push(
      `PR title is ${title.length} characters (max ${maxLength} so " (#${prNumber})" fits within 72 characters on main).`,
    );
  }

  return {
    valid: errors.length === 0,
    type,
    length: title.length,
    maxLength,
    isDependabot,
    errors,
  };
}

/**
 * Executes PR title validation in CLI mode when `isMain` is true.
 *
 * @param {boolean} isMain - Whether this module is the direct CLI entrypoint.
 * @param {Record<string, string | undefined>} [env] - Environment variables containing `PR_TITLE`, `PR_NUMBER`, `PR_AUTHOR`.
 * @param {{ log: (msg: string) => void; error: (msg: string) => void; exit: (code: number) => void }} [io] - Output and exit hooks.
 * @returns {number} Exit code (`0` on success or non-main import, `1` on validation failure).
 */
export function runPrTitleCli(isMain, env = process.env, io = DEFAULT_CLI_IO) {
  if (!isMain) return 0;

  const rawTitle = env.PR_TITLE ?? "";
  const title = rawTitle.trim();
  const rawPrNumber = env.PR_NUMBER ?? "";
  const prNumber = Number(rawPrNumber.length > 0 ? rawPrNumber : 0);
  const author = env.PR_AUTHOR ?? "";
  const result = validatePrTitleHeader(rawTitle, { prNumber, author });

  if (result.valid !== true) {
    for (const error of result.errors) {
      io.error(`::error::${error}`);
    }
    io.exit(1);
    return 1;
  }

  if (result.isDependabot === true && result.length > result.maxLength) {
    io.log(
      `PR title valid (${result.length} chars, length cap exempted for dependabot[bot]): ${title}`,
    );
  } else {
    io.log(
      `PR title valid (${result.length}/${result.maxLength} chars): ${title}`,
    );
  }
  return 0;
}

runPrTitleCli(
  typeof process.argv[1] === "string" &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href,
);
