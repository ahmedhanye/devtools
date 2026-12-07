#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat

usage() {
  cat >&2 <<'EOF'
usage:
  pr-comments.sh list [pr-number]
  pr-comments.sh reply <pr-number> <comment-db-id> (--body <text> | --body-file <file>) [--allow-unpushed] [--dry-run]
EOF
  exit 2
}

for bin in git gh jq; do
  command -v "$bin" >/dev/null 2>&1 || {
    printf 'missing required tool: %s\n' "$bin" >&2
    exit 1
  }
done

cmd="${1:-}"
[[ -n "$cmd" ]] || usage
shift

case "$cmd" in
  list)
    pr="${1:-}"
    if [[ -n "$pr" ]]; then
      [[ "$pr" =~ ^[0-9]+$ ]] || usage
    else
      branch="$(git branch --show-current)"
      pr="$(gh pr list --head "$branch" --state open --json number --jq '.[0].number // empty')"
      if [[ -z "$pr" ]]; then
        printf 'no open pull request found for branch: %s\n' "$branch" >&2
        exit 1
      fi
    fi

    # shellcheck disable=SC2016
    threads_out="$(gh api graphql --paginate -F owner='{owner}' -F repo='{repo}' -F pr="$pr" -f query='
      query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) {
        repository(owner: $owner, name: $repo) {
          pullRequest(number: $pr) {
            reviewThreads(first: 100, after: $endCursor) {
              pageInfo { hasNextPage endCursor }
              nodes {
                isResolved path line originalLine
                comments(first: 50) {
                  pageInfo { hasNextPage }
                  nodes { databaseId author { login } body createdAt }
                }
              }
            }
          }
        }
      }' | jq -r --arg pr "$pr" '.data.repository.pullRequest.reviewThreads.nodes[]
        | select(.isResolved == false)
        | "Thread \(.path):\(.line // .originalLine // "file")\n" + (
            [.comments.nodes[] | "  [dbId=\(.databaseId)] @\(.author.login // "unknown") (\(.createdAt)):\n    \(.body | gsub("\n"; "\n    "))"]
            | join("\n")
          ) + (
            if .comments.pageInfo.hasNextPage then
              "\n  [WARNING] Thread truncated at 50 comments; inspect full thread via gh pr view \($pr) --comments or GraphQL comments pagination."
            else ""
            end
          )')"

    printf '=== PR #%s Unresolved Threads ===\n' "$pr"
    if [[ -n "$threads_out" ]]; then
      printf '%s\n' "$threads_out"
    else
      printf '(none)\n'
    fi

    reviews_out="$(gh pr view "$pr" --json reviews --jq '.reviews[]
      | select((.body | gsub("^\\s+|\\s+$"; "")) != "")
      | "[\(.state)] @\(.author.login // "unknown") (\(.submittedAt // "")):\n  \(.body | gsub("\n"; "\n  "))"')"

    if [[ -n "$reviews_out" ]]; then
      printf '\n=== Top-Level Review Summaries ===\n%s\n' "$reviews_out"
    fi
    ;;

  reply)
    pr="${1:-}"
    comment_id="${2:-}"
    [[ "$pr" =~ ^[0-9]+$ && "$comment_id" =~ ^[0-9]+$ ]] || usage
    shift 2

    body=""
    body_file=""
    allow_unpushed=0
    dry_run=0

    while [[ $# -gt 0 ]]; do
      case "$1" in
        --body) body="${2:-}"; shift 2 ;;
        --body-file) body_file="${2:-}"; shift 2 ;;
        --allow-unpushed) allow_unpushed=1; shift ;;
        --dry-run) dry_run=1; shift ;;
        *) usage ;;
      esac
    done

    if [[ -n "$body_file" ]]; then
      [[ -r "$body_file" ]] || { printf 'unreadable body file: %s\n' "$body_file" >&2; exit 1; }
      body="$(cat "$body_file")"
    fi
    [[ -n "$body" ]] || usage

    if [[ "$allow_unpushed" -eq 0 ]]; then
      pr_head_json="$(gh pr view "$pr" --json headRefName,headRefOid)"
      pr_head_ref="$(jq -r '.headRefName' <<<"$pr_head_json")"
      pr_head_oid="$(jq -r '.headRefOid' <<<"$pr_head_json")"
      current_branch="$(git branch --show-current || true)"
      if [[ "$current_branch" == "$pr_head_ref" ]]; then
        local_head="$(git rev-parse HEAD)"
        if [[ "$local_head" != "$pr_head_oid" ]]; then
          printf 'refusing: local HEAD (%s) does not match PR #%s remote head (%s) on %s; push first or pass --allow-unpushed\n' \
            "${local_head:0:7}" "$pr" "${pr_head_oid:0:7}" "$pr_head_ref" >&2
          exit 1
        fi
      elif git show-ref --verify --quiet "refs/heads/${pr_head_ref}"; then
        branch_head="$(git rev-parse "refs/heads/${pr_head_ref}")"
        if [[ "$branch_head" != "$pr_head_oid" ]]; then
          printf 'refusing: local branch %s (%s) does not match PR #%s remote head (%s); push first or pass --allow-unpushed\n' \
            "$pr_head_ref" "${branch_head:0:7}" "$pr" "${pr_head_oid:0:7}" >&2
          exit 1
        fi
      fi
    fi

    if [[ "$dry_run" -eq 1 ]]; then
      printf '[dry-run] POST repos/{owner}/{repo}/pulls/%s/comments/%s/replies\n' "$pr" "$comment_id"
      printf '[dry-run] body: %s\n' "$body"
      exit 0
    fi

    gh api "repos/{owner}/{repo}/pulls/${pr}/comments/${comment_id}/replies" -f "body=${body}" >/dev/null
    printf 'Replied to comment %s on PR #%s (thread left open)\n' "$comment_id" "$pr"
    ;;

  *)
    usage
    ;;
esac
