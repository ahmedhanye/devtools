#!/usr/bin/env bash
# Lint workflows, composite actions, and shell scripts in the repository.
# Exit 0 only when requested tools are installed and pass.
#
#   verify-workflows.sh                           offline actionlint, zizmor, shellcheck
#   verify-workflows.sh --online                  adds zizmor's online audits
#   verify-workflows.sh --actionlint --shellcheck run only selected check(s)
set -euo pipefail

run_actionlint=false
run_zizmor=false
run_shellcheck=false
online=false

for arg in "$@"; do
  case "$arg" in
    --online) online=true ;;
    --actionlint) run_actionlint=true ;;
    --zizmor) run_zizmor=true ;;
    --shellcheck) run_shellcheck=true ;;
    -h|--help)
      echo "Usage: verify-workflows.sh [--online] [--actionlint] [--zizmor] [--shellcheck]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

if ! $run_actionlint && ! $run_zizmor && ! $run_shellcheck; then
  run_actionlint=true
  run_zizmor=true
  run_shellcheck=true
fi

if $online && ! $run_zizmor; then
  echo "--online requires --zizmor (or no selective check flags)" >&2
  exit 2
fi

required=()
$run_actionlint && required+=(actionlint)
$run_zizmor && required+=(zizmor)
$run_shellcheck && required+=(shellcheck)

missing=()
for bin in "${required[@]}"; do
  command -v "$bin" >/dev/null 2>&1 || missing+=("$bin")
done
if [[ ${#missing[@]} -gt 0 ]]; then
  echo "missing required tool(s) on PATH: ${missing[*]}" >&2
  echo "install ${required[*]} before running verify-workflows.sh" >&2
  exit 1
fi

root="$(git rev-parse --show-toplevel)"
cd "$root"

status=0

if $run_actionlint; then
  echo "== actionlint"
  actionlint -no-color || status=1
fi

if $run_zizmor; then
  echo "== zizmor"
  zizmor_args=(--offline --persona=pedantic .)
  $online && zizmor_args=(--persona=pedantic .)
  zizmor "${zizmor_args[@]}" || status=1
fi

if $run_shellcheck; then
  git_scripts_output="$(git ls-files -co --exclude-standard ':(glob)**/*.sh')"
  raw_scripts=()
  if [[ -n "$git_scripts_output" ]]; then
    mapfile -t raw_scripts <<< "$git_scripts_output"
  fi
  scripts=()
  for script in "${raw_scripts[@]}"; do
    [[ -f "$script" ]] && scripts+=("$script")
  done
  if [[ ${#scripts[@]} -gt 0 ]]; then
    echo "== shellcheck"
    shellcheck "${scripts[@]}" || status=1
  fi
fi

exit "$status"
