set positional-arguments

# List available workflow recipes
default:
    @just --list

# Audit and clean local/remote branches and worktrees
branches-clean *args:
    @python3 scripts/workflow/branch-cleanup/branch_cleanup.py "$@"

# Configure recommended repo-local Git defaults
git-setup:
    git config fetch.prune true
    git config remote.pushDefault origin
    git config push.autoSetupRemote true
    git config rerere.enabled true
    git config rerere.autoupdate true

# Inspect, create, edit, close, or link GitHub issues
issue *args:
    @python3 scripts/workflow/issue-helper/issue_helper.py "$@"

# Run PR context, create, update, stack-ready, and wait workflows
pr *args:
    @python3 scripts/workflow/pull-request/pull_request.py "$@"

# List or reply to pull request review threads
pr-comments *args:
    @python3 scripts/workflow/pr-comments/pr_comments.py "$@"

# Update native issue status and project board status
project-status *args:
    @python3 scripts/workflow/project-status/project_status.py "$@"

# Validate an issue, prepare its branch/worktree, run setup, and update board status
ticket-start *args:
    @python3 scripts/workflow/ticket-start/ticket_start.py "$@"

# Run Python unit tests for workflow scripts
test-workflow:
    @for f in scripts/workflow/*/test_*.py; do python3 "$f" || exit 1; done
