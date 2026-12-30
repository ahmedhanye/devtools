# Code comments and directives

Repository-specific rules for linter suppressions, fake test secret annotations, and tracked `TODO` markers. Oxlint enforces JSDoc tag syntax and `@ts-expect-error` rules ([`.oxlintrc.json`](../../.oxlintrc.json)); reserve TSDoc for non-obvious contracts only.

- **Linter suppressions.** Include the exact rule name and `-- <rationale>` on every `oxlint-disable*` directive (enforced by `devtools/oxlint-disable-format` in [`scripts/oxlint-plugins/devtools-hygiene.mjs`](../../scripts/oxlint-plugins/devtools-hygiene.mjs) and `unicorn/no-abusive-eslint-disable`):
  ```ts
  // oxlint-disable-next-line no-await-in-loop -- sequential waterfall probe order required
  ```
- **Fake test secrets.** Annotate intentional fake credentials strictly with `// gitleaks:allow` (or `# gitleaks:allow` in `#`-comment files), or list historical fixture paths in [`.gitleaks.toml`](../../.gitleaks.toml).
- **Tracked `TODO` / `FIXME`.** Scope every marker to a tracking issue (`// TODO(#123): ...`). When a workaround cannot be fixed in scope, open a tracking issue and replace any excuse comment with a tracked `TODO(#issue)` marker.
