---
name: comments-review
description: Review open pull request comments against repository truth and settle actions for each thread. Use when reviewing PR comments, triaging reviewer feedback, or auditing unresolved PR threads.
---

# Review pull request comments

Read `CONTRIBUTING.md`, `CODING_STANDARDS.md`, `ARCHITECTURE.md`, and `GLOSSARY.md` before acting.

Audit open pull request review threads against repository truth and settle dispositions before making changes. Leave repository files, git state, and GitHub threads untouched during the review.

## Workflow

1. **Fetch open threads.** Following the loaded PR comment guide, query unresolved threads and top-level review summaries for the target PR or active branch PR. Read every comment and follow-up reply in each thread alongside commits pushed after the comment. Stop and report if zero threads are open.
2. **Research and verify.** Trace cited lines, callers, types, tests, and the loaded standards, architecture, and glossary docs, and verify technical or external claims against primary sources using [`../research/SKILL.md`](../research/SKILL.md). Classify each thread per the loaded PR comment guide.
3. **Present findings via grilling.** Frame open threads, options, and grounded recommendations using [`../grilling/SKILL.md`](../grilling/SKILL.md).
