#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat

usage() {
  cat >&2 <<'EOF'
usage:
  issue-helper.sh inspect <number>
  issue-helper.sh create --title <t> --type <Feature|Task|Bug> --label <l> [--label <l> ...] [--milestone <m>] --body-file <f> [--dry-run]
  issue-helper.sh link-sub <parent> <child> [--dry-run]
  issue-helper.sh link-blocker <issue> <blocker> [--dry-run]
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
  inspect)
    num="${1:-}"
    [[ "$num" =~ ^[0-9]+$ ]] || usage

    if pr_json="$(gh pr view "$num" --json number,title,state,url 2>/dev/null)"; then
      jq -r '"PR #\(.number) [\(.state)] \(.title)\nURL: \(.url)"' <<<"$pr_json"
      exit 0
    fi

    issue_json="$(gh issue view "$num" --json number,title,state,labels,assignees,url)"
    jq -r '"Issue #\(.number) [\(.state)] \(.title)\nURL: \(.url)\nLabels: \([.labels[].name] | join(", "))\nAssignees: \([.assignees[].login] | join(", "))"' <<<"$issue_json"

    inspect_failed=0

    parent_err="$(mktemp)"
    if parent_resp="$(gh api "repos/{owner}/{repo}/issues/${num}/parent" 2>"$parent_err")"; then
      rm -f "$parent_err"
      parent_line="$(jq -r 'if .number then "#\(.number) \(.title)" else empty end' <<<"$parent_resp")"
      printf 'Parent: %s\n' "${parent_line:-none}"
    elif grep -q "HTTP 404" "$parent_err"; then
      rm -f "$parent_err"
      printf 'Parent: none\n'
    else
      cat "$parent_err" >&2
      rm -f "$parent_err"
      printf 'Parent: (unavailable)\n'
      inspect_failed=1
    fi

    if subs_resp="$(gh api --paginate "repos/{owner}/{repo}/issues/${num}/sub_issues" | jq -sr 'add // []')"; then
      subs="$(jq -r '.[] | "  - #\(.number) [\(.state)] \(.title)"' <<<"$subs_resp")"
      printf 'Sub-issues:\n%s\n' "${subs:-  (none)}"
    else
      printf 'Sub-issues:\n  (unavailable)\n'
      inspect_failed=1
    fi

    if blockers_resp="$(gh api --paginate "repos/{owner}/{repo}/issues/${num}/dependencies/blocked_by" | jq -sr 'add // []')"; then
      blockers="$(jq -r '.[] | select(.state == "open") | "  - #\(.number) \(.title)"' <<<"$blockers_resp")"
      printf 'Open blockers:\n%s\n' "${blockers:-  (none)}"
    else
      printf 'Open blockers:\n  (unavailable)\n'
      inspect_failed=1
    fi

    exit "$inspect_failed"
    ;;

  create)
    title=""
    issue_type=""
    milestone=""
    body_file=""
    dry_run=0
    labels=()

    while [[ $# -gt 0 ]]; do
      case "$1" in
        --title) title="${2:-}"; shift 2 ;;
        --type) issue_type="${2:-}"; shift 2 ;;
        --label) labels+=("${2:-}"); shift 2 ;;
        --milestone) milestone="${2:-}"; shift 2 ;;
        --body-file) body_file="${2:-}"; shift 2 ;;
        --dry-run) dry_run=1; shift ;;
        *) usage ;;
      esac
    done

    [[ -n "$title" && -n "$issue_type" && -n "$body_file" && ${#labels[@]} -gt 0 ]] || usage
    [[ -r "$body_file" ]] || { printf 'unreadable body file: %s\n' "$body_file" >&2; exit 1; }

    case "$issue_type" in
      Feature|Task|Bug) ;;
      *) printf 'invalid --type: %s (expected Feature, Task, or Bug)\n' "$issue_type" >&2; exit 2 ;;
    esac

    if [[ "$title" =~ ^(\[Spec\]|\[Ticket\]|\[Slice\]|\[Bug\]|feat:|fix:|chore:|feat\(|fix\(|chore\() ]]; then
      printf 'invalid title prefix (omit bracketed and Conventional Commit prefixes): %s\n' "$title" >&2
      exit 2
    fi

    create_args=(issue create --title "$title" --body-file "$body_file")
    for lbl in "${labels[@]}"; do
      create_args+=(--label "$lbl")
    done
    if [[ -n "$milestone" ]]; then
      create_args+=(--milestone "$milestone")
    fi

    if [[ "$dry_run" -eq 1 ]]; then
      printf '[dry-run] gh %s\n' "${create_args[*]}"
      printf '[dry-run] gh api --method PATCH repos/{owner}/{repo}/issues/<new-number> -f type=%s\n' "$issue_type"
      exit 0
    fi

    url="$(gh "${create_args[@]}")"
    new_num="${url##*/}"
    printf 'Created #%s: %s\n' "$new_num" "$url"
    if ! gh api --method PATCH "repos/{owner}/{repo}/issues/${new_num}" -f "type=${issue_type}" >/dev/null; then
      printf 'failed to set native type=%s on #%s; do not re-run create; run: gh api --method PATCH repos/{owner}/{repo}/issues/%s -f type=%s\n' \
        "$issue_type" "$new_num" "$new_num" "$issue_type" >&2
      exit 1
    fi
    printf 'Set type=%s on #%s\n' "$issue_type" "$new_num"
    ;;

  link-sub)
    parent="${1:-}"
    child="${2:-}"
    [[ "$parent" =~ ^[0-9]+$ && "$child" =~ ^[0-9]+$ ]] || usage
    shift 2
    dry_run=0
    [[ "${1:-}" == "--dry-run" ]] && { dry_run=1; shift; }
    [[ $# -eq 0 ]] || usage

    if [[ "$dry_run" -eq 1 ]]; then
      printf '[dry-run] resolve db id for #%s and POST repos/{owner}/{repo}/issues/%s/sub_issues\n' "$child" "$parent"
      exit 0
    fi

    child_db_id="$(gh api "repos/{owner}/{repo}/issues/${child}" --jq .id)"
    gh api --method POST "repos/{owner}/{repo}/issues/${parent}/sub_issues" -F "sub_issue_id=${child_db_id}" >/dev/null
    printf 'Linked #%s as sub-issue of #%s\n' "$child" "$parent"
    ;;

  link-blocker)
    issue="${1:-}"
    blocker="${2:-}"
    [[ "$issue" =~ ^[0-9]+$ && "$blocker" =~ ^[0-9]+$ ]] || usage
    shift 2
    dry_run=0
    [[ "${1:-}" == "--dry-run" ]] && { dry_run=1; shift; }
    [[ $# -eq 0 ]] || usage

    if [[ "$dry_run" -eq 1 ]]; then
      printf '[dry-run] resolve db id for #%s and POST repos/{owner}/{repo}/issues/%s/dependencies/blocked_by\n' "$blocker" "$issue"
      exit 0
    fi

    blocker_db_id="$(gh api "repos/{owner}/{repo}/issues/${blocker}" --jq .id)"
    gh api --method POST "repos/{owner}/{repo}/issues/${issue}/dependencies/blocked_by" -F "issue_id=${blocker_db_id}" >/dev/null
    printf 'Linked #%s as blocked by #%s\n' "$issue" "$blocker"
    ;;

  *)
    usage
    ;;
esac
