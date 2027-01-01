# Security policy

Responsible disclosure channels, supported release lines, and triage timelines for reporting security vulnerabilities in DevTools.

## Supported versions

Only the latest active minor release line receives security updates and patches. Older versions and unreleased tags are not supported.

| Version | Supported |
| :------ | :-------- |
| `0.1.x` | Yes       |
| `< 0.1` | No        |

## Reporting a vulnerability

> [!CAUTION]
> Report security vulnerabilities confidentially through private channels. Do not open public issues, discussions, or pull requests for undisclosed vulnerabilities.

### Primary disclosure channel

Submit vulnerability reports through [GitHub Private Vulnerability Reporting](https://github.com/AhmedHanye/devtools/security/advisories/new).

If you cannot access the GitHub Advisory interface, contact repository maintainer [@AhmedHanye](https://github.com/AhmedHanye) directly via GitHub.

### Required report details

1. **Type of issue.** Vulnerability class (for example, command injection, path traversal, privilege escalation, or credential exposure).
2. **Affected components.** Impacted workspaces (listed in [README.md](README.md#workspaces)) or workflows.
3. **Environment.** Operating system, CPU architecture, and Bun version (`bun --version`).
4. **Proof of concept.** Step-by-step reproduction instructions or minimal code.
5. **Impact assessment.** Plausible attack scenarios and consequences.
6. **Suggested remediation.** Recommended fixes, mitigations, or patches if available.

## Triage SLA and disclosure process

- **48-hour triage SLA.** Maintainers acknowledge receipt and begin initial triage within 48 hours.
- **Assessment and fix.** Maintainers collaborate with the reporter in the private GitHub advisory workspace to evaluate impact, develop a fix, and prepare a release.
- **Coordinated disclosure.** Advisories and patches follow a 90-day Coordinated Vulnerability Disclosure timeline, or publish earlier by mutual agreement once patches ship.
- **Credit and attribution.** Reporters receive credit in the published GitHub Security Advisory and release notes unless they request anonymity.

## Release artifact verification

Release workflows publish `SHA256SUMS.txt` checksums, Sigstore SLSA build provenance attestations, and SPDX SBOM attestations for standalone release archives. Verify downloaded release archives using the built-in GitHub CLI attestation command and checksum file:

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
gh attestation verify devtools-linux-x64.tar.gz --repo AhmedHanye/devtools
```

## Automated security checks

| Control                | Local command / config                                                                                                                         | CI workflow and artifact                                                                                                                                                                           |
| :--------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dependency audits**  | `bun run audit`; `bunfig.toml` `minimumReleaseAge` (7 days)                                                                                    | [`.github/workflows/security.yml`](.github/workflows/security.yml): `actions/dependency-review-action` (PRs, denies copyleft licenses), weekly scheduled `bun run audit`, and Dependabot on `main` |
| **Secret detection**   | `bun run verify:secrets:staged` (`pre-commit`); `bun run verify:secrets` (`pre-push`)                                                          | [`.github/workflows/security.yml`](.github/workflows/security.yml): Gitleaks incremental PR/push scan and weekly full-history scan, uploaded as `gitleaks` SARIF                                   |
| **SAST (CodeQL)**      | N/A (CI-only)                                                                                                                                  | [`.github/workflows/security.yml`](.github/workflows/security.yml): CodeQL (`security-extended`) for `javascript-typescript`, uploaded as SARIF                                                    |
| **Security diff gate** | `bun run verify:security-diff`                                                                                                                 | [`.github/workflows/ci.yml`](.github/workflows/ci.yml): `fallow security --gate newly-reachable` across `apps/`, `packages/`, `site/`, and `scripts/`, uploaded as `fallow-security` SARIF         |
| **Workflow security**  | `bun run lint:workflows` (`actionlint`, `zizmor --offline --persona=pedantic`, `shellcheck`); `bun run verify:actions-lock` (`--verify-local`) | [`.github/workflows/workflow-linter.yml`](.github/workflows/workflow-linter.yml): `actionlint` + `shellcheck`, Zizmor pedantic SARIF, and online `gh actions-lock --verify`                        |

Keep GitHub native **Push Protection**, non-provider pattern scanning, and token validity checks enabled in repository Code Security settings.
