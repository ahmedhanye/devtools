#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat

usage() {
  cat >&2 <<EOF
usage:
  $0 audit [--no-fetch]
  $0 delete <branch> [--worktree <path>] [--local-sha <sha>] [--remote-sha <sha>] [--dry-run]
  $0 delete-batch [--worktree <path> ...] [--local <branch>:<sha> ...] [--remote <branch>:<sha> ...] [--dry-run]
EOF
  exit 2
}

for bin in git gh jq; do
  command -v "$bin" >/dev/null 2>&1 || {
    printf 'missing required tool: %s\n' "$bin" >&2
    exit 1
  }
done

extract_ticket() {
  if [[ "$1" =~ ^([0-9]+)- ]]; then
    printf '%s' "${BASH_REMATCH[1]}"
  fi
}

append_unique_csv() {
  local existing="$1"
  local item="$2"
  if [[ -z "$existing" ]]; then
    printf '%s' "$item"
  elif [[ ",${existing}," != *",${item},"* ]]; then
    printf '%s,%s' "$existing" "$item"
  else
    printf '%s' "$existing"
  fi
}

print_sorted_lines() {
  if [[ $# -gt 0 ]]; then
    printf '%s\n' "$@" | LC_ALL=C sort
  else
    printf '(none)\n'
  fi
}

is_protected_branch() {
  local branch="$1"
  [[ "$branch" == "main" || "$branch" == release-please--* ]]
}

is_full_hex_sha() {
  local sha="$1"
  [[ "$sha" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] && [[ ! "$sha" =~ ^0+$ ]]
}

canonical_dir() {
  (cd "$1" && pwd -P)
}

resolve_active_worktree_root() {
  local toplevel
  if toplevel="$(git rev-parse --show-toplevel 2>/dev/null)" && [[ -n "$toplevel" ]]; then
    canonical_dir "$toplevel"
  else
    pwd -P
  fi
}

extract_github_nwo() {
  local url="$1"
  local nwo=""
  if [[ "$url" =~ ^https?://[^/]+/([^/]+/[^/]+)$ ]]; then
    nwo="${BASH_REMATCH[1]}"
  elif [[ "$url" =~ ^ssh://[^@]+@[^/]+/([^/]+/[^/]+)$ ]]; then
    nwo="${BASH_REMATCH[1]}"
  elif [[ "$url" =~ ^[^@]+@[^:]+:([^/]+/[^/]+)$ ]]; then
    nwo="${BASH_REMATCH[1]}"
  else
    return 1
  fi
  nwo="${nwo%.git}"
  printf '%s' "${nwo,,}"
}

verify_origin_matches_gh_repo() {
  local gh_nwo origin_url origin_nwo
  gh_nwo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
  gh_nwo="${gh_nwo,,}"
  origin_url="$(git remote get-url --push origin 2>/dev/null || git remote get-url origin)"
  if ! origin_nwo="$(extract_github_nwo "$origin_url")"; then
    printf 'refusing remote deletion: cannot parse GitHub repository from origin URL: %s\n' "$origin_url" >&2
    exit 1
  fi
  if [[ "$origin_nwo" != "$gh_nwo" ]]; then
    printf 'refusing remote deletion: origin (%s) does not match audited GitHub repo (%s)\n' "$origin_nwo" "$gh_nwo" >&2
    exit 1
  fi
}

record_worktree_entry() {
  local wt_path="$1" wt_ref="$2" wt_head="$3" wt_detached="$4" wt_locked="$5" wt_key=""
  [[ -n "$wt_path" ]] || return 0
  if [[ -d "$wt_path" ]]; then
    wt_key="$(canonical_dir "$wt_path")"
  else
    wt_key="$wt_path"
  fi
  reg_wt_paths+=("$wt_key")
  reg_wt_raw["$wt_key"]="$wt_path"
  if [[ "$wt_detached" -eq 1 || -z "$wt_ref" ]]; then
    reg_wt_branch["$wt_key"]="(detached)"
  else
    reg_wt_branch["$wt_key"]="$wt_ref"
  fi
  reg_wt_head["$wt_key"]="$wt_head"
  reg_wt_locked["$wt_key"]="$wt_locked"
}

# Populates reg_wt_paths, reg_wt_raw, reg_wt_branch, reg_wt_head, reg_wt_locked.
load_worktree_registry() {
  local wt_porcelain line wt_path="" wt_ref="" wt_head="" wt_detached=0 wt_locked=0
  wt_porcelain="$(git worktree list --porcelain)"
  reg_wt_paths=()
  reg_wt_raw=()
  reg_wt_branch=()
  reg_wt_head=()
  reg_wt_locked=()
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ -z "$line" ]]; then
      record_worktree_entry "$wt_path" "$wt_ref" "$wt_head" "$wt_detached" "$wt_locked"
      wt_path=""
      wt_ref=""
      wt_head=""
      wt_detached=0
      wt_locked=0
    elif [[ "$line" == worktree\ * ]]; then
      wt_path="${line#worktree }"
    elif [[ "$line" == HEAD\ * ]]; then
      wt_head="${line#HEAD }"
    elif [[ "$line" == branch\ refs/heads/* ]]; then
      wt_ref="${line#branch refs/heads/}"
    elif [[ "$line" == "detached" ]]; then
      wt_detached=1
    elif [[ "$line" == "locked" || "$line" == locked\ * ]]; then
      wt_locked=1
    fi
  done <<<"$wt_porcelain"
  record_worktree_entry "$wt_path" "$wt_ref" "$wt_head" "$wt_detached" "$wt_locked"
}

# Re-checks active HEAD and the live worktree registry to ensure a local branch
# is not checked out anywhere before deleting its ref via git update-ref -d.
assert_local_branch_not_checked_out() {
  local branch="$1"
  local cur_branch reg_wt
  cur_branch="$(git branch --show-current || true)"
  if [[ "$cur_branch" == "$branch" ]]; then
    printf 'refusing to delete currently checked-out branch: %s\n' "$branch" >&2
    exit 1
  fi
  load_worktree_registry
  for reg_wt in "${reg_wt_paths[@]}"; do
    if [[ "${reg_wt_branch[$reg_wt]:-}" == "$branch" ]]; then
      printf 'refusing to delete local branch %s: still checked out in worktree %s\n' "$branch" "${reg_wt_raw[$reg_wt]}" >&2
      exit 1
    fi
  done
}

# Returns 0 if clean, 1 if dirty, 2 if git status fails.
check_worktree_clean() {
  local wt_dir="$1"
  local wt_status=""
  if [[ ! -d "$wt_dir" ]]; then
    return 2
  fi
  if ! wt_status="$(git -C "$wt_dir" status --short 2>/dev/null)"; then
    return 2
  fi
  if [[ -n "$wt_status" ]]; then
    return 1
  fi
  return 0
}

cmd="${1:-}"
[[ -n "$cmd" ]] || usage
shift

case "$cmd" in
  audit)
    no_fetch=0
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --no-fetch) no_fetch=1; shift ;;
        *) usage ;;
      esac
    done

    fetch_pid=""
    fetch_err=""
    if [[ "$no_fetch" -eq 0 ]]; then
      fetch_err="$(mktemp)"
      git fetch --prune >/dev/null 2>"$fetch_err" &
      fetch_pid=$!
    fi

    # Single batched GraphQL query for remote branches, open/recent PRs, and recent issues.
    # shellcheck disable=SC2016
    gql_json="$(gh api graphql -F owner='{owner}' -F repo='{repo}' -f query='
      query($owner: String!, $repo: String!) {
        repository(owner: $owner, name: $repo) {
          refs(refPrefix: "refs/heads/", first: 100) {
            pageInfo { hasNextPage }
            nodes { name target { oid } }
          }
          openPRs: pullRequests(states: [OPEN], first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
            pageInfo { hasNextPage }
            nodes { number headRefName baseRefName headRefOid state title }
          }
          recentPRs: pullRequests(first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
            nodes { number headRefName baseRefName headRefOid state mergedAt title }
          }
          recentIssues: issues(first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
            nodes { number state }
          }
        }
      }')"

    if [[ -n "$fetch_pid" ]]; then
      if ! wait "$fetch_pid"; then
        cat "$fetch_err" >&2 || true
        rm -f "$fetch_err"
        exit 1
      fi
      rm -f "$fetch_err"
    fi

    active_wt_real="$(resolve_active_worktree_root)"

    declare -A reg_wt_raw reg_wt_branch reg_wt_head reg_wt_locked
    reg_wt_paths=()
    load_worktree_registry

    wt_paths=()
    declare -A wt_branch_of wt_dirty wt_status_err wt_primary wt_active wt_head_of branch_wt
    for wt_key in "${reg_wt_paths[@]}"; do
      wt_path="${reg_wt_raw[$wt_key]}"
      wt_b="${reg_wt_branch[$wt_key]}"
      wt_paths+=("$wt_path")
      wt_branch_of["$wt_path"]="$wt_b"
      wt_head_of["$wt_path"]="${reg_wt_head[$wt_key]}"
      if [[ "$wt_b" != "(detached)" ]]; then
        branch_wt["$wt_b"]="$wt_path"
      fi
      if [[ -d "$wt_path/.git" ]]; then
        wt_primary["$wt_path"]=1
      else
        wt_primary["$wt_path"]=0
      fi
      if [[ "$wt_key" == "$active_wt_real" ]]; then
        wt_active["$wt_path"]=1
      else
        wt_active["$wt_path"]=0
      fi
      status_rc=0
      check_worktree_clean "$wt_path" || status_rc=$?
      if [[ "$status_rc" -eq 0 ]]; then
        wt_dirty["$wt_path"]=0
        wt_status_err["$wt_path"]=0
      elif [[ "$status_rc" -eq 1 ]]; then
        wt_dirty["$wt_path"]=1
        wt_status_err["$wt_path"]=0
      else
        wt_dirty["$wt_path"]=0
        wt_status_err["$wt_path"]=1
      fi
    done

    declare -A open_pr_num pr_state pr_num pr_oid remote_sha
    declare -A ticket_open_prs ticket_merged_prs issue_state

    has_more_open_prs="$(jq -r '.data.repository.openPRs.pageInfo.hasNextPage' <<<"$gql_json")"
    if [[ "$has_more_open_prs" == "true" ]]; then
      # shellcheck disable=SC2016
      open_prs_tsv="$(gh api graphql --paginate -F owner='{owner}' -F repo='{repo}' -f query='
        query($owner: String!, $repo: String!, $endCursor: String) {
          repository(owner: $owner, name: $repo) {
            pullRequests(states: [OPEN], first: 100, after: $endCursor, orderBy: {field: UPDATED_AT, direction: DESC}) {
              pageInfo { hasNextPage endCursor }
              nodes { number headRefName }
            }
          }
        }' --jq '.data.repository.pullRequests.nodes[] | [.headRefName, (.number|tostring)] | @tsv')"
    else
      open_prs_tsv="$(jq -r '.data.repository.openPRs.nodes[] | [.headRefName, (.number|tostring)] | @tsv' <<<"$gql_json")"
    fi

    while IFS=$'\t' read -r b n; do
      [[ -n "$b" ]] || continue
      open_pr_num["$b"]="$n"
      t="$(extract_ticket "$b")"
      if [[ -n "$t" ]]; then
        ticket_open_prs["$t"]="$(append_unique_csv "${ticket_open_prs[$t]:-}" "#${n}")"
      fi
    done <<<"$open_prs_tsv"

    recent_prs_tsv="$(jq -r '.data.repository.recentPRs.nodes[] | [.headRefName, (.number|tostring), .state, .headRefOid] | @tsv' <<<"$gql_json")"
    while IFS=$'\t' read -r b n s o; do
      [[ -n "$b" ]] || continue
      if [[ -z "${pr_num[$b]:-}" ]]; then
        pr_num["$b"]="$n"
        pr_state["$b"]="$s"
        pr_oid["$b"]="$o"
      fi
      if [[ "$s" == "MERGED" ]]; then
        t="$(extract_ticket "$b")"
        if [[ -n "$t" ]]; then
          ticket_merged_prs["$t"]="$(append_unique_csv "${ticket_merged_prs[$t]:-}" "#${n}")"
        fi
      fi
    done <<<"$recent_prs_tsv"

    recent_issues_tsv="$(jq -r '.data.repository.recentIssues.nodes[] | [(.number|tostring), .state] | @tsv' <<<"$gql_json")"
    while IFS=$'\t' read -r num st; do
      [[ -n "$num" ]] && issue_state["$num"]="$st"
    done <<<"$recent_issues_tsv"

    has_more_refs="$(jq -r '.data.repository.refs.pageInfo.hasNextPage' <<<"$gql_json")"
    if [[ "$has_more_refs" == "true" ]]; then
      remote_branches_tsv="$(gh api "repos/{owner}/{repo}/branches" --paginate --jq '.[] | [.name, .commit.sha] | @tsv')"
    else
      remote_branches_tsv="$(jq -r '.data.repository.refs.nodes[] | [.name, .target.oid] | @tsv' <<<"$gql_json")"
    fi
    while IFS=$'\t' read -r b sha; do
      [[ -n "$b" ]] && remote_sha["$b"]="$sha"
    done <<<"$remote_branches_tsv"

    local_branches=()
    declare -A local_sha local_track local_wt
    local_refs_raw="$(git for-each-ref --format="%(refname:short)%1f%(objectname)%1f%(upstream:short)%1f%(upstream:track)%1f%(worktreepath)" refs/heads/)"
    while IFS=$'\x1f' read -r branch sha _ track wt; do
      [[ -n "$branch" ]] || continue
      local_branches+=("$branch")
      local_sha["$branch"]="$sha"
      local_track["$branch"]="$track"
      local_wt["$branch"]="${wt:-${branch_wt[$branch]:-}}"
    done <<<"$local_refs_raw"

    # Lazy fallback for any referenced ticket number missing from recentIssues.
    ensure_issue_state() {
      local t="$1"
      [[ -n "$t" ]] || return 0
      if [[ -z "${issue_state[$t]:-}" ]]; then
        issue_state["$t"]="$(gh issue view "$t" --json state --jq .state 2>/dev/null || printf 'UNKNOWN')"
      fi
    }

    for branch in "${local_branches[@]}" "${!remote_sha[@]}"; do
      if [[ -z "${pr_state[$branch]:-}" ]]; then
        t="$(extract_ticket "$branch")"
        [[ -n "$t" ]] && ensure_issue_state "$t"
      fi
    done
    for wt in "${wt_paths[@]}"; do
      t="$(extract_ticket "$(basename "$wt")")"
      [[ -n "$t" ]] && ensure_issue_state "$t"
    done

    inv_local=()
    inv_remote=()
    inv_wt=()
    del_wt=()
    del_local=()
    del_remote=()
    review_lines=()

    declare -A branch_delete_local branch_reason_local

    classify_branch() {
      local scope="$1" branch="$2" sha="$3" track="$4" wt="$5"
      local short_sha="${sha:0:7}"
      local disposition="review"
      local reason=""
      local is_active=0 is_dirty=0 is_status_err=0

      if [[ "$scope" == "local" && -n "$wt" ]]; then
        [[ "${wt_active[$wt]:-0}" -eq 1 ]] && is_active=1
        [[ "${wt_dirty[$wt]:-0}" -eq 1 ]] && is_dirty=1
        [[ "${wt_status_err[$wt]:-0}" -eq 1 ]] && is_status_err=1
      fi

      if is_protected_branch "$branch"; then
        disposition="keep"
        reason="protected branch"
      elif [[ -n "${open_pr_num[$branch]:-}" ]]; then
        disposition="keep"
        reason="open PR #${open_pr_num[$branch]}"
      elif [[ "$scope" == "local" && "$is_active" -eq 1 ]]; then
        disposition="keep"
        reason="active worktree (\$PWD)"
      elif [[ "$scope" == "local" && "$is_status_err" -eq 1 ]]; then
        disposition="review"
        reason="worktree status check failed: $wt"
      elif [[ "$scope" == "local" && "$is_dirty" -eq 1 ]]; then
        disposition="review"
        reason="dirty worktree: $wt"
      elif [[ "${pr_state[$branch]:-}" == "MERGED" ]]; then
        local merged_oid="${pr_oid[$branch]:-}"
        if [[ "$sha" == "$merged_oid" ]]; then
          disposition="delete"
          reason="PR #${pr_num[$branch]} MERGED (tip matches headRefOid)"
          if [[ "$scope" == "local" && -n "$wt" ]]; then
            reason+="; remove clean worktree first"
          fi
        else
          disposition="review"
          reason="PR #${pr_num[$branch]} MERGED but tip ${short_sha} != ${merged_oid:0:7}"
        fi
      elif [[ "${pr_state[$branch]:-}" == "CLOSED" ]]; then
        disposition="review"
        reason="PR #${pr_num[$branch]} CLOSED without merge"
      else
        local t
        t="$(extract_ticket "$branch")"
        if [[ -n "$t" ]]; then
          if [[ -n "${ticket_open_prs[$t]:-}" ]]; then
            disposition="keep"
            reason="pre-split branch for open stack #${t} (open PRs ${ticket_open_prs[$t]})"
          elif [[ -n "${ticket_merged_prs[$t]:-}" && "${issue_state[$t]:-}" == "CLOSED" ]]; then
            if [[ "$track" != *"[ahead "* ]] && git merge-base --is-ancestor "$sha" "refs/remotes/origin/main" 2>/dev/null; then
              disposition="delete"
              reason="pre-split branch for closed ticket #${t} (tip in origin/main; merged PRs ${ticket_merged_prs[$t]})"
            else
              disposition="review"
              reason="pre-split branch for closed ticket #${t} (tip not verified in origin/main${track:+; $track}; merged PRs ${ticket_merged_prs[$t]})"
            fi
          elif [[ -n "${ticket_merged_prs[$t]:-}" ]]; then
            disposition="review"
            reason="pre-split branch for ticket #${t} (issue ${issue_state[$t]:-UNKNOWN}; merged PRs ${ticket_merged_prs[$t]})"
          elif [[ "${issue_state[$t]:-}" == "CLOSED" ]]; then
            disposition="review"
            reason="no recent PR; issue #${t} is CLOSED"
          else
            disposition="review"
            reason="no associated PR"
          fi
        else
          disposition="review"
          reason="no associated PR"
        fi
      fi

      local status_label
      case "$disposition" in
        keep) status_label="keep: $reason" ;;
        delete) status_label="DELETE: $reason" ;;
        *) status_label="review: $reason" ;;
      esac

      if [[ "$scope" == "local" ]]; then
        inv_local+=("$(printf '%-40s | %s | track=%s | wt=%s | %s' "$branch" "$short_sha" "${track:-none}" "${wt:-none}" "$status_label")")
        branch_reason_local["$branch"]="$reason"
        if [[ "$disposition" == "delete" ]]; then
          branch_delete_local["$branch"]=1
          del_local+=("$(printf '%-40s | %s | %s' "$branch" "$sha" "$reason")")
        elif [[ "$disposition" == "review" ]]; then
          review_lines+=("$(printf 'local    | %-40s | %s | %s' "$branch" "$short_sha" "$reason")")
        fi
      else
        inv_remote+=("$(printf '%-40s | %s | %s' "$branch" "$short_sha" "$status_label")")
        if [[ "$disposition" == "delete" ]]; then
          del_remote+=("$(printf '%-40s | %s | %s' "$branch" "$sha" "$reason")")
        elif [[ "$disposition" == "review" ]]; then
          review_lines+=("$(printf 'remote   | %-40s | %s | %s' "$branch" "$short_sha" "$reason")")
        fi
      fi
    }

    for branch in "${local_branches[@]}"; do
      classify_branch "local" "$branch" "${local_sha[$branch]}" "${local_track[$branch]}" "${local_wt[$branch]}"
    done

    for branch in "${!remote_sha[@]}"; do
      classify_branch "remote" "$branch" "${remote_sha[$branch]}" "" ""
    done

    for wt in "${wt_paths[@]}"; do
      wt_b="${wt_branch_of[$wt]}"
      if [[ "${wt_status_err[$wt]:-0}" -eq 1 ]]; then
        dirty_label="unknown"
      elif [[ "${wt_dirty[$wt]:-0}" -eq 1 ]]; then
        dirty_label="dirty"
      else
        dirty_label="clean"
      fi
      if [[ "${wt_primary[$wt]:-0}" -eq 1 ]]; then
        role_label="primary"
      elif [[ "${wt_active[$wt]:-0}" -eq 1 ]]; then
        role_label="active"
      else
        role_label="linked"
      fi

      wt_disposition="review"
      wt_reason=""
      if [[ "${wt_primary[$wt]:-0}" -eq 1 ]]; then
        wt_disposition="keep"
        wt_reason="primary clone"
      elif [[ "${wt_active[$wt]:-0}" -eq 1 ]]; then
        wt_disposition="keep"
        wt_reason="active worktree (\$PWD)"
      elif [[ "${wt_status_err[$wt]:-0}" -eq 1 ]]; then
        wt_disposition="review"
        wt_reason="worktree status check failed"
      elif [[ "${wt_dirty[$wt]:-0}" -eq 1 ]]; then
        wt_disposition="review"
        wt_reason="dirty worktree (uncommitted/untracked changes)"
      elif [[ "$wt_b" != "(detached)" && "${branch_delete_local[$wt_b]:-0}" -eq 1 ]]; then
        wt_disposition="delete"
        wt_reason="${branch_reason_local[$wt_b]}"
      elif [[ "$wt_b" != "(detached)" ]] && { is_protected_branch "$wt_b" || [[ -n "${open_pr_num[$wt_b]:-}" ]]; }; then
        wt_disposition="keep"
        if [[ -n "${open_pr_num[$wt_b]:-}" ]]; then
          wt_reason="open PR #${open_pr_num[$wt_b]}"
        else
          wt_reason="protected branch ($wt_b)"
        fi
      else
        wt_t="$(extract_ticket "$(basename "$wt")")"
        wt_head="${wt_head_of[$wt]:-}"
        if [[ "$wt_b" == "(detached)" && -n "$wt_t" && -z "${ticket_open_prs[$wt_t]:-}" && -n "${ticket_merged_prs[$wt_t]:-}" && "${issue_state[$wt_t]:-}" == "CLOSED" ]]; then
          if [[ -n "$wt_head" ]] && git merge-base --is-ancestor "$wt_head" "refs/remotes/origin/main" 2>/dev/null; then
            wt_disposition="delete"
            wt_reason="clean detached worktree for closed ticket #${wt_t} (HEAD ${wt_head:0:7} in origin/main; merged PRs ${ticket_merged_prs[$wt_t]})"
          else
            wt_disposition="review"
            wt_reason="detached HEAD ${wt_head:0:7} not verified in origin/main; inspect before removing"
          fi
        else
          wt_disposition="review"
          wt_reason="checked out on ${wt_b}; inspect before removing"
        fi
      fi

      case "$wt_disposition" in
        keep) wt_status="keep: $wt_reason" ;;
        delete) wt_status="DELETE: $wt_reason" ;;
        *) wt_status="review: $wt_reason" ;;
      esac

      inv_wt+=("$(printf '%s | branch=%s | %s | %s | %s' "$wt" "$wt_b" "$dirty_label" "$role_label" "$wt_status")")
      if [[ "$wt_disposition" == "delete" ]]; then
        del_wt+=("$(printf '%s | branch=%s | %s' "$wt" "$wt_b" "$wt_reason")")
      elif [[ "$wt_disposition" == "review" ]]; then
        review_lines+=("$(printf 'worktree | %s | branch=%s | %s' "$wt" "$wt_b" "$wt_reason")")
      fi
    done

    printf '=== 1. Inventory ===\n'
    printf -- '-- Local branches (%d) --\n' "${#inv_local[@]}"
    print_sorted_lines "${inv_local[@]}"
    printf '\n-- GitHub (remote) branches (%d) --\n' "${#inv_remote[@]}"
    print_sorted_lines "${inv_remote[@]}"
    printf '\n-- Worktrees (%d) --\n' "${#inv_wt[@]}"
    print_sorted_lines "${inv_wt[@]}"

    printf '\n=== 2. Recommended to Delete ===\n'
    printf -- '-- Worktrees to remove first (%d) --\n' "${#del_wt[@]}"
    print_sorted_lines "${del_wt[@]}"
    printf '\n-- Local branches to delete (%d) --\n' "${#del_local[@]}"
    print_sorted_lines "${del_local[@]}"
    printf '\n-- GitHub (remote) branches to delete (%d) --\n' "${#del_remote[@]}"
    print_sorted_lines "${del_remote[@]}"

    printf '\n=== Needs Review (%d) ===\n' "${#review_lines[@]}"
    print_sorted_lines "${review_lines[@]}"
    ;;

  delete)
    branch="${1:-}"
    [[ -n "$branch" && "$branch" != --* ]] || usage
    shift

    wt_path=""
    target_local_sha=""
    target_remote_sha=""
    dry_run=0

    while [[ $# -gt 0 ]]; do
      case "$1" in
        --worktree) wt_path="${2:-}"; [[ -n "$wt_path" ]] || usage; shift 2 ;;
        --local-sha) target_local_sha="${2:-}"; [[ -n "$target_local_sha" ]] || usage; shift 2 ;;
        --remote-sha) target_remote_sha="${2:-}"; [[ -n "$target_remote_sha" ]] || usage; shift 2 ;;
        --dry-run) dry_run=1; shift ;;
        *) usage ;;
      esac
    done

    if is_protected_branch "$branch"; then
      printf 'refusing to delete protected branch: %s\n' "$branch" >&2
      exit 1
    fi

    active_wt_real="$(resolve_active_worktree_root)"
    declare -A reg_wt_raw reg_wt_branch reg_wt_head reg_wt_locked
    reg_wt_paths=()
    load_worktree_registry

    wt_real=""
    if [[ -n "$wt_path" ]]; then
      if [[ ! -d "$wt_path" ]]; then
        printf 'worktree path does not exist: %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ -d "$wt_path/.git" ]]; then
        printf 'refusing to remove primary clone worktree: %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_real="$(canonical_dir "$wt_path")"
      if [[ "$wt_real" == "$active_wt_real" ]]; then
        printf 'refusing to remove active worktree (PWD): %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ -z "${reg_wt_branch[$wt_real]+x}" ]]; then
        printf 'refusing to remove unregistered worktree path: %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ "${reg_wt_locked[$wt_real]:-0}" -eq 1 ]]; then
        printf 'refusing to remove locked worktree: %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_branch="$(git -C "$wt_path" branch --show-current 2>/dev/null || true)"
      if [[ "$wt_branch" != "$branch" ]]; then
        printf 'refusing to remove worktree %s: checked out on %q, expected %q\n' "$wt_path" "${wt_branch:-detached HEAD}" "$branch" >&2
        exit 1
      fi
      wt_status="$(git -C "$wt_path" status --short)"
      if [[ -n "$wt_status" ]]; then
        printf 'refusing to remove dirty worktree (never uses --force): %s\n' "$wt_path" >&2
        exit 1
      fi
    fi

    if [[ -n "$target_local_sha" ]] && ! is_full_hex_sha "$target_local_sha"; then
      printf 'invalid --local-sha (expected full commit SHA): %s\n' "$target_local_sha" >&2
      exit 1
    fi
    if [[ -n "$target_remote_sha" ]] && ! is_full_hex_sha "$target_remote_sha"; then
      printf 'invalid --remote-sha (expected full commit SHA): %s\n' "$target_remote_sha" >&2
      exit 1
    fi

    local_ref_exists=0
    if git show-ref --verify --quiet "refs/heads/${branch}"; then
      local_ref_exists=1
    fi
    if [[ "$local_ref_exists" -eq 1 || -n "$target_local_sha" ]]; then
      if [[ -z "$target_local_sha" ]]; then
        printf 'refusing to delete local branch %s without --local-sha <sha>\n' "$branch" >&2
        exit 1
      fi
      current_branch="$(git branch --show-current || true)"
      if [[ "$current_branch" == "$branch" ]]; then
        printf 'refusing to delete currently checked-out branch: %s\n' "$branch" >&2
        exit 1
      fi
      for reg_wt in "${reg_wt_paths[@]}"; do
        if [[ "$reg_wt" != "$wt_real" && "${reg_wt_branch[$reg_wt]:-}" == "$branch" ]]; then
          printf 'refusing to delete branch %s: still checked out in worktree %s\n' "$branch" "${reg_wt_raw[$reg_wt]}" >&2
          exit 1
        fi
      done
      if [[ "$local_ref_exists" -eq 1 ]]; then
        actual_local_sha="$(git rev-parse "refs/heads/${branch}")"
        if [[ "$actual_local_sha" != "$target_local_sha" ]]; then
          printf 'refusing to delete local branch %s: tip %s != expected %s\n' "$branch" "${actual_local_sha:0:7}" "${target_local_sha:0:7}" >&2
          exit 1
        fi
      fi
    fi

    if [[ -n "$target_remote_sha" ]]; then
      verify_origin_matches_gh_repo
    fi

    if [[ -n "$wt_path" ]]; then
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] git worktree remove %q\n' "$wt_path"
        printf '[dry-run] git worktree prune\n'
      else
        git worktree remove "$wt_path"
        git worktree prune
      fi
    fi

    if git show-ref --verify --quiet "refs/heads/${branch}"; then
      if [[ -z "$target_local_sha" ]] || ! is_full_hex_sha "$target_local_sha"; then
        printf 'refusing to delete local branch %s without a valid --local-sha <sha>\n' "$branch" >&2
        exit 1
      fi
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] git update-ref -d refs/heads/%s %s\n' "$branch" "$target_local_sha"
      else
        assert_local_branch_not_checked_out "$branch"
        git update-ref -d "refs/heads/${branch}" "${target_local_sha}"
        git config --remove-section "branch.${branch}" 2>/dev/null || true
      fi
    fi

    if [[ -n "$target_remote_sha" ]]; then
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] LEFTHOOK=0 git push --force-with-lease=refs/heads/%s:%s origin :refs/heads/%s && git fetch --prune\n' \
          "$branch" "$target_remote_sha" "$branch"
      else
        LEFTHOOK=0 git push --force-with-lease="refs/heads/${branch}:${target_remote_sha}" origin ":refs/heads/${branch}"
        git fetch --prune
      fi
    fi
    ;;

  delete-batch)
    batch_worktrees=()
    batch_locals=()
    batch_remotes=()
    dry_run=0

    while [[ $# -gt 0 ]]; do
      case "$1" in
        --worktree) [[ -n "${2:-}" ]] || usage; batch_worktrees+=("$2"); shift 2 ;;
        --local) [[ -n "${2:-}" ]] || usage; batch_locals+=("$2"); shift 2 ;;
        --remote) [[ -n "${2:-}" ]] || usage; batch_remotes+=("$2"); shift 2 ;;
        --dry-run) dry_run=1; shift ;;
        *) usage ;;
      esac
    done

    if [[ ${#batch_worktrees[@]} -eq 0 && ${#batch_locals[@]} -eq 0 && ${#batch_remotes[@]} -eq 0 ]]; then
      usage
    fi

    active_wt_real="$(resolve_active_worktree_root)"
    current_branch="$(git branch --show-current || true)"

    declare -A reg_wt_raw reg_wt_branch reg_wt_head reg_wt_locked
    reg_wt_paths=()
    load_worktree_registry

    declare -A planned_wt_remove
    for wt_path in "${batch_worktrees[@]}"; do
      if [[ ! -d "$wt_path" ]]; then
        printf 'worktree path does not exist: %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ -d "$wt_path/.git" ]]; then
        printf 'refusing to remove primary clone worktree: %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_real="$(canonical_dir "$wt_path")"
      if [[ "$wt_real" == "$active_wt_real" ]]; then
        printf 'refusing to remove active worktree (PWD): %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ -z "${reg_wt_branch[$wt_real]+x}" ]]; then
        printf 'refusing to remove unregistered worktree path: %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ "${reg_wt_locked[$wt_real]:-0}" -eq 1 ]]; then
        printf 'refusing to remove locked worktree: %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_branch="$(git -C "$wt_path" branch --show-current 2>/dev/null || true)"
      if [[ -n "$wt_branch" ]] && is_protected_branch "$wt_branch"; then
        printf 'refusing to remove worktree checked out on protected branch %s: %s\n' "$wt_branch" "$wt_path" >&2
        exit 1
      fi
      wt_status="$(git -C "$wt_path" status --short)"
      if [[ -n "$wt_status" ]]; then
        printf 'refusing to remove dirty worktree (never uses --force): %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ -n "${planned_wt_remove[$wt_real]:-}" ]]; then
        printf 'duplicate --worktree target: %s\n' "$wt_path" >&2
        exit 1
      fi
      planned_wt_remove["$wt_real"]=1
    done

    for spec in "${batch_locals[@]}"; do
      if [[ "$spec" != *:* ]]; then
        printf 'invalid --local spec (expected <branch>:<sha>): %s\n' "$spec" >&2
        exit 1
      fi
      l_branch="${spec%%:*}"
      l_sha="${spec#*:}"
      if [[ -z "$l_branch" || -z "$l_sha" ]] || ! is_full_hex_sha "$l_sha"; then
        printf 'invalid --local spec (expected <branch>:<full-sha>): %s\n' "$spec" >&2
        exit 1
      fi
      if is_protected_branch "$l_branch"; then
        printf 'refusing to delete protected local branch: %s\n' "$l_branch" >&2
        exit 1
      fi
      if [[ "$current_branch" == "$l_branch" ]]; then
        printf 'refusing to delete currently checked-out branch: %s\n' "$l_branch" >&2
        exit 1
      fi
      for reg_wt in "${reg_wt_paths[@]}"; do
        if [[ -z "${planned_wt_remove[$reg_wt]:-}" && "${reg_wt_branch[$reg_wt]:-}" == "$l_branch" ]]; then
          printf 'refusing to delete local branch %s: still checked out in worktree %s\n' "$l_branch" "${reg_wt_raw[$reg_wt]}" >&2
          exit 1
        fi
      done
      if git show-ref --verify --quiet "refs/heads/${l_branch}"; then
        actual_local_sha="$(git rev-parse "refs/heads/${l_branch}")"
        if [[ "$actual_local_sha" != "$l_sha" ]]; then
          printf 'refusing to delete local branch %s: tip %s != expected %s\n' "$l_branch" "${actual_local_sha:0:7}" "${l_sha:0:7}" >&2
          exit 1
        fi
      fi
    done

    for spec in "${batch_remotes[@]}"; do
      if [[ "$spec" != *:* ]]; then
        printf 'invalid --remote spec (expected <branch>:<sha>): %s\n' "$spec" >&2
        exit 1
      fi
      r_branch="${spec%%:*}"
      r_sha="${spec#*:}"
      if [[ -z "$r_branch" || -z "$r_sha" ]] || ! is_full_hex_sha "$r_sha"; then
        printf 'invalid --remote spec (expected <branch>:<full-sha>): %s\n' "$spec" >&2
        exit 1
      fi
      if is_protected_branch "$r_branch"; then
        printf 'refusing to delete protected remote branch: %s\n' "$r_branch" >&2
        exit 1
      fi
    done
    if [[ ${#batch_remotes[@]} -gt 0 ]]; then
      verify_origin_matches_gh_repo
    fi

    if [[ ${#batch_worktrees[@]} -gt 0 ]]; then
      for wt_path in "${batch_worktrees[@]}"; do
        if [[ "$dry_run" -eq 1 ]]; then
          printf '[dry-run] git worktree remove %q\n' "$wt_path"
        else
          # Re-verify protected branch and clean state right before removal to narrow TOCTOU window.
          wt_branch_now="$(git -C "$wt_path" branch --show-current 2>/dev/null || true)"
          if [[ -n "$wt_branch_now" ]] && is_protected_branch "$wt_branch_now"; then
            printf 'refusing to remove worktree checked out on protected branch %s: %s\n' "$wt_branch_now" "$wt_path" >&2
            exit 1
          fi
          wt_status_now="$(git -C "$wt_path" status --short)"
          if [[ -n "$wt_status_now" ]]; then
            printf 'refusing to remove dirty worktree (never uses --force): %s\n' "$wt_path" >&2
            exit 1
          fi
          git worktree remove "$wt_path"
        fi
      done
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] git worktree prune\n'
      else
        git worktree prune
      fi
    fi

    for spec in "${batch_locals[@]}"; do
      l_branch="${spec%%:*}"
      l_sha="${spec#*:}"
      if git show-ref --verify --quiet "refs/heads/${l_branch}"; then
        if [[ "$dry_run" -eq 1 ]]; then
          printf '[dry-run] git update-ref -d refs/heads/%s %s\n' "$l_branch" "$l_sha"
        else
          assert_local_branch_not_checked_out "$l_branch"
          git update-ref -d "refs/heads/${l_branch}" "${l_sha}"
          git config --remove-section "branch.${l_branch}" 2>/dev/null || true
        fi
      fi
    done

    if [[ ${#batch_remotes[@]} -gt 0 ]]; then
      for spec in "${batch_remotes[@]}"; do
        r_branch="${spec%%:*}"
        r_sha="${spec#*:}"
        if [[ "$dry_run" -eq 1 ]]; then
          printf '[dry-run] LEFTHOOK=0 git push --force-with-lease=refs/heads/%s:%s origin :refs/heads/%s\n' \
            "$r_branch" "$r_sha" "$r_branch"
        else
          LEFTHOOK=0 git push --force-with-lease="refs/heads/${r_branch}:${r_sha}" origin ":refs/heads/${r_branch}"
        fi
      done
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] git fetch --prune\n'
      else
        git fetch --prune
      fi
    fi
    ;;

  *)
    usage
    ;;
esac
