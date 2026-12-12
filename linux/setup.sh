#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=/dev/null
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(vodka_repo_root)"
vodka_load_config "$REPO_ROOT"

CHECK_ONLY=0
SKIP_D3DCOMPILER=0
SKIP_FSR=0
SETUP_D4R=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check) CHECK_ONLY=1; shift ;;
    --skip-d3dcompiler) SKIP_D3DCOMPILER=1; shift ;;
    --skip-fsr) SKIP_FSR=1; shift ;;
    --d4r) SETUP_D4R=1; shift ;;
    -h|--help)
      cat <<'EOF'
Usage: linux/setup.sh [--check] [--skip-d3dcompiler] [--skip-fsr] [--d4r]

Prepares runtime directories, Proton prefix, native d3dcompiler_47.dll,
Win11 AppDefaults for vodka.exe (AMD FSR Frame Generation), FSR 4 DLLs,
and optionally D4R (--d4r: DLSS 3/4/4.5 on AMD Radeon via countervolts/d4r).
EOF
      exit 0
      ;;
    *) printf 'error: unknown option: %s\n' "$1" >&2; exit 1 ;;
  esac
done

GPU_VENDOR="$(vodka_detect_gpu)"
PROTON_DIR="$(vodka_find_proton || true)"
AMD_FILTER="$(vodka_detect_amd_device_filter || true)"

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  printf 'VODKA Linux/AMD setup check\n'
  printf '  root:          %s\n' "$REPO_ROOT"
  printf '  data dir:      %s\n' "$LARP_LINUX_DATA"
  printf '  cache dir:     %s\n' "$LARP_LINUX_CACHE"
  printf '  wineprefix:    %s\n' "$WINEPREFIX"
  printf '  gpu:           %s%s\n' "$GPU_VENDOR" "${AMD_FILTER:+ (dGPU filter: $AMD_FILTER)}"
  printf '  proton:        %s\n' "${PROTON_DIR:-MISSING}"
  printf '  fsr4 proton:   %s\n' "$([[ -n "$PROTON_DIR" ]] && vodka_proton_has_fsr4 "$PROTON_DIR" && echo yes || echo no)"
  printf '  umu-run:       %s\n' "$(command -v umu-run || echo MISSING)"
  printf '  prefix init:   %s\n' "$([[ -f "$WINEPREFIX/pfx/system.reg" ]] && echo yes || echo no)"
  printf '  d3dcompiler:   %s\n' "$(vodka_has_old_d3dcompiler && echo outdated-2013 || (vodka_has_native_d3dcompiler && echo native-ok || echo missing))"
  printf '  vodka win11:   %s\n' "$(vodka_has_win11_appdefault "$WINEPREFIX/pfx/user.reg" vodka.exe && echo yes || echo no)"
  if [[ "$GPU_VENDOR" == "amd" ]]; then
    printf '  d4r (DLSS):    %s\n' "$(vodka_d4r_ready "$LARP_LINUX_D4R_DIR" 2>/dev/null && echo "ready ($LARP_LINUX_D4R_DIR)" || echo 'not installed (run linux/setup.sh --d4r)')"
  fi
  exit 0
fi

if ! command -v umu-run >/dev/null 2>&1; then
  printf 'error: umu-run is required (install umu-launcher).\n' >&2
  exit 1
fi
if [[ -z "$PROTON_DIR" ]]; then
  printf 'error: no compatible Proton installation found (install GE-Proton 11-16+ or set PROTONPATH).\n' >&2
  exit 1
fi

mkdir -p \
  "$LARP_LINUX_DATA/data" \
  "$LARP_LINUX_FSR_DIR" \
  "$WINEPREFIX" \
  "$LARP_LINUX_CACHE/dstorage" \
  "$LARP_LINUX_CACHE/images" \
  "$LARP_LINUX_CACHE/pipelines" \
  "$LARP_LINUX_CACHE/shaders"

export GAMEID="${GAMEID:-umu-default}"
export PROTONPATH="$PROTON_DIR"

if [[ ! -f "$WINEPREFIX/pfx/system.reg" ]]; then
  printf 'Initializing Proton prefix at %s...\n' "$WINEPREFIX"
  umu-run cmd /c exit 0
fi

if [[ "$SKIP_D3DCOMPILER" -eq 0 ]]; then
  if ! vodka_has_native_d3dcompiler; then
    printf 'Installing native Microsoft d3dcompiler_47.dll into %s/pfx...\n' "$WINEPREFIX"
    WINEPREFIX="$WINEPREFIX/pfx" winetricks -q d3dcompiler_47
  fi
fi

if ! vodka_has_win11_appdefault "$WINEPREFIX/pfx/user.reg" vodka.exe; then
  printf 'Setting Windows 11 AppDefaults for vodka.exe in %s...\n' "$WINEPREFIX"
  umu-run reg add 'HKCU\Software\Wine\AppDefaults\vodka.exe' /v Version /t REG_SZ /d win11 /f >/dev/null
