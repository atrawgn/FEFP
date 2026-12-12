#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd -P)"

OUT_DIR="$ROOT_DIR/dist"
SKIP_BUILD=0

usage() {
  cat <<'EOF'
Usage: linux/package-release.sh [options]

Build (if needed) and package vodka-linux-amd.zip + SHA256SUMS.txt for GitHub Releases
(consumed by the Linux launcher's built-in updater).

Options:
  --out <dir>     Output directory (default: ./dist)
  --skip-build    Skip building from source (use existing release build artifacts)
  -h, --help      Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT_DIR="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'error: unknown option: %s\n' "$1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  printf '==> Building vodka.exe and replacement shaders...\n'
  "$SCRIPT_DIR/build.sh"

  printf '==> Building native Linux launcher UI...\n'
  if command -v pnpm >/dev/null 2>&1; then
    (cd "$ROOT_DIR/launcher" && pnpm install --frozen-lockfile && pnpm run build)
  elif command -v npm >/dev/null 2>&1; then
    (cd "$ROOT_DIR/launcher" && npm install --no-package-lock && npm run build)
  else
    printf 'error: pnpm or npm is required to build launcher/src frontend.\n' >&2
    exit 1
  fi

  printf '==> Building native Linux launcher binary...\n'
  cargo build --release --manifest-path "$ROOT_DIR/launcher/src-tauri/Cargo.toml"
fi

LAUNCHER_BIN="$ROOT_DIR/launcher/src-tauri/target/release/larp-launcher"
VODKA_EXE="$ROOT_DIR/target/x86_64-pc-windows-msvc/release/vodka.exe"
SHADER_DIR="$ROOT_DIR/target/shader-replace"

for req in "$LAUNCHER_BIN" "$VODKA_EXE"; do
  if [[ ! -f "$req" ]]; then
    printf 'error: missing required build artifact: %s\n' "$req" >&2
    exit 1
  fi
done
if [[ ! -d "$SHADER_DIR" ]]; then
  printf 'error: missing compiled shader-replace directory: %s\n' "$SHADER_DIR" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
ZIP_PATH="$OUT_DIR/vodka-linux-amd.zip"
SUMS_PATH="$OUT_DIR/SHA256SUMS.txt"

printf '==> Packaging %s...\n' "$ZIP_PATH"
python3 - "$ROOT_DIR" "$ZIP_PATH" "$LAUNCHER_BIN" "$VODKA_EXE" "$SHADER_DIR" <<'PY'
import os, sys, zipfile

root, zip_path, launcher_bin, vodka_exe, shader_dir = sys.argv[1:6]

def add_file(zf, src, arcname, mode):
    info = zipfile.ZipInfo(arcname)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = (0o100000 | mode) << 16
    with open(src, "rb") as f:
        zf.writestr(info, f.read())

with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    add_file(zf, launcher_bin, "vodka-launcher", 0o755)
    add_file(zf, vodka_exe, "vodka.exe", 0o755)

    for name in sorted(os.listdir(shader_dir)):
        src = os.path.join(shader_dir, name)
        if os.path.isfile(src):
            add_file(zf, src, f"shader-replace/{name}", 0o644)

    linux_dir = os.path.join(root, "linux")
    for name in sorted(os.listdir(linux_dir)):
        if name == "package-release.sh":
            continue
        src = os.path.join(linux_dir, name)
        if os.path.isfile(src):
            mode = 0o755 if name.endswith(".sh") else 0o644
            add_file(zf, src, f"linux/{name}", mode)

    extras = [
        (os.path.join(root, "launcher/src-tauri/icons/icon.png"), "icon.png"),
        (os.path.join(root, "LICENSE"), "LICENSE"),
        (os.path.join(root, "README-LINUX-AMD.md"), "README-LINUX-AMD.md"),
        (os.path.join(root, "README.md"), "README.md"),
        (os.path.join(root, "CHANGELOG.md"), "CHANGELOG.md"),
    ]
    for src, arcname in extras:
        if os.path.isfile(src):
            add_file(zf, src, arcname, 0o644)
PY

(cd "$OUT_DIR" && sha256sum "vodka-linux-amd.zip" > "$SUMS_PATH")

VERSION="$(sed -n 's/^version = "\([^"]*\)"/\1/p' "$ROOT_DIR/launcher/src-tauri/Cargo.toml" | head -n 1)"
printf '\nPackaged Linux/AMD release v%s:\n' "${VERSION:-unknown}"
printf '  %s\n' "$ZIP_PATH"
printf '  %s\n' "$SUMS_PATH"
printf '\nUpload both files to a GitHub Release on atrawgn/new-larp (tag v%s):\n' "${VERSION:-unknown}"
printf '  gh release create v%s "%s" "%s" --title "VODKA v%s (Linux / AMD)"\n' \
  "${VERSION:-unknown}" "$ZIP_PATH" "$SUMS_PATH" "${VERSION:-unknown}"
