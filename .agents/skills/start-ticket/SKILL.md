---
name: start-ticket
description: Claim a ticket, prepare its linked branch from main, and update status following repository conventions. Use when starting work on a ticket or issue.
---

> [!IMPORTANT]
> Read `CONTRIBUTING.md` and follow every relevant linked guide inside it before acting. Halt and ask the user if `CONTRIBUTING.md` is missing.

In parallel with reading the guides, inspect working tree status, the target issue's state, details, and blockers, any existing linked branches, and any parent issue. Once the working tree is clean and the issue is open and unblocked, update the default branch, check out an existing linked branch or create a new one, and update issue assignment and tracker status directly per the repository's issue and branch guides without asking for confirmation.

Never discard, stash, or revert uncommitted changes to clean the tree; stop and report if the working tree is dirty, the issue is missing, closed, or blocked, or any branch or tracker update fails.
