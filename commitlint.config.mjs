// Keep header rules in sync with scripts/workflow/pr-title-validator/pr-title-validator.mjs
// Preferred scopes: api, cli, frontend, browser, core, db, lighthouse, site, deps, scripts, agents.
// Avoid ui, web, lh; omit scope for cross-cutting or root work.
const CLEAN_SCOPE_PATTERN = /^[a-z0-9-]+$/;

export default {
  extends: ["@commitlint/config-conventional"],
  plugins: [
    {
      rules: {
        /** @param {{ subject?: string | null }} parsed - Parsed commit header. */
        "no-issue-refs-in-subject": (parsed) => {
          const { subject } = parsed;
          if (subject == null || subject.length === 0) return [true];
          const hasIssueRef = /(?:^|\s|\()#\d+\b/.test(subject);
          return [
            !hasIssueRef,
            'Commit subject contains an issue reference ("#123"). Track issues in pull request descriptions instead of commit subjects.',
          ];
        },
        /** @param {{ scope?: string | null }} parsed - Parsed commit header. */
        "clean-scope-syntax": (parsed) => {
          const { scope } = parsed;
          if (scope == null || scope.length === 0) return [true];
          const isClean = CLEAN_SCOPE_PATTERN.test(scope);
          return [
            isClean,
            `Scope "${scope}" must be flat lowercase letters, numbers, or hyphens (no slashes, spaces, or comma-separated scopes).`,
          ];
        },
      },
    },
  ],
  rules: {
    "no-issue-refs-in-subject": [2, "always"],
    "clean-scope-syntax": [2, "always"],
    "header-max-length": [2, "always", 72],
    "type-enum": [
      2,
      "always",
      [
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
      ],
    ],
  },
};
