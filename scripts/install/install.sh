#!/bin/sh
set -eu

main() {
  release_base_url="${DEVTOOLS_RELEASE_BASE_URL:-https://github.com/AhmedHanye/devtools/releases}"
  install_dir="${DEVTOOLS_INSTALL_DIR:-${HOME}/.local/bin}"
  version="${DEVTOOLS_VERSION:-}"
  no_modify_path="${DEVTOOLS_NO_MODIFY_PATH:-0}"

  while [ "$#" -gt 0 ]; do
    case "$1" in
      --version)
        if [ "$#" -lt 2 ]; then
          printf 'Error: --version requires an argument\n' >&2
          exit 1
        fi
        version="$2"
        shift 2
        ;;
      --version=*)
        version="${1#--version=}"
        shift
        ;;
      --install-dir)
        if [ "$#" -lt 2 ]; then
          printf 'Error: --install-dir requires an argument\n' >&2
          exit 1
        fi
        install_dir="$2"
        shift 2
        ;;
      --install-dir=*)
        install_dir="${1#--install-dir=}"
        shift
        ;;
      --no-modify-path)
        no_modify_path=1
        shift
        ;;
      -h|--help)
        cat <<'EOF'
Install DevTools CLI standalone binary.

Usage:
  install.sh [options]

Options:
  --version <ver>       Install a specific release version (e.g. 0.1.0 or v0.1.0)
  --install-dir <dir>   Target installation directory (default: ~/.local/bin)
  --no-modify-path      Do not modify shell profile files to add install dir to PATH
  -h, --help            Show this help message
EOF
        exit 0
        ;;
      *)
        printf 'Error: Unknown option: %s\n' "$1" >&2
        exit 1
        ;;
    esac
  done

  os_raw="$(uname -s)"
  case "$os_raw" in
    Linux)
      os="linux"
      if ls /lib/ld-musl-*.so* >/dev/null 2>&1 || (command -v ldd >/dev/null 2>&1 && ldd --version 2>&1 | grep -qi musl); then
        printf 'Error: Alpine/musl Linux is not supported. DevTools requires glibc 2.17 or newer.\n' >&2
        exit 1
      fi
      ;;
    Darwin)
      os="darwin"
      ;;
    MINGW*|MSYS*|CYGWIN*)
      printf 'Error: Windows (%s) is not currently supported by install.sh.\n' "$os_raw" >&2
      exit 1
      ;;
    *)
      printf 'Error: Unsupported operating system: %s\n' "$os_raw" >&2
      exit 1
      ;;
  esac

  arch_raw="$(uname -m)"
  case "$arch_raw" in
    x86_64|amd64)
      arch="x64"
      if [ "$os" = "darwin" ] && command -v sysctl >/dev/null 2>&1; then
        if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || printf '0')" = "1" ]; then
          arch="arm64"
        fi
      fi
      ;;
    arm64|aarch64)
      arch="arm64"
      ;;
    *)
      printf 'Error: Unsupported architecture: %s\n' "$arch_raw" >&2
      exit 1
      ;;
  esac

  if ! command -v curl >/dev/null 2>&1; then
    printf 'Error: curl is required to download devtools.\n' >&2
    exit 1
  fi
  if ! command -v tar >/dev/null 2>&1; then
    printf 'Error: tar is required to extract devtools.\n' >&2
    exit 1
  fi

  release_base_url="${release_base_url%/}"

  if [ -z "$version" ]; then
    effective_url="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "${release_base_url}/latest")"
    tag="${effective_url##*/}"
    if [ -z "$tag" ] || [ "$tag" = "latest" ]; then
      printf 'Error: Failed to resolve latest release tag from %s/latest\n' "$release_base_url" >&2
      exit 1
    fi
  else
    case "$version" in
      v*) tag="$version" ;;
      *) tag="v${version}" ;;
    esac
  fi

  asset_name="devtools-${os}-${arch}.tar.gz"
  sums_url="${release_base_url}/download/${tag}/SHA256SUMS.txt"
  asset_url="${release_base_url}/download/${tag}/${asset_name}"

  tmp_dir="$(mktemp -d)"
  staged_bin=""
  cleanup() {
    rm -rf "$tmp_dir"
    if [ -n "$staged_bin" ] && [ -e "$staged_bin" ]; then
      rm -f "$staged_bin"
    fi
  }
  trap cleanup EXIT INT TERM

  printf 'Downloading devtools %s (%s)...\n' "$tag" "$asset_name"
  curl -fsSL "$sums_url" -o "${tmp_dir}/SHA256SUMS.txt"
  curl -fsSL "$asset_url" -o "${tmp_dir}/${asset_name}"

  expected_sha="$(awk -v target="$asset_name" '$2 == target || $2 == ("*" target) { print tolower($1); exit }' "${tmp_dir}/SHA256SUMS.txt")"
  if [ -z "$expected_sha" ]; then
    printf 'Error: Checksum for %s not found in SHA256SUMS.txt\n' "$asset_name" >&2
    exit 1
  fi

  if command -v sha256sum >/dev/null 2>&1; then
    actual_sha="$(sha256sum "${tmp_dir}/${asset_name}" | awk '{ print tolower($1) }')"
  elif command -v shasum >/dev/null 2>&1; then
    actual_sha="$(shasum -a 256 "${tmp_dir}/${asset_name}" | awk '{ print tolower($1) }')"
  else
    printf 'Error: sha256sum or shasum is required for integrity verification.\n' >&2
    exit 1
  fi

  if [ "$actual_sha" != "$expected_sha" ]; then
    printf 'Error: SHA-256 mismatch for %s (expected %s, got %s)\n' "$asset_name" "$expected_sha" "$actual_sha" >&2
    exit 1
  fi

  mkdir -p "$install_dir"
  install_dir="$(cd "$install_dir" && pwd -P)"
  tar -xzf "${tmp_dir}/${asset_name}" -C "$tmp_dir" devtools
  staged_bin="${install_dir}/.devtools.tmp.$$"
  cp "${tmp_dir}/devtools" "$staged_bin"
  chmod 0755 "$staged_bin"

  if ! "$staged_bin" --version >/dev/null 2>&1; then
    printf 'Error: Downloaded devtools binary failed --version smoke test.\n' >&2
    exit 1
  fi

  mv -f "$staged_bin" "${install_dir}/devtools"
  staged_bin=""
  printf 'Installed devtools %s to %s/devtools\n' "$tag" "$install_dir"

  if [ "$no_modify_path" != "1" ]; then
    case ":${PATH:-}:" in
      *":${install_dir}:"*)
        ;;
      *)
        configure_path "$install_dir" "$os"
        ;;
    esac
  fi
}

