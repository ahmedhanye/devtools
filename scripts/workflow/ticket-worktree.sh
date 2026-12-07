#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat

usage() {
  printf '%s\n' "usage: $0 <issue-number> [--dry-run]" >&2
  exit 2
}

for bin in git gh jq bun; do
  command -v "$bin" >/dev/null 2>&1 || {
    printf 'missing required tool: %s\n' "$bin" >&2
    exit 1
  }
done

issue="${1:-}"
[[ "$issue" =~ ^[0-9]+$ ]] || usage
shift

dry_run=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) dry_run=1; shift ;;
    *) usage ;;
  esac
done

issue_json="$(gh issue view "$issue" --json number,title,state)"
issue_state="$(jq -r '.state' <<<"$issue_json")"
issue_title="$(jq -r '.title' <<<"$issue_json")"

if [[ "$issue_state" != "OPEN" ]]; then
  printf 'refusing: issue #%s is %s (%s)\n' "$issue" "$issue_state" "$issue_title" >&2
  exit 1
fi

open_blockers="$(gh api --paginate "repos/{owner}/{repo}/issues/${issue}/dependencies/blocked_by" \
  | jq -r '.[] | select(.state == "open") | "#\(.number) \(.title)"')"
if [[ -n "$open_blockers" ]]; then
  printf 'refusing: issue #%s has open blockers:\n%s\n' "$issue" "$open_blockers" >&2
  exit 1
fi

common_dir="$(git rev-parse --path-format=absolute --git-common-dir)"
main_checkout="$(dirname "$common_dir")"
repo_name="$(basename "$main_checkout")"

if [[ -n "$(git -C "$main_checkout" status --short)" ]]; then
  printf 'refusing: main checkout has uncommitted changes: %s\n' "$main_checkout" >&2
  exit 1
fi

main_branch="$(git -C "$main_checkout" symbolic-ref --quiet --short HEAD || true)"
if [[ "$main_branch" != "main" ]]; then
  printf 'refusing: main checkout is on %s, not main: %s\n' "${main_branch:-detached HEAD}" "$main_checkout" >&2
  exit 1
fi

dev_list="$(gh issue develop "$issue" --list)"
existing_branch="$(printf '%s\n' "$dev_list" | cut -f1 | head -n 1)"

if [[ "$dry_run" -eq 1 ]]; then
  printf '[dry-run] issue #%s (%s)\n' "$issue" "$issue_title"
  printf '[dry-run] gh issue edit %s --add-assignee @me\n' "$issue"
  printf '[dry-run] git fetch origin main && git -C %q pull --ff-only origin main\n' "$main_checkout"
  if [[ -z "$existing_branch" ]]; then
    printf '[dry-run] gh issue develop %s --base main\n' "$issue"
    printf '[dry-run] target worktree: %s/worktrees/%s/<linked-branch>\n' "$HOME" "$repo_name"
  else
    printf '[dry-run] reuse linked branch: %s\n' "$existing_branch"
    printf '[dry-run] target worktree: %s/worktrees/%s/%s\n' "$HOME" "$repo_name" "$existing_branch"
  fi
  exit 0
fi

gh issue edit "$issue" --add-assignee @me
git fetch origin main
git -C "$main_checkout" pull --ff-only origin main

if [[ -z "$existing_branch" ]]; then
  gh issue develop "$issue" --base main
fi

git fetch origin
dev_list="$(gh issue develop "$issue" --list)"
branch="$(printf '%s\n' "$dev_list" | cut -f1 | head -n 1)"
if [[ -z "$branch" ]]; then
  printf 'failed to resolve linked branch for issue #%s\n' "$issue" >&2
  exit 1
fi

existing_wt=""
cur_wt=""
while IFS= read -r line || [[ -n "$line" ]]; do
  if [[ -z "$line" ]]; then
    cur_wt=""
  elif [[ "$line" == worktree\ * ]]; then
    cur_wt="${line#worktree }"
  elif [[ "$line" == "branch refs/heads/${branch}" ]]; then
    existing_wt="$cur_wt"
    break
  fi
done < <(git worktree list --porcelain; printf '\n')

if [[ -n "$existing_wt" ]]; then
  printf 'Installing dependencies in reused worktree: %s\n' "$existing_wt"
  (cd "$existing_wt" && bun install)
  printf 'Reusing worktree: %s (branch: %s)\n' "$existing_wt" "$branch"
  exit 0
fi

worktree_path="${HOME}/worktrees/${repo_name}/${branch}"
mkdir -p "$(dirname "$worktree_path")"
git worktree add "$worktree_path" "$branch"
(cd "$worktree_path" && bun install)
printf 'Ready worktree: %s (branch: %s)\n' "$worktree_path" "$branch"
