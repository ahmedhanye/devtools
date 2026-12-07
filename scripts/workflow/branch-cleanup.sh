#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat

usage() {
  cat >&2 <<EOF
usage:
  $0 audit [--no-fetch]
  $0 delete <branch> [--worktree <path>] [--remote-sha <sha>] [--dry-run]
  $0 delete-batch [--worktree <path> ...] [--local <branch> ...] [--remote <branch>:<sha> ...] [--dry-run]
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

    pwd_real="$(pwd -P)"

    wt_paths=()
    declare -A wt_branch_of wt_dirty wt_primary wt_active branch_wt
    wt_path=""
    wt_ref=""
    wt_detached=0
    while IFS= read -r line || [[ -n "$line" ]]; do
      if [[ -z "$line" ]]; then
        if [[ -n "$wt_path" ]]; then
          wt_paths+=("$wt_path")
          if [[ "$wt_detached" -eq 1 || -z "$wt_ref" ]]; then
            wt_branch_of["$wt_path"]="(detached)"
          else
            wt_branch_of["$wt_path"]="$wt_ref"
            branch_wt["$wt_ref"]="$wt_path"
          fi
          if [[ -d "$wt_path/.git" ]]; then
            wt_primary["$wt_path"]=1
          else
            wt_primary["$wt_path"]=0
          fi
          if [[ -d "$wt_path" ]] && [[ "$(cd "$wt_path" && pwd -P)" == "$pwd_real" ]]; then
            wt_active["$wt_path"]=1
          else
            wt_active["$wt_path"]=0
          fi
          if [[ -n "$(git -C "$wt_path" status --short 2>/dev/null || true)" ]]; then
            wt_dirty["$wt_path"]=1
          else
            wt_dirty["$wt_path"]=0
          fi
        fi
        wt_path=""
        wt_ref=""
        wt_detached=0
      elif [[ "$line" == worktree\ * ]]; then
        wt_path="${line#worktree }"
      elif [[ "$line" == branch\ refs/heads/* ]]; then
        wt_ref="${line#branch refs/heads/}"
      elif [[ "$line" == "detached" ]]; then
        wt_detached=1
      fi
    done < <(git worktree list --porcelain; printf '\n')

    declare -A open_pr_num pr_state pr_num pr_oid remote_sha
    declare -A ticket_open_prs ticket_merged_prs issue_state

    while IFS=$'\t' read -r b n; do
      [[ -n "$b" ]] || continue
      open_pr_num["$b"]="$n"
      t="$(extract_ticket "$b")"
      if [[ -n "$t" ]]; then
        ticket_open_prs["$t"]="$(append_unique_csv "${ticket_open_prs[$t]:-}" "#${n}")"
      fi
    done < <(jq -r '.data.repository.openPRs.nodes[] | [.headRefName, (.number|tostring)] | @tsv' <<<"$gql_json")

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
    done < <(jq -r '.data.repository.recentPRs.nodes[] | [.headRefName, (.number|tostring), .state, .headRefOid] | @tsv' <<<"$gql_json")

    while IFS=$'\t' read -r num st; do
      [[ -n "$num" ]] && issue_state["$num"]="$st"
    done < <(jq -r '.data.repository.recentIssues.nodes[] | [(.number|tostring), .state] | @tsv' <<<"$gql_json")

    has_more_refs="$(jq -r '.data.repository.refs.pageInfo.hasNextPage' <<<"$gql_json")"
    if [[ "$has_more_refs" == "true" ]]; then
      while IFS=$'\t' read -r b sha; do
        [[ -n "$b" ]] && remote_sha["$b"]="$sha"
      done < <(gh api "repos/{owner}/{repo}/branches" --paginate --jq '.[] | [.name, .commit.sha] | @tsv')
    else
      while IFS=$'\t' read -r b sha; do
        [[ -n "$b" ]] && remote_sha["$b"]="$sha"
      done < <(jq -r '.data.repository.refs.nodes[] | [.name, .target.oid] | @tsv' <<<"$gql_json")
    fi

    local_branches=()
    declare -A local_sha local_track local_wt
    while IFS='|' read -r branch sha _ track wt; do
      [[ -n "$branch" ]] || continue
      local_branches+=("$branch")
      local_sha["$branch"]="$sha"
      local_track["$branch"]="$track"
      local_wt["$branch"]="${wt:-${branch_wt[$branch]:-}}"
    done < <(git for-each-ref --format="%(refname:short)|%(objectname)|%(upstream:short)|%(upstream:track)|%(worktreepath)" refs/heads/)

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
      local is_active=0 is_dirty=0

      if [[ "$scope" == "local" && -n "$wt" ]]; then
        [[ "${wt_active[$wt]:-0}" -eq 1 ]] && is_active=1
        [[ "${wt_dirty[$wt]:-0}" -eq 1 ]] && is_dirty=1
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
            disposition="delete"
            reason="pre-split branch for closed ticket #${t} (merged PRs ${ticket_merged_prs[$t]})"
            if [[ "$scope" == "local" && "$track" == *"[ahead "* ]]; then
              reason+="; local $track"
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
          del_local+=("$(printf '%-40s | %s | %s' "$branch" "$short_sha" "$reason")")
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
      if [[ "${wt_dirty[$wt]:-0}" -eq 1 ]]; then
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
        if [[ "$wt_b" == "(detached)" && -n "$wt_t" && -z "${ticket_open_prs[$wt_t]:-}" && -n "${ticket_merged_prs[$wt_t]:-}" && "${issue_state[$wt_t]:-}" == "CLOSED" ]]; then
          wt_disposition="delete"
          wt_reason="clean detached worktree for closed ticket #${wt_t} (merged PRs ${ticket_merged_prs[$wt_t]})"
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
    target_remote_sha=""
    dry_run=0

    while [[ $# -gt 0 ]]; do
      case "$1" in
        --worktree) wt_path="${2:-}"; [[ -n "$wt_path" ]] || usage; shift 2 ;;
        --remote-sha) target_remote_sha="${2:-}"; [[ -n "$target_remote_sha" ]] || usage; shift 2 ;;
        --dry-run) dry_run=1; shift ;;
        *) usage ;;
      esac
    done

    if is_protected_branch "$branch"; then
      printf 'refusing to delete protected branch: %s\n' "$branch" >&2
      exit 1
    fi

    pwd_real="$(pwd -P)"

    if [[ -n "$wt_path" ]]; then
      if [[ ! -d "$wt_path" ]]; then
        printf 'worktree path does not exist: %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ -d "$wt_path/.git" ]]; then
        printf 'refusing to remove primary clone worktree: %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_real="$(cd "$wt_path" && pwd -P)"
      if [[ "$wt_real" == "$pwd_real" ]]; then
        printf 'refusing to remove active worktree (PWD): %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_branch="$(git -C "$wt_path" branch --show-current 2>/dev/null || true)"
      if [[ "$wt_branch" != "$branch" ]]; then
        printf 'refusing to remove worktree %s: checked out on %q, expected %q\n' "$wt_path" "${wt_branch:-detached HEAD}" "$branch" >&2
        exit 1
      fi
      if [[ -n "$(git -C "$wt_path" status --short)" ]]; then
        printf 'refusing to remove dirty worktree (never uses --force): %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] git worktree remove %q\n' "$wt_path"
        printf '[dry-run] git worktree prune\n'
      else
        git worktree remove "$wt_path"
        git worktree prune
      fi
    fi

    if git show-ref --verify --quiet "refs/heads/${branch}"; then
      current_branch="$(git branch --show-current || true)"
      if [[ "$current_branch" == "$branch" ]]; then
        printf 'refusing to delete currently checked-out branch: %s\n' "$branch" >&2
        exit 1
      fi
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] git branch -D %q\n' "$branch"
      else
        git branch -D "$branch"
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

    pwd_real="$(pwd -P)"
    current_branch="$(git branch --show-current || true)"

    for wt_path in "${batch_worktrees[@]}"; do
      if [[ ! -d "$wt_path" ]]; then
        printf 'worktree path does not exist: %s\n' "$wt_path" >&2
        exit 1
      fi
      if [[ -d "$wt_path/.git" ]]; then
        printf 'refusing to remove primary clone worktree: %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_real="$(cd "$wt_path" && pwd -P)"
      if [[ "$wt_real" == "$pwd_real" ]]; then
        printf 'refusing to remove active worktree (PWD): %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_branch="$(git -C "$wt_path" branch --show-current 2>/dev/null || true)"
      if [[ -n "$wt_branch" ]] && is_protected_branch "$wt_branch"; then
        printf 'refusing to remove worktree checked out on protected branch %s: %s\n' "$wt_branch" "$wt_path" >&2
        exit 1
      fi
      if [[ -n "$(git -C "$wt_path" status --short)" ]]; then
        printf 'refusing to remove dirty worktree (never uses --force): %s\n' "$wt_path" >&2
        exit 1
      fi
    done

    for branch in "${batch_locals[@]}"; do
      if is_protected_branch "$branch"; then
        printf 'refusing to delete protected local branch: %s\n' "$branch" >&2
        exit 1
      fi
      if [[ "$current_branch" == "$branch" ]]; then
        printf 'refusing to delete currently checked-out branch: %s\n' "$branch" >&2
        exit 1
      fi
    done

    for spec in "${batch_remotes[@]}"; do
      if [[ "$spec" != *:* ]]; then
        printf 'invalid --remote spec (expected <branch>:<sha>): %s\n' "$spec" >&2
        exit 1
      fi
      r_branch="${spec%%:*}"
      r_sha="${spec#*:}"
      if [[ -z "$r_branch" || -z "$r_sha" ]]; then
        printf 'invalid --remote spec (expected <branch>:<sha>): %s\n' "$spec" >&2
        exit 1
      fi
      if is_protected_branch "$r_branch"; then
        printf 'refusing to delete protected remote branch: %s\n' "$r_branch" >&2
        exit 1
      fi
    done

    if [[ ${#batch_worktrees[@]} -gt 0 ]]; then
      for wt_path in "${batch_worktrees[@]}"; do
        if [[ "$dry_run" -eq 1 ]]; then
          printf '[dry-run] git worktree remove %q\n' "$wt_path"
        else
          git worktree remove "$wt_path"
        fi
      done
      if [[ "$dry_run" -eq 1 ]]; then
        printf '[dry-run] git worktree prune\n'
      else
        git worktree prune
      fi
    fi

    for branch in "${batch_locals[@]}"; do
      if git show-ref --verify --quiet "refs/heads/${branch}"; then
        if [[ "$dry_run" -eq 1 ]]; then
          printf '[dry-run] git branch -D %q\n' "$branch"
        else
          git branch -D "$branch"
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