fi

if [[ "$GPU_VENDOR" == "amd" && "$SKIP_FSR" -eq 0 ]]; then
  if [[ -f "$LARP_LINUX_FSR_DIR/amd_fidelityfx_loader_dx12.dll" ]]; then
    printf 'FidelityFX DLLs already present in %s (preserving existing FSR 4/3.1 DLLs).\n' "$LARP_LINUX_FSR_DIR"
  elif [[ -f "$REPO_ROOT/fsr/amd_fidelityfx_loader_dx12.dll" ]]; then
    printf 'FidelityFX DLLs bundled in %s/fsr.\n' "$REPO_ROOT"
  elif [[ -f "$HOME/.local/share/larp/fsr/amd_fidelityfx_loader_dx12.dll" ]]; then
    cp -n "$HOME/.local/share/larp/fsr/"*.dll "$LARP_LINUX_FSR_DIR/"
    printf 'Copied existing FidelityFX DLLs from ~/.local/share/larp/fsr to %s.\n' "$LARP_LINUX_FSR_DIR"
  fi
fi

if [[ "$SETUP_D4R" -eq 1 ]]; then
  D4R_ZIP_URL='https://github.com/countervolts/d4r-nightly/releases/download/linux.11.30/d4r-nightly.20261130.zip'
  D4R_ZIP_SHA256='5cf2b5a00e276122f88b5dfc725932b82edf1516039ed1318fc6376a539ad5bb'
  if [[ "$GPU_VENDOR" != "amd" ]]; then
    printf 'warning: --d4r is for AMD Radeon GPUs (detected %s); skipping.\n' "$GPU_VENDOR" >&2
  else
    d4r_zip="$LARP_LINUX_CACHE/d4r-nightly.20261130.zip"
    mkdir -p "$LARP_LINUX_CACHE" "$LARP_LINUX_D4R_DIR"
    if ! printf '%s  %s\n' "$D4R_ZIP_SHA256" "$d4r_zip" | sha256sum -c --status 2>/dev/null; then
      printf '==> D4R [1/4] Downloading d4r nightly 2026-11-30 (~310 MB)...\n'
      if ! curl -fL --retry 3 "$D4R_ZIP_URL" -o "$d4r_zip.part" \
          || ! printf '%s  %s\n' "$D4R_ZIP_SHA256" "$d4r_zip.part" | sha256sum -c --status; then
        rm -f "$d4r_zip.part"
        printf 'error: failed to download d4r or SHA-256 mismatch.\n' >&2
        exit 1
      fi
      mv "$d4r_zip.part" "$d4r_zip"
    else
      printf '==> D4R [1/4] Archive already downloaded (SHA-256 verified).\n'
    fi
    printf '==> D4R [2/4] Unpacking into %s...\n' "$LARP_LINUX_D4R_DIR"
    if [[ ! -f "$LARP_LINUX_D4R_DIR/install.sh" ]]; then
      if command -v unzip >/dev/null 2>&1; then
        unzip -q -o "$d4r_zip" -d "$LARP_LINUX_D4R_DIR"
      else
        python3 -m zipfile -e "$d4r_zip" "$LARP_LINUX_D4R_DIR"
      fi
    fi
    printf '==> D4R [3/4] Running d4r installer (fetches NVIDIA DLSS files and compiles GPU kernels; takes a few minutes)...\n'
    (cd "$LARP_LINUX_D4R_DIR" && bash install.sh --yes)
    printf '==> D4R [4/4] Configuring d4r.ini for VODKA...\n'
    d4r_ini="$LARP_LINUX_D4R_DIR/d4r/d4r.ini"
    if [[ -f "$d4r_ini" ]]; then
      vodka_ini_set "$d4r_ini" DLSS Model game
      if vodka_has_rdna4; then
        vodka_ini_set "$d4r_ini" Engine Enabled false
      else
        vodka_ini_set "$d4r_ini" Engine Enabled auto
      fi
      vodka_ini_set "$d4r_ini" Kernels NativeKernels on
      vodka_ini_set "$d4r_ini" Kernels NativeFp8 on
      vodka_ini_set "$d4r_ini" Kernels Fp8Wmma true
    fi
    if [[ -f "$LARP_LINUX_D4R_DIR/d4r/fg/dlssg/nvngx.dll_dlssg_host.dll" && -f "$LARP_LINUX_D4R_DIR/d4r/nvngx.dll" ]]; then
      cp -f "$LARP_LINUX_D4R_DIR/d4r/nvngx.dll" "$LARP_LINUX_D4R_DIR/d4r/d4r_dlssg_next.dll"
    fi
    vodka_d4r_ready "$LARP_LINUX_D4R_DIR" || exit 1
    printf 'D4R ready in %s.\n' "$LARP_LINUX_D4R_DIR"
  fi
fi

printf 'VODKA Linux/AMD setup complete.\n'
