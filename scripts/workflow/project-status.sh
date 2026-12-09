#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat

usage() {
  printf '%s\n' "usage: $0 <issue-number> \"<Todo|In Progress|In Review|Done>\" [--with-parent] [--dry-run]" >&2
  exit 2
}

for bin in gh jq; do
  command -v "$bin" >/dev/null 2>&1 || {
    printf 'missing required tool: %s\n' "$bin" >&2
    exit 1
  }
done

issue="${1:-}"
status="${2:-}"
[[ "$issue" =~ ^[0-9]+$ && -n "$status" ]] || usage
shift 2

with_parent=0
dry_run=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --with-parent) with_parent=1; shift ;;
    --dry-run) dry_run=1; shift ;;
    *) usage ;;
  esac
done

PROJECT_NUMBER=8
PROJECT_OWNER="ahmedhanye"
PROJECT_ID="PVT_kwHOBtOqTs4BlBUk"
FIELD_ID="PVTSSF_lAHOBtOqTs4BlBUkzhjvvg4"

case "$status" in
  "Todo") option_id="2ed95dcd" ;;
  "In Progress") option_id="47fc9ee4" ;;
  "In Review") option_id="27903ead" ;;
  "Done") option_id="98236657" ;;
  *)
    printf 'invalid status: %s (expected Todo, In Progress, In Review, or Done)\n' "$status" >&2
    exit 2
    ;;
esac

if [[ "$dry_run" -eq 0 ]]; then
  if ! auth_out="$(gh auth status 2>&1)"; then
    printf '%s\n' "$auth_out" >&2
    exit 1
  fi
  if ! grep -qE "Token scopes:.*\bproject\b" <<<"$auth_out"; then
    printf "Skipping Project #%s update: active gh token lacks 'project' scope.\n" "$PROJECT_NUMBER"
    exit 0
  fi
fi

update_item() {
  local target_num="$1"
  if [[ "$dry_run" -eq 1 ]]; then
    printf '[dry-run] Would set #%s to "%s" on Project #%s (%s)\n' \
      "$target_num" "$status" "$PROJECT_NUMBER" "$option_id"
    return 0
  fi

  local issue_url
  issue_url="$(gh issue view "$target_num" --json url --jq '.url // empty')"
  if [[ -z "$issue_url" ]]; then
    printf 'failed to resolve canonical URL for #%s\n' "$target_num" >&2
    exit 1
  fi

  local item_id
  item_id="$(gh project item-add "$PROJECT_NUMBER" --owner "$PROJECT_OWNER" \
    --url "$issue_url" --format json --jq '.id // empty')"
  if [[ -z "$item_id" ]]; then
    # shellcheck disable=SC2016
    item_id="$(gh api graphql \
      -f url="$issue_url" \
      -f query='query($url: URI!) {
        resource(url: $url) {
          ... on Issue {
            projectItems(first: 20) {
              nodes {
                id
                project { number }
              }
            }
          }
        }
      }' \
      --jq "([(.data.resource.projectItems.nodes // [])[] | select(.project.number == ${PROJECT_NUMBER}) | .id][0]) // empty")"
  fi
  if [[ -z "$item_id" ]]; then
    printf 'failed to resolve Project #%s item ID for #%s\n' "$PROJECT_NUMBER" "$target_num" >&2
    exit 1
  fi

  gh project item-edit --id "$item_id" --project-id "$PROJECT_ID" \
    --field-id "$FIELD_ID" --single-select-option-id "$option_id" >/dev/null
  printf 'Updated #%s -> %s on Project #%s\n' "$target_num" "$status" "$PROJECT_NUMBER"
}

update_item "$issue"

if [[ "$with_parent" -eq 1 ]]; then
  if [[ "$dry_run" -eq 1 ]]; then
    printf '[dry-run] Would also check parent Spec of #%s and set to "%s" if present\n' "$issue" "$status"
  else
    parent_err="$(mktemp)"
    if parent_resp="$(gh api "repos/{owner}/{repo}/issues/${issue}/parent" 2>"$parent_err")"; then
      rm -f "$parent_err"
      parent_num="$(jq -r '.number // empty' <<<"$parent_resp")"
      if [[ -n "$parent_num" ]]; then
        update_item "$parent_num"
      fi
    else
      if grep -q "HTTP 404" "$parent_err"; then
        rm -f "$parent_err"
      else
        cat "$parent_err" >&2
        rm -f "$parent_err"
        exit 1
      fi
    fi
  fi
fi
