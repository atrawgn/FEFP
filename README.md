# VODKA v0.6.3 — Linux + AMD Radeon Edition

Native Linux + AMD Radeon port of [skuza-oss/vodka](https://github.com/skuza-oss/vodka) (synced with **v0.6.3**), built and tested for **AMD Radeon RX 9070 XT (RDNA 4 / GFX1201, 16 GB VRAM)** and RDNA 2/3/4 GPUs running **Mesa RADV + GE-Proton11-16+ + `umu-run`**.

**This repository and its release archive contain no original game files, game code, game assets, saves, caches, or proprietary SDK binaries.** Supply your own copy of the Xbox Series title and install verified runtimes (`SDL3` and `AMD FidelityFX FSR`) directly inside the launcher's **Runtimes** tab. The project is independent of the game's developer and publisher. Replacement HLSL lives under [`shaders/replace/`](shaders/replace/README.md).

## Requirements

- **GPU**: AMD Radeon RX 6000 / 7000 / 9000 series (RDNA 2 / 3 / 4 with DXR/RT; tested on **RX 9070 XT**).
- **Driver**: Mesa RADV **26.3.1+** (recommended for RDNA 4 RT stability).
- **Proton & Runner**: `umu-launcher` (`umu-run`) and **GE-Proton11-16+** (e.g. `GE-Proton11-17` via ProtonUp-Qt or Steam `compatibilitytools.d`).
- **System Libraries (for GUI launcher)**: `webkit2gtk-4.1`, `gtk3`, `libappindicator` (standard on Arch/CachyOS/Fedora/Ubuntu).

## Quick Install

### Option A — Prebuilt Release ZIP (Fastest)

1. Download `vodka-linux-amd.zip` and `SHA256SUMS.txt` from the **[Releases](https://github.com/atrawgn/new-larp/releases/latest)** page.
2. Verify the checksum, extract, and install:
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

### Updating

Once installed, open the launcher and click **Check updates** (bottom-left) → **Update & Restart**. The launcher checks GitHub Releases on `atrawgn/new-larp`, verifies `SHA256SUMS.txt`, updates `vodka-launcher`, `vodka.exe`, `shader-replace/`, and `linux/` in place (preserving your saves, settings, caches, and runtimes), and restarts automatically.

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

### Publishing a GitHub Release

Bump `version` in `launcher/src-tauri/Cargo.toml`, then push a matching `v*` tag (or run **Actions → Release Linux/AMD** manually):

```bash
git tag v0.6.4
git push origin v0.6.4
```

GitHub Actions automatically builds `vodka.exe`, replacement shaders, and `vodka-launcher`, then publishes `vodka-linux-amd.zip` and `SHA256SUMS.txt` to the release. To package locally instead, run `./linux/package-release.sh`.

## Highlights

- **Native Linux Desktop Launcher (`vodka-launcher`)**: Full Tauri 2 / GTK3 / WebKit2GTK port of VODKA's GUI with **Graphics**, **Upscaling & Frame Gen**, **Controls**, **Game & Paths**, **Advanced**, Linux/RADV/Proton **PC Setup**, 13-language UI (including Arabic RTL), save importer with atomic backups, live `vodka.exe` console + `Prepare Shaders` progress streaming, built-in SHA-256 verified **Auto-Updater**, and App Finder integration (**`GTA VI - Vodka - Linux`**).
- **Fixed Open-Mouth / Facial Deformation Glitch on AMD RADV**:
  - Dedicated SM 6.6 replacement shader [`0aa7934094794dbf.compute.hlsl`](shaders/replace/0aa7934094794dbf.compute.hlsl) (`CS_FormulaOperation`) caching the binary16 facial workspace in `groupshared` memory with uniform per-operation barriers.
  - `LARP_COHERENT_VIEWS=1` (default ON) marking UAV heap handles globally coherent + `written_too` guard in barriered read/write compute shaders, fixing AMD RDNA WGP cross-CU L0 cache staleness.
  - Partial-wave 16-bit float `half_sum()` lowering on 64-lane AMD waves + Wave64→Wave32 translation fallback.
- **RDNA 4 / RX 9070 XT Performance & Stability**:
  - Full **Series X** profile + **Full** texture quality preserved on 12–16 GB+ AMD GPUs.
  - Native **FSR 4.1.1** upscaling (`PROTON_FSR4_UPGRADE=1`) + **FSR 2× Frame Generation** (descending `4.0.1 → 3.1.6` provider fallback + sibling DLL full-path preload + closed-loop `LARP_FG_MIDFRAME=1` pacer).
  - `LARP_NATIVE_WAVE32=1`, RDNA native `v_fract_f32`, 4-worker texture event pool, `LARP_LATE_MOST=512`, 1M descriptor view heap cap, `LARP_TILES_AFTER_COPIES=1`, `LARP_ASYNC_COMPUTE=0` default on AMD/Wine, 64 MiB shader-compiler stacks (`LARP_WORKER_STACK_MB=64`), SEH compiler guard, Wine `MEM_MAPPED` fault filter, `LARP_TITLE_MEMORY=title`, Wayland/XWayland mouse fix (`LARP_MOUSE_RAW_THREAD=0`), and AZERTY positional input support.
- **Synced with Upstream VODKA v0.6.3**:
  - Responsive first-menu input during startup compilation and 16-pixel tile alignment for scaled reflection buffers.
  - Smoother camera zoom and reduced aiming stalls (`dstorage/inflate_cache`, GPU BC texture detiling `LARP_GPU_DETILE`, VRAM-pressure texture heap compaction, alias-pool memory sharing, DXIL shedding after warmup).
  - Warm Pipeline Manifest (`warm-manifest-v1.bin`) for fast warm startups, nightclub lighting fix, red/orange smoke fix, built-in **VI-Ultrawide** + 16:10 resolutions, `.dll`/`.asi` mod loader, portable mode (`vodka-portable.txt`), live `bindings.ini` reloading, and post-processing toggles (Motion Blur, Depth of Field, Vignette, Aim Vignette, Dark Edges, Heat Haze).

## Useful In-Game Hotkeys

- `F5` — Force On-Foot toggle
- `F6` — Cursor lock/unlock
- `F7` — First-Person View
- `F8` — Cycle vehicle camera auto-center (`auto` / `off` / `on`)
- `F9` — Toggle Performance Overlay (FPS, frame time, VRAM)
- `F10` — In-game Settings & live Controls menu
- `[` / `]` — Adjust Aim Sensitivity live
- `Alt+Enter` — Toggle Borderless / Windowed

> **In-game controller scheme:** Keep **Pause → Settings → Controls** set to **`Classic`** so `Shift` = Sprint, `Ctrl` = Crouch, `Space` = Jump/Handbrake, `R` = Reload, `Q` = Cover, and PC key-cap prompts match out of the box.

## License and Credits

VODKA is licensed under **GPL-3.0-or-later**. Third-party source retains its upstream notices. Publish each binary release alongside equivalent access to the complete corresponding source for that exact build at no additional charge, including its build scripts, shader sources, and launcher sources when applicable. See [LICENSE](LICENSE) and [GPLv3 section 6](https://www.gnu.org/licenses/gpl-3.0.html#section6).

- **VODKA (upstream)**, by **skuza** and contributors — primary upstream base ([skuza-oss/vodka](https://github.com/skuza-oss/vodka)).
- **Mhyster** — original Linux/AMD Radeon port, native Linux launcher adaptation, and RADV/FSR 4 fixes.
- **VIctory**, by Marvisak and contributors — original Xbox Series compatibility layer ([VIctory](https://github.com/Marvisak/VIctory)).
- **XCL**, by ivall and contributors — reference for title behavior ([XCL](https://github.com/ivall/xcl)).
- **Darner**, by TrustNo1 and contributors — mouse/keyboard bindings, 1:1 mouse look, map/menu hooks, and post-processing toggles ([Darner](https://git.gtahub.st/TrustNo1/Darner)).
- **larp (CNF build)** ([CNF-larp-GTA-6](https://github.com/roystonfernz21/CNF-larp-GTA-6)), **Community Enhanced larp** ([gamingwithhomie/larp](https://github.com/gamingwithhomie/larp)), **upstream `larpcity/larp`** ([larpcity/larp](https://github.com/larpcity/larp)), **recompdev/Tequila** ([recompdev/tequila](https://github.com/recompdev/tequila)), **VI-Ultrawide** ([outcome/VI-Ultrawide](https://github.com/outcome/VI-Ultrawide)), **OceanDrive** ([OceanDrive](https://oceanport.site/SpaYco/OceanDrive)), **GIMZZY** (`GimzzyLarpSrcV3.0.0`), **DropItLikeItsHot**, **MiniXS**, and **Boxon**.