escape_posix_double_quoted() {
  # shellcheck disable=SC2016
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g; s/\$/\\$/g; s/`/\\`/g'
}

escape_fish_double_quoted() {
  # shellcheck disable=SC2016
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g; s/\$/\\$/g'
}

configure_path() {
  target_dir="$1"
  target_os="$2"
  shell_name="${SHELL:-}"
  shell_name="${shell_name##*/}"
  rc_file=""

  case "$shell_name" in
    zsh)
      rc_file="${ZDOTDIR:-${HOME}}/.zshrc"
      ;;
    bash)
      if [ "$target_os" = "darwin" ]; then
        rc_file="${HOME}/.bash_profile"
      else
        rc_file="${HOME}/.bashrc"
      fi
      ;;
    fish)
      fish_conf_dir="${XDG_CONFIG_HOME:-${HOME}/.config}/fish/conf.d"
      mkdir -p "$fish_conf_dir"
      rc_file="${fish_conf_dir}/devtools.fish"
      escaped_dir="$(escape_fish_double_quoted "$target_dir")"
      path_line="fish_add_path \"${escaped_dir}\""
      if [ ! -f "$rc_file" ] || ! grep -Fqx "$path_line" "$rc_file"; then
        printf '# devtools\n%s\n' "$path_line" >> "$rc_file"
        printf 'Added %s to PATH in %s\n' "$target_dir" "$rc_file"
      fi
      return 0
      ;;
    *)
      rc_file="${HOME}/.profile"
      ;;
  esac

  if [ -n "$rc_file" ]; then
    mkdir -p "$(dirname "$rc_file")"
    escaped_dir="$(escape_posix_double_quoted "$target_dir")"
    path_line="export PATH=\"${escaped_dir}:\$PATH\""
    if [ ! -f "$rc_file" ] || ! grep -Fqx "$path_line" "$rc_file"; then
      printf '\n# devtools\n%s\n' "$path_line" >> "$rc_file"
      printf 'Added %s to PATH in %s\n' "$target_dir" "$rc_file"
    fi
  fi
}

main "$@"
