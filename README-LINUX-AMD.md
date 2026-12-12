# VODKA v0.6.3 — Linux + AMD Radeon Edition (RDNA 4 / Mesa RADV)

Native Linux + AMD Radeon port of [skuza-oss/vodka](https://github.com/skuza-oss/vodka) (synced with **v0.6.3**), built and verified for **AMD Radeon RX 9070 XT (RDNA 4 / GFX1201, 16 GB VRAM)** and RDNA 2/3/4 GPUs running **Mesa RADV + GE-Proton11-16+ + `umu-run`**.

**This repository and its release archive contain no game files, game assets, saves, caches, or proprietary SDK binaries.** Supply your own copy of the Xbox Series title and install verified runtimes (`SDL3` and `AMD FidelityFX FSR`) directly inside the launcher's **Runtimes** tab.

## Highlights

- **Native Linux Desktop Launcher (`vodka-launcher`)**: Full Tauri 2 / GTK3 / WebKit2GTK port of VODKA's GUI with all settings tabs (**Graphics**, **Upscaling & Frame Gen**, **Keybinds**, **Game & Paths**, **Advanced**), Linux/RADV/Proton **PC Setup**, multi-language UI, save importer, live `vodka.exe` console + `Prepare Shaders` progress streaming, and one-click App Finder integration (**`GTA VI - Vodka - Linux`**).
- **Fixed Open-Mouth / Facial Deformation Glitch on AMD RADV**:
  - Added dedicated SM 6.6 replacement shader [`0aa7934094794dbf.compute.hlsl`](shaders/replace/0aa7934094794dbf.compute.hlsl) (`CS_FormulaOperation`) caching the binary16 facial workspace in `groupshared` memory with uniform per-operation barriers (ported from `larpcity/larp@ac461f8`).
  - Added `LARP_COHERENT_VIEWS=1` (default ON) marking UAV heap handles globally coherent + `written_too` guard in barriered read/write compute shaders, fixing AMD RDNA WGP cross-CU L0 cache staleness (`#1119`).
  - Added partial-wave 16-bit float `half_sum()` lowering on 64-lane AMD waves + Wave64→Wave32 translation fallback.
- **Synced with Upstream VODKA v0.6.3 (including v0.6.0–v0.6.2)**:
  - **Responsive first-menu input during startup compilation** (#756, #781) while keeping render-phase loading barriers before gameplay, plus **16-pixel tile alignment** for scaled reflection buffers (#807).
  - **Smoother camera zoom & reduced aiming stalls**: decoded zlib working-set cache (`dstorage/inflate_cache`), improved texture streaming, and non-blocking rendering threads.
  - **GPU BC texture detiling (`LARP_GPU_DETILE`)**, VRAM-pressure texture heap compaction, alias-pool memory sharing, DXIL shedding after warmup, and RT/shoreline visual fixes.
  - **Nightclub lighting fix** (v0.6.1 retired `6697dff15287e544.compute`) and **blocking-dispatch / prior-draw PSO preloading** before opening cutscenes.
  - **13-language localized launcher** (including Arabic RTL + automatic Linux/Windows system display language detection), safe save importer with atomic backups, portable mode (`vodka-portable.txt`), and live `bindings.ini` reloading.
  - **Warm Pipeline Manifest** (`warm-manifest-v1.bin`) for ~10-second warm startups, **red/orange smoke fix**, **16:10 resolutions**, and **van slim-jim mouse input** without holding Alt.
- **RDNA 4 / RX 9070 XT Performance & Stability**:
  - Full **Series X** profile + **Full** texture quality preserved on 12–16 GB+ AMD GPUs.
  - Native **FSR 4.1.1** upscaling (`PROTON_FSR4_UPGRADE=1`) + **FSR 2× Frame Generation** (descending `4.0.1 → 3.1.6` provider fallback + sibling DLL full-path preload + closed-loop `LARP_FG_MIDFRAME=1` pacer).
  - `LARP_NATIVE_WAVE32=1` + RDNA native `v_fract_f32` + 4-worker texture event pool + `LARP_LATE_MOST=512`.
  - 1M descriptor view heap cap matching compiled replacement shaders, `LARP_TILES_AFTER_COPIES=1` sparse-tile sync, `LARP_ASYNC_COMPUTE=0` default on AMD/Wine, 64 MiB shader-compiler stacks (`LARP_WORKER_STACK_MB=64`), SEH compiler guard, Wine `MEM_MAPPED` fault filter, `LARP_TITLE_MEMORY=title`, Wayland/XWayland mouse fix (`LARP_MOUSE_RAW_THREAD=0`), and AZERTY positional input support.

## Requirements (Linux / AMD)

- **GPU**: AMD Radeon RX 6000 / 7000 / 9000 series (RDNA 2 / 3 / 4 with DXR/RT; tested on **RX 9070 XT**).
- **Driver**: Mesa RADV **26.3.1+** (recommended for RDNA 4 RT stability).
- **Proton & Runner**: `umu-launcher` (`umu-run`) and **GE-Proton11-16+** (e.g. `GE-Proton11-17` via ProtonUp-Qt or Steam `compatibilitytools.d`).
- **System Libraries (for GUI launcher)**: `webkit2gtk-4.1`, `gtk3`, `libappindicator` (standard on Arch/CachyOS/Fedora/Ubuntu).

## Quick Install

### Option A — Prebuilt Release ZIP (Fastest)

1. Download `vodka-linux-amd.zip` and `SHA256SUMS.txt` from the **[Releases](https://github.com/atrawgn/new-larp/releases/latest)** page.
2. Verify, extract, and run the installer:
   ```bash
   sha256sum -c SHA256SUMS.txt
   unzip vodka-linux-amd.zip -d vodka-linux-amd
   cd vodka-linux-amd
   ./linux/install.sh
   ```
3. Open your desktop app finder and launch **`GTA VI - Vodka - Linux`**.
4. In **Settings → Game & Paths**, select your folder containing `game_scarlett_master.exe`.
5. In **Runtimes**, click **Install** for **SDL3** and **AMD FidelityFX FSR** (or import your AMD-signed FSR 4 DLLs).
6. In **PC Setup**, verify everything is green, then click **Play** (or **Prepare Shaders** once to pre-warm pipelines).
7. To update later, click **Check updates → Update & Restart** in the launcher.

### Option B — Build From Source

Install build dependencies (Arch / CachyOS example):
```bash
sudo pacman -S clang lld llvm cargo-xwin directx-shader-compiler umu-launcher webkit2gtk-4.1 gtk3 nodejs npm
rustup target add x86_64-pc-windows-msvc
```

Clone and run the one-command build + install script:
```bash
git clone https://github.com/atrawgn/new-larp.git
cd new-larp
./linux/install.sh
```

### Option C — CLI Launch

```bash
./linux/setup.sh
./linux/run.sh --execute "/path/to/Grand Theft Auto VI/game/game_scarlett_master.exe"
```

## Useful In-Game Hotkeys

- `F9` — Toggle Performance Overlay (FPS, frame time, VRAM)
- `F10` — In-game Settings & Controls menu
- `Alt+Enter` — Toggle Borderless / Windowed
