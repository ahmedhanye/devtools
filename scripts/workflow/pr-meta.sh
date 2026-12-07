#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat GH_STACK_NO_UPDATE_NOTIFIER=1

usage() {
  cat >&2 <<'EOF'
usage:
  pr-meta.sh patch <pr-number> [--title <t>] [--body-file <f>] [--labels <csv>] [--assign-self] [--dry-run]
  pr-meta.sh stack-ready [pr-or-stack]
EOF
  exit 2
}

for bin in gh jq; do
  command -v "$bin" >/dev/null 2>&1 || {
    printf 'missing required tool: %s\n' "$bin" >&2
    exit 1
  }
done

cmd="${1:-}"
[[ -n "$cmd" ]] || usage
shift

case "$cmd" in
  patch)
    pr="${1:-}"
    [[ "$pr" =~ ^[0-9]+$ ]] || usage
    shift

    title=""
    body_file=""
    labels_csv=""
    assign_self=0
    dry_run=0

    while [[ $# -gt 0 ]]; do
      case "$1" in
        --title) title="${2:-}"; shift 2 ;;
        --body-file) body_file="${2:-}"; shift 2 ;;
        --labels) labels_csv="${2:-}"; shift 2 ;;
        --assign-self) assign_self=1; shift ;;
        --dry-run) dry_run=1; shift ;;
        *) usage ;;
      esac
    done

    if [[ -z "$title" && -z "$body_file" && -z "$labels_csv" && "$assign_self" -eq 0 ]]; then
      usage
    fi

    if [[ -n "$body_file" && ! -r "$body_file" ]]; then
      printf 'unreadable body file: %s\n' "$body_file" >&2
      exit 1
    fi

    if [[ -n "$title" || -n "$body_file" ]]; then
      patch_args=(--method PATCH "repos/{owner}/{repo}/pulls/${pr}")
      [[ -n "$title" ]] && patch_args+=(-f "title=${title}")
      [[ -n "$body_file" ]] && patch_args+=(-F "body=@${body_file}")
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] gh api %s\n' "${patch_args[*]}"
      else
        gh api "${patch_args[@]}" >/dev/null
        printf 'Patched PR #%s title/body\n' "$pr"
      fi
    fi

    if [[ -n "$labels_csv" ]]; then
      IFS=',' read -r -a label_arr <<<"$labels_csv"
      label_args=(--method POST "repos/{owner}/{repo}/issues/${pr}/labels")
      for lbl in "${label_arr[@]}"; do
        [[ -n "$lbl" ]] && label_args+=(-f "labels[]=${lbl}")
      done
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] gh api %s\n' "${label_args[*]}"
      else
        gh api "${label_args[@]}" >/dev/null
        printf 'Added labels to PR #%s: %s\n' "$pr" "$labels_csv"
      fi
    fi

    if [[ "$assign_self" -eq 1 ]]; then
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] gh api --method POST repos/{owner}/{repo}/issues/%s/assignees -f assignees[]=<current-gh-login>\n' "$pr"
      else
        login="$(gh api user --jq .login)"
        gh api --method POST "repos/{owner}/{repo}/issues/${pr}/assignees" -f "assignees[]=${login}" >/dev/null
        printf 'Assigned @%s to PR #%s\n' "$login" "$pr"
      fi
    fi
    ;;

  stack-ready)
    target="${1:-}"
    if [[ -n "$target" && ! "$target" =~ ^[0-9]+$ ]]; then
      usage
    fi

    stack_json="$(gh stack view --json)"
    stack_num="$(jq -r '.number // .stackNumber // empty' <<<"$stack_json")"

    if [[ -n "$target" ]]; then
      stack_list_json="$(gh stack list --json 2>/dev/null || printf '[]')"
      collides="$(jq -r --arg t "$target" '
        (if type == "array" then . else (.stacks // []) end)
        | map(select((.number // .stackNumber // "" | tostring) == $t))
        | length' <<<"$stack_list_json")"
      if [[ "$collides" -gt 0 && "$target" != "$stack_num" ]]; then
        printf 'COLLISION WARNING: %s matches an active stack number! Verify target stack before running gh stack merge --yes.\n' "$target" >&2
        exit 1
      fi
    fi

    mapfile -t layer_prs < <(jq -r '
      (.branches // .layers // .prs // [])
      | .[]
      | (.pr.number // .prNumber // .pullRequest.number // .number // empty)
      | select(. != null and . != "")' <<<"$stack_json")

    if [[ ${#layer_prs[@]} -eq 0 ]]; then
      printf 'no pull requests found in current stack\n' >&2
      exit 1
    fi

    ready=0
    printf 'PR    | Review           | Unresolved | Checks       | Title\n'
    for pr in "${layer_prs[@]}"; do
      pr_info="$(gh pr view "$pr" --json number,title,headRefOid,reviewDecision,state)"
      state="$(jq -r '.state' <<<"$pr_info")"
      [[ "$state" == "MERGED" ]] && continue

      sha="$(jq -r '.headRefOid' <<<"$pr_info")"
      decision="$(jq -r '.reviewDecision // "NONE"' <<<"$pr_info")"
      pr_title="$(jq -r '.title' <<<"$pr_info")"

      # shellcheck disable=SC2016
      unresolved="$(gh api graphql --paginate -F owner='{owner}' -F repo='{repo}' -F pr="$pr" -f query='
        query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) {
          repository(owner: $owner, name: $repo) {
            pullRequest(number: $pr) {
              reviewThreads(first: 100, after: $endCursor) {
                pageInfo { hasNextPage endCursor }
                nodes { isResolved }
              }
            }
          }
        }' --jq '[.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved == false)] | length' | awk '{s+=$1} END {print s+0}')"

      # shellcheck disable=SC2016
      checks_summary="$(gh api --paginate "repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100" | jq -sr '
        [.[].check_runs[]] as $runs
        | if ($runs | length) == 0 then "none"
          else
            ($runs | map(select(.status != "completed")) | length) as $pending
            | ($runs | map(select(.status == "completed" and (.conclusion != "success" and .conclusion != "neutral" and .conclusion != "skipped"))) | length) as $failed
            | "\($pending)p/\($failed)f"
          end')"

      printf '#%-4s | %-16s | %-10s | %-12s | %s\n' "$pr" "$decision" "$unresolved" "$checks_summary" "$pr_title"

      if [[ "$decision" != "APPROVED" || "$unresolved" -gt 0 || "$checks_summary" != "0p/0f" ]]; then
        ready=1
      fi

      [[ -n "$target" && "$pr" == "$target" ]] && break
    done

    exit "$ready"
    ;;

  *)
    usage
    ;;
esac
