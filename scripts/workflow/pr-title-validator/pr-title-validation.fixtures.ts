export interface TitleFixture {
  name: string;
  title: string;
  prNumber?: number;
  author?: string;
  valid: boolean;
  commitlint?: boolean;
  errorIncludes?: string;
}

export const FIXTURES: TitleFixture[] = [
  // Valid and invalid types
  {
    name: "valid feat with scope",
    title: "feat(cli): add lighthouse audit command",
    valid: true,
  },
  {
    name: "valid fix without scope",
    title: "fix: handle empty config gracefully",
    valid: true,
  },
  {
    name: "invalid unknown type",
    title: "feature(cli): add flag",
    valid: false,
  },
  {
    name: "invalid uppercase type",
    title: "Feat(cli): add flag",
    valid: false,
  },

  // Flat lowercase kebab-case scopes only (no aliases, no repo ban, no slash sub-scopes)
  {
    name: "rejects slash sub-scope",
    title: "refactor(lighthouse/runner): extract ports",
    valid: false,
  },
  {
    name: "rejects alias prefix slash sub-scope",
    title: "feat(ui/button): add icon",
    valid: false,
  },
  {
    name: "invalid empty scope",
    title: "chore(): remove dead code",
    valid: false,
    // conventional-commits-parser sets scope: null for empty "()"
    commitlint: true,
  },
  {
    name: "allows repo scope syntactically",
    title: "chore(repo): update root config",
    valid: true,
  },
  {
    name: "allows ui scope syntactically",
    title: "fix(ui): fix button alignment",
    valid: true,
  },
  {
    name: "allows web scope syntactically",
    title: "fix(web): fix header spacing",
    valid: true,
  },
  {
    name: "allows lh scope syntactically",
    title: "fix(lh): retry transient timeout",
    valid: true,
  },
  {
    name: "invalid comma-separated scope",
    title: "chore(api,cli): align schemas",
    valid: false,
  },
  {
    name: "invalid uppercase scope",
    title: "chore(CLI): tidy output",
    valid: false,
  },
  {
    name: "allows prototype property name as scope",
    title: "chore(constructor): test",
    valid: true,
  },

  // Empty, whitespace-only, and double-spaced subjects
  {
    name: "rejects empty subject after colon-space",
    title: "chore: ",
    valid: false,
    errorIncludes: "must not be empty",
  },
  {
    name: "rejects whitespace-only subject",
    title: "chore:    ",
    valid: false,
    errorIncludes: "must not be empty",
  },
  {
    name: "rejects double-spaced capitalized subject",
    title: "chore:  Test",
    valid: false,
    errorIncludes: "leading whitespace",
    // @commitlint/cli >=21.3.0 rejects leading whitespace before capitalized subject via subject-case
    commitlint: false,
  },
  {
    name: "rejects double-spaced lowercase subject",
    title: "chore:  test",
    valid: false,
    errorIncludes: "leading whitespace",
    // @commitlint/config-conventional does not reject leading whitespace in subject
    commitlint: true,
  },

  // Unicode uppercase and titlecase subjects
  {
    name: "rejects ASCII uppercase subject start",
    title: "chore: Update readme",
    valid: false,
  },
  {
    name: "rejects Unicode uppercase subject start",
    title: "chore: Über fast cache",
    valid: false,
  },
  {
    name: "rejects Unicode titlecase subject start",
    title: "chore: ǅump over check",
    valid: false,
    // @commitlint/config-conventional subject-case does not catch Unicode Lt
    commitlint: true,
  },

  // Trailing period vs ellipsis
  {
    name: "rejects trailing period",
    title: "fix: handle missing config.",
    valid: false,
  },
  {
    name: "allows trailing ellipsis",
    title: "feat: stream progress output...",
    valid: true,
  },

  // Issue references
  {
    name: "rejects issue ref after space",
    title: "fix: resolve timeout #123",
    valid: false,
  },
  {
    name: "rejects issue ref at start",
    title: "fix: #123 resolve timeout",
    valid: false,
  },
  {
    name: "rejects issue ref in parentheses",
    title: "fix: resolve timeout (#123)",
    valid: false,
  },

  // Breaking changes
  {
    name: "allows breaking change with bang",
    title: "feat(cli)!: remove legacy --output flag",
    valid: true,
  },

  // GitHub UI Revert vs Conventional Commit revert
  {
    name: "rejects GitHub UI quoted Revert format",
    title: 'Revert "feat(cli): add flag"',
    valid: false,
    // commitlint defaultIgnores skips GitHub's Revert "..." format on local commits
    commitlint: true,
  },
  {
    name: "allows Conventional Commit revert format",
    title: "revert: undo legacy --output flag removal",
    valid: true,
  },

  // Dependabot length exemption (format still enforced)
  {
    name: "exempts dependabot[bot] from max length",
    title: `chore(deps): bump the dependencies group across 1 directory with ${"a".repeat(20)}`,
    prNumber: 184,
    author: "dependabot[bot]",
    valid: true,
    commitlint: false,
  },
  {
    name: "still rejects invalid format for dependabot[bot]",
    title: "Bump dependencies across 1 directory",
    prNumber: 184,
    author: "dependabot[bot]",
    valid: false,
  },
  {
    name: "still rejects slash sub-scope for dependabot[bot]",
    title: "chore(deps/npm): bump react dependencies",
    prNumber: 184,
    author: "dependabot[bot]",
    valid: false,
  },
  {
    name: "does not exempt non-dependabot author from max length",
    title: `chore: ${"a".repeat(60)}`,
    prNumber: 184,
    author: "octocat",
    valid: false,
    commitlint: true,
  },

  // Dynamic length math across PR #999 (65), #1000 (64), #10000 (63)
  {
    name: "PR #999 allows 65 chars",
    title: `chore: ${"a".repeat(58)}`,
    prNumber: 999,
    valid: true,
  },
  {
    name: "PR #999 rejects 66 chars",
    title: `chore: ${"a".repeat(59)}`,
    prNumber: 999,
    valid: false,
    commitlint: true,
  },
  {
    name: "PR #1000 allows 64 chars",
    title: `chore: ${"a".repeat(57)}`,
    prNumber: 1000,
    valid: true,
  },
  {
    name: "PR #1000 rejects 65 chars",
    title: `chore: ${"a".repeat(58)}`,
    prNumber: 1000,
    valid: false,
    commitlint: true,
  },
  {
    name: "PR #10000 allows 63 chars",
    title: `chore: ${"a".repeat(56)}`,
    prNumber: 10000,
    valid: true,
  },
  {
    name: "PR #10000 rejects 64 chars",
    title: `chore: ${"a".repeat(57)}`,
    prNumber: 10000,
    valid: false,
    commitlint: true,
  },
];
