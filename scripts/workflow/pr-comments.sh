#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat

print_usage() {
  cat <<'EOF'
usage:
  pr-comments.sh list [pr-number]
  pr-comments.sh reply <pr-number> <comment-db-id> (--body <text> | --body-file <file>) [--allow-unpushed] [--dry-run]
EOF
}

usage() {
  print_usage >&2
  exit 2
}

is_positive_int() {
  [[ "$1" =~ ^[0-9]+$ ]] && (( 10#$1 >= 1 ))
}

cmd="${1:-}"
case "$cmd" in
  -h|--help)
    print_usage
    exit 0
    ;;
  "")
    usage
    ;;
esac
shift

for bin in git gh jq; do
  command -v "$bin" >/dev/null 2>&1 || {
    printf 'missing required tool: %s\n' "$bin" >&2
    exit 1
  }
done

case "$cmd" in
  list)
    pr="${1:-}"
    case "$pr" in
      -h|--help)
        print_usage
        exit 0
        ;;
    esac
    if [[ -n "$pr" ]]; then
      is_positive_int "$pr" || usage
    else
      branch="$(git branch --show-current)"
      pr="$(gh pr list --head "$branch" --state open --json number --jq '.[0].number // empty')"
      if [[ -z "$pr" ]]; then
        printf 'no open pull request found for branch: %s\n' "$branch" >&2
        exit 1
      fi
    fi

    # shellcheck disable=SC2016
    raw_pages="$(gh api graphql --paginate -F owner='{owner}' -F repo='{repo}' -F pr="$pr" -f query='
      query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) {
        repository(owner: $owner, name: $repo) {
          pullRequest(number: $pr) {
            author { login }
            reviewThreads(first: 100, after: $endCursor) {
              pageInfo { hasNextPage endCursor }
              nodes {
                id isResolved isOutdated path line originalLine
                comments(first: 100) {
                  pageInfo { hasNextPage endCursor }
                  nodes { databaseId author { login } body createdAt }
                }
              }
            }
          }
        }
      }')"

    pr_author="$(jq -r -s '[.[].data.repository.pullRequest.author.login // empty] | first // "" | ascii_downcase' <<<"$raw_pages")"
    unresolved_json="$(jq -c -s '[.[].data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved == false)]' <<<"$raw_pages")"
    thread_count="$(jq 'length' <<<"$unresolved_json")"

    needs_reply_count=0
    awaiting_reviewer_count=0
    threads_out=""

    for ((i = 0; i < thread_count; i++)); do
      thread="$(jq -c ".[$i]" <<<"$unresolved_json")"
      thread_id="$(jq -r '.id // ""' <<<"$thread")"
      has_next="$(jq -r '.comments.pageInfo.hasNextPage // false' <<<"$thread")"
      cursor="$(jq -r '.comments.pageInfo.endCursor // ""' <<<"$thread")"
      comments_json="$(jq -c '.comments.nodes // []' <<<"$thread")"

      while [[ "$has_next" == "true" && -n "$thread_id" && -n "$cursor" ]]; do
        # shellcheck disable=SC2016
        more_page="$(gh api graphql -F threadId="$thread_id" -F cursor="$cursor" -f query='
          query($threadId: ID!, $cursor: String) {
            node(id: $threadId) {
              ... on PullRequestReviewThread {
                comments(first: 100, after: $cursor) {
                  pageInfo { hasNextPage endCursor }
                  nodes { databaseId author { login } body createdAt }
                }
              }
            }
          }')"
        extra_nodes="$(jq -c '.data.node.comments.nodes // []' <<<"$more_page")"
        comments_json="$(jq -c -s '.[0] + .[1]' <(printf '%s\n%s\n' "$comments_json" "$extra_nodes"))"
        has_next="$(jq -r '.data.node.comments.pageInfo.hasNextPage // false' <<<"$more_page")"
        cursor="$(jq -r '.data.node.comments.pageInfo.endCursor // ""' <<<"$more_page")"
      done

      last_author="$(jq -r 'if length > 0 then (.[-1].author.login // "" | ascii_downcase) else "" end' <<<"$comments_json")"
      if [[ -n "$pr_author" && "$last_author" == "$pr_author" ]]; then
        status="awaiting-reviewer"
        awaiting_reviewer_count=$((awaiting_reviewer_count + 1))
      else
        status="needs-reply"
        needs_reply_count=$((needs_reply_count + 1))
      fi

      is_outdated="$(jq -r '.isOutdated // false' <<<"$thread")"
      outdated_tag=""
      if [[ "$is_outdated" == "true" ]]; then
        outdated_tag=" [outdated]"
      fi
      location="$(jq -r '"\(.path):\(.line // .originalLine // "file")"' <<<"$thread")"
      formatted_comments="$(jq -r '
        map("  [dbId=\(.databaseId)] @\(.author.login // "unknown") (\(.createdAt)):\n    \(.body | gsub("\n"; "\n    "))")
        | join("\n")' <<<"$comments_json")"

      block="Thread [${status}]${outdated_tag} ${location}"$'\n'"${formatted_comments}"
      if [[ -n "$threads_out" ]]; then
        threads_out+=$'\n'"${block}"
      else
        threads_out="${block}"
      fi
    done

    printf '=== PR #%s Unresolved Threads (%d total: %d needs-reply, %d awaiting-reviewer) ===\n' \
      "$pr" "$thread_count" "$needs_reply_count" "$awaiting_reviewer_count"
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
    case "${1:-}" in
      -h|--help)
        print_usage
        exit 0
        ;;
    esac
    pr="${1:-}"
    comment_id="${2:-}"
    is_positive_int "$pr" && [[ "$comment_id" =~ ^[0-9]+$ ]] || usage
    shift 2

    body=""
    body_file=""
    has_body=0
    has_body_file=0
    allow_unpushed=0
    dry_run=0

    while [[ $# -gt 0 ]]; do
      case "$1" in
        -h|--help) print_usage; exit 0 ;;
        --body)
          [[ $# -ge 2 ]] || usage
          body="$2"
          has_body=1
          shift 2
          ;;
        --body-file)
          [[ $# -ge 2 ]] || usage
          body_file="$2"
          has_body_file=1
          shift 2
          ;;
        --allow-unpushed) allow_unpushed=1; shift ;;
        --dry-run) dry_run=1; shift ;;
        *) usage ;;
      esac
    done

    if [[ "$has_body" -eq 1 && "$has_body_file" -eq 1 ]]; then
      printf 'cannot pass both --body and --body-file\n' >&2
      exit 2
    fi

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
