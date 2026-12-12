# VODKA — Linux + AMD Radeon Edition

Native Linux + AMD Radeon port of [skuza-oss/vodka](https://github.com/skuza-oss/vodka) (synced with **v0.6.3**), built for **AMD RDNA 2 / 3 / 4 GPUs** (tested on **RX 9070 XT**) running **Mesa RADV + GE-Proton11-16+ + `umu-run`**.

> **Disclaimer:** This repository and its releases contain no game files, game code, assets, saves, caches, or proprietary SDK binaries. Supply your own copy of the title and install verified runtimes (`SDL3`, `AMD FidelityFX FSR`) inside the launcher's **Runtimes** tab. Replacement HLSL lives in [`shaders/replace/`](shaders/replace/README.md).

## Requirements

- **GPU:** AMD Radeon RX 6000 / 7000 / 9000 series (RDNA 2 / 3 / 4 with DXR/RT)
- **Driver:** Mesa RADV **26.3.1+**
- **Proton & Runner:** `umu-launcher` (`umu-run`) and **GE-Proton11-16+** (via ProtonUp-Qt or Steam `compatibilitytools.d`)
- **System Libraries:** `webkit2gtk-4.1`, `gtk3`, `libappindicator`

## Install

### Prebuilt Release (Recommended)

1. Download `vodka-linux-amd.zip` and `SHA256SUMS.txt` from **[Releases](https://github.com/atrawgn/new-larp/releases/latest)**.
2. Verify, extract, and install:
   ```bash
   sha256sum -c SHA256SUMS.txt
   unzip vodka-linux-amd.zip -d vodka-linux-amd
   cd vodka-linux-amd
   ./linux/install.sh
   ```
3. Launch **`GTA VI - Vodka - Linux`** from your app menu.
4. Set your game folder (`game_scarlett_master.exe`) under **Settings → Game & Paths**, install **SDL3** and **AMD FidelityFX FSR** in **Runtimes**, check **PC Setup**, then click **Play** (or **Prepare Shaders** once to pre-warm pipelines).

### Updating

Click **Check updates** (bottom-left of the launcher) → **Update & Restart**. The launcher downloads and SHA-256 verifies the latest release from this repo, updates `vodka-launcher`, `vodka.exe`, `shader-replace/`, and `linux/` in place, and restarts without touching your saves, settings, caches, or runtimes.

### Build From Source

```bash
# Arch / CachyOS dependencies
sudo pacman -S clang lld llvm cargo-xwin directx-shader-compiler umu-launcher webkit2gtk-4.1 gtk3 nodejs npm
rustup target add x86_64-pc-windows-msvc

git clone https://github.com/atrawgn/new-larp.git
cd new-larp
./linux/install.sh
```

### CLI Launch

```bash
./linux/setup.sh
./linux/run.sh --execute "/path/to/game/game_scarlett_master.exe"
```

Data and caches are stored in `~/.local/share/vodka` and `~/.cache/vodka` (optional overrides in `~/.config/vodka/linux.env`, see [`linux/config.example.env`](linux/config.example.env)).

## Key Features

- **Native Linux Launcher (`vodka-launcher`):** Tauri 2 / GTK3 GUI with **Graphics**, **Upscaling & Frame Gen**, **Controls**, **Game & Paths**, **Advanced**, Linux/RADV/Proton **PC Setup**, 13-language UI (including Arabic RTL), atomic save importer, live console & shader prep progress, and built-in auto-updater.
- **AMD RADV Fixes & RDNA 4 Tuning:**
  - Fixed open-mouth / facial deformation glitch on RADV (`0aa7934094794dbf` compute shader + globally coherent UAV views + partial-wave FP16 `half_sum`).
  - Native **FSR 4.1.1** upscaling (`PROTON_FSR4_UPGRADE=1`) + **FSR 2× Frame Generation** with closed-loop frame pacing.
  - **D4R (DLSS 3 / 4 / 4.5 on AMD Radeon):** Optional one-click install in **Runtimes** (or `./linux/setup.sh --d4r`) to run NVIDIA DLSS presets (`K`, `M`, `L`, `E`) on RX 6000/7000/9000 via `countervolts/d4r`.
  - **XeSS Frame Generation 2×–4×:** Unlocked 3×/4× Multi-Frame Generation (`LARP_XEFG_UNLOCK_MFG=1`, default on) for Intel XeSS SDK 3.x on AMD GPUs.
  - Full **Series X** profile and **Full** texture quality preserved on 12–16 GB+ AMD GPUs, Wave32 tuning, Wayland/XWayland mouse fix, and Proton/Wine stability guards.
- **Upstream VODKA v0.6.3 Sync:**
  - Responsive first-menu input during startup shader compilation, warm pipeline manifest, GPU BC texture detiling, smoother camera zoom & reduced aiming stalls, nightclub lighting & smoke fixes.
  - Built-in **VI-Ultrawide** + 16:10 resolutions, `.dll`/`.asi` mod loader, portable mode (`vodka-portable.txt`), live `bindings.ini` reloading, and post-processing toggles. See [CHANGELOG.md](CHANGELOG.md) for upstream history.

## In-Game Hotkeys

| Key | Action |
| --- | --- |
| `F5` | Force On-Foot toggle |
| `F6` | Lock / unlock cursor |
| `F7` | First-Person View |
| `F8` | Cycle vehicle camera auto-center (`auto` / `off` / `on`) |
| `F9` | Toggle performance overlay (FPS, frame time, VRAM) |
| `F10` | In-game Settings & live Controls menu |
| `[` / `]` | Adjust aim sensitivity live |
| `Alt+Enter` | Toggle Borderless / Windowed |

> Keep the in-game controller scheme (**Pause → Settings → Controls**) on **`Classic`** so PC keybinds and key-cap prompts match out of the box.

## License & Credits

Licensed under **GPL-3.0-or-later** — see [LICENSE](LICENSE).

- **VODKA** ([skuza-oss/vodka](https://github.com/skuza-oss/vodka)) — upstream base by **skuza** and contributors
- **Mhyster** — original Linux / AMD Radeon port and RADV / FSR 4 fixes
- **D4R & XeFG 3×/4× MFG** — [countervolts/d4r](https://github.com/countervolts/d4r) (DLSS on Radeon), [Schockgeber/freaky-larp-d4r](https://github.com/Schockgeber/freaky-larp-d4r), **freaky-larp**, and [zValiant/vodka-linux-amd-zen3](https://github.com/zValiant/vodka-linux-amd-zen3)
- **Upstream & community projects:** [VIctory](https://github.com/Marvisak/VIctory), [XCL](https://github.com/ivall/xcl), [Darner](https://git.gtahub.st/TrustNo1/Darner), [CNF-larp-GTA-6](https://github.com/roystonfernz21/CNF-larp-GTA-6), [gamingwithhomie/larp](https://github.com/gamingwithhomie/larp), [larpcity/larp](https://github.com/larpcity/larp), [recompdev/Tequila](https://github.com/recompdev/tequila), [VI-Ultrawide](https://github.com/outcome/VI-Ultrawide), [OceanDrive](https://oceanport.site/SpaYco/OceanDrive), GIMZZY, DropItLikeItsHot, MiniXS, and Boxon
