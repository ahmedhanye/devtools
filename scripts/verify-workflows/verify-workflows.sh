#!/usr/bin/env bash
# Lint every workflow, composite action, and shell script in the repository.
# Exit 0 only when actionlint, zizmor, and shellcheck are installed and pass.
#
#   verify-workflows.sh            offline audits
#   verify-workflows.sh --online   adds zizmor's online audits
set -euo pipefail

missing=()
for bin in actionlint zizmor shellcheck; do
  command -v "$bin" >/dev/null 2>&1 || missing+=("$bin")
done
if [[ ${#missing[@]} -gt 0 ]]; then
  echo "missing required tool(s) on PATH: ${missing[*]}" >&2
  echo "install actionlint, zizmor, and shellcheck before running verify-workflows.sh" >&2
  exit 1
fi

root="$(git rev-parse --show-toplevel)"
cd "$root"

status=0

echo "== actionlint"
actionlint -no-color || status=1

echo "== zizmor"
zizmor_args=(--offline --persona=pedantic .)
[[ "${1:-}" == "--online" ]] && zizmor_args=(--persona=pedantic .)
zizmor "${zizmor_args[@]}" || status=1

mapfile -t raw_scripts < <(git ls-files -co --exclude-standard ':(glob)**/*.sh')
scripts=()
for script in "${raw_scripts[@]}"; do
  [[ -f "$script" ]] && scripts+=("$script")
done
if [[ ${#scripts[@]} -gt 0 ]]; then
  echo "== shellcheck"
  shellcheck "${scripts[@]}" || status=1
fi

exit "$status"
