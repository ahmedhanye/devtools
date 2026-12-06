#!/usr/bin/env bash
set -euo pipefail

export GH_PAGER=cat PAGER=cat

usage() {
  printf '%s\n' "usage: $0 audit [--no-fetch] | delete <branch> [--worktree <path>] [--remote-sha <sha>] [--dry-run]" >&2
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
  audit)
    no_fetch=0
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --no-fetch) no_fetch=1; shift ;;
        *) usage ;;
      esac
    done

    if [[ "$no_fetch" -eq 0 ]]; then
      git fetch --prune
    fi

    pwd_real="$(pwd -P)"

    declare -A wt_dirty branch_wt
    wt_path=""
    wt_ref=""
    while IFS= read -r line || [[ -n "$line" ]]; do
      if [[ -z "$line" ]]; then
        if [[ -n "$wt_path" && -n "$wt_ref" ]]; then
          branch_wt["$wt_ref"]="$wt_path"
          if [[ -n "$(git -C "$wt_path" status --short 2>/dev/null || true)" ]]; then
            wt_dirty["$wt_path"]=1
          else
            wt_dirty["$wt_path"]=0
          fi
        fi
        wt_path=""
        wt_ref=""
      elif [[ "$line" == worktree\ * ]]; then
        wt_path="${line#worktree }"
      elif [[ "$line" == branch\ refs/heads/* ]]; then
        wt_ref="${line#branch refs/heads/}"
      fi
    done < <(git worktree list --porcelain; printf '\n')

    open_prs_json="$(gh pr list --state open --json number,headRefName,baseRefName,title)"
    all_prs_json="$(gh pr list --state all --limit 100 --json number,headRefName,headRefOid,state,mergedAt)"
    remote_branches_json="$(gh api "repos/{owner}/{repo}/branches" --paginate)"

    declare -A open_pr_num pr_state pr_num pr_oid remote_sha local_seen
    while IFS=$'\t' read -r b n; do
      [[ -n "$b" ]] && open_pr_num["$b"]="$n"
    done < <(jq -r '.[] | [.headRefName, (.number|tostring)] | @tsv' <<<"$open_prs_json")

    while IFS=$'\t' read -r b n s o; do
      if [[ -n "$b" && -z "${pr_num[$b]:-}" ]]; then
        pr_num["$b"]="$n"
        pr_state["$b"]="$s"
        pr_oid["$b"]="$o"
      fi
    done < <(jq -r '.[] | [.headRefName, (.number|tostring), .state, .headRefOid] | @tsv' <<<"$all_prs_json")

    while IFS=$'\t' read -r b sha; do
      [[ -n "$b" ]] && remote_sha["$b"]="$sha"
    done < <(jq -r '.[] | [.name, .commit.sha] | @tsv' <<<"$remote_branches_json")

    protected_lines=()
    safe_lines=()
    review_lines=()

    classify() {
      local scope="$1" branch="$2" sha="$3" track="$4" wt="$5"
      local reason="" bucket="Needs review"
      local wt_real="" is_active=0 is_dirty=0

      if [[ -n "$wt" && -d "$wt" ]]; then
        wt_real="$(cd "$wt" && pwd -P)"
        [[ "$wt_real" == "$pwd_real" ]] && is_active=1
        [[ "${wt_dirty[$wt]:-0}" -eq 1 ]] && is_dirty=1
      fi

      if [[ "$branch" == "main" || "$branch" == release-please--* ]]; then
        bucket="Protected"
        reason="protected branch"
      elif [[ -n "${open_pr_num[$branch]:-}" ]]; then
        bucket="Protected"
        reason="open PR #${open_pr_num[$branch]}"
      elif [[ "$is_active" -eq 1 ]]; then
        bucket="Protected"
        reason="active worktree (\$PWD)"
      elif [[ "$is_dirty" -eq 1 ]]; then
        bucket="Protected"
        reason="dirty worktree: $wt"
      elif [[ "${pr_state[$branch]:-}" == "MERGED" ]]; then
        local merged_oid="${pr_oid[$branch]:-}"
        if [[ "$track" == *"[ahead "* ]]; then
          bucket="Needs review"
          reason="PR #${pr_num[$branch]} MERGED but local $track"
        elif [[ "$sha" == "$merged_oid" ]]; then
          bucket="Safe to delete"
          reason="PR #${pr_num[$branch]} MERGED (tip matches headRefOid)"
        else
          bucket="Needs review"
          reason="PR #${pr_num[$branch]} MERGED but tip $sha != $merged_oid"
        fi
      elif [[ "${pr_state[$branch]:-}" == "CLOSED" ]]; then
        bucket="Needs review"
        reason="PR #${pr_num[$branch]} CLOSED without merge"
      else
        bucket="Needs review"
        reason="no associated PR"
      fi

      local line
      line="$(printf '%-8s | %-38s | %s | wt=%s | %s' "$scope" "$branch" "$sha" "${wt:-none}" "$reason")"
      case "$bucket" in
        Protected) protected_lines+=("$line") ;;
        "Safe to delete") safe_lines+=("$line") ;;
        *) review_lines+=("$line") ;;
      esac
    }

    while IFS='|' read -r branch sha _ track wt; do
      [[ -z "$branch" ]] && continue
      local_seen["$branch"]=1
      wt_effective="${wt:-${branch_wt[$branch]:-}}"
      classify "local" "$branch" "$sha" "$track" "$wt_effective"
    done < <(git for-each-ref --format="%(refname:short)|%(objectname)|%(upstream:short)|%(upstream:track)|%(worktreepath)" refs/heads/)

    for branch in "${!remote_sha[@]}"; do
      if [[ -z "${local_seen[$branch]:-}" ]]; then
        classify "remote" "$branch" "${remote_sha[$branch]}" "" ""
      fi
    done

    printf '=== Protected ===\n'
    if [[ ${#protected_lines[@]} -gt 0 ]]; then
      printf '%s\n' "${protected_lines[@]}"
    else
      printf '(none)\n'
    fi

    printf '\n=== Safe to delete ===\n'
    if [[ ${#safe_lines[@]} -gt 0 ]]; then
      printf '%s\n' "${safe_lines[@]}"
    else
      printf '(none)\n'
    fi

    printf '\n=== Needs review ===\n'
    if [[ ${#review_lines[@]} -gt 0 ]]; then
      printf '%s\n' "${review_lines[@]}"
    else
      printf '(none)\n'
    fi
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

    if [[ "$branch" == "main" || "$branch" == release-please--* ]]; then
      printf 'refusing to delete protected branch: %s\n' "$branch" >&2
      exit 1
    fi

    pwd_real="$(pwd -P)"

    if [[ -n "$wt_path" ]]; then
      if [[ ! -d "$wt_path" ]]; then
        printf 'worktree path does not exist: %s\n' "$wt_path" >&2
        exit 1
      fi
      wt_real="$(cd "$wt_path" && pwd -P)"
      if [[ "$wt_real" == "$pwd_real" ]]; then
        printf 'refusing to remove active worktree (PWD): %s\n' "$wt_path" >&2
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

  *)
    usage
    ;;
esac
