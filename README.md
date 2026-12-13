<div align="center">
  <img src="launcher/src-tauri/icons/icon.png" alt="FEFP Emblem" width="120" />
  <h1>FEFP</h1>
  <p><strong>High-Performance Linux / AMD Radeon &amp; PC Runtime, Command-Deck Launcher, and Live Hardware Telemetry Suite</strong></p>
  <p>
    <a href="https://github.com/atrawgn/FEFP/releases/latest">Latest Release</a> ·
    <a href="#install">Quick Install</a> ·
    <a href="#whats-new-in-fefp">Features</a> ·
    <a href="#in-game-hotkeys">Hotkeys</a>
  </p>
</div>

---

**FEFP** is a standalone, performance-engineered runtime (`fefp.exe`) and native desktop launcher (`fefp-launcher`) built for **AMD RDNA 2 / 3 / 4 GPUs** (tested on **Radeon RX 9070 / 9070 XT** with **Mesa RADV + GE-Proton11-16+ + `umu-run`**) and PC hardware.

> **Disclaimer:** This repository and its releases contain no game files, game code, assets, saves, caches, or proprietary SDK binaries. Supply your own copy of the title and install verified runtimes (`SDL3`, `AMD FidelityFX FSR`, optional `D4R` / `XeSS`) inside the launcher's **Runtimes** tab. Replacement HLSL lives in [`shaders/replace/`](shaders/replace/README.md).

## What's New in FEFP

- **Original FEFP Command-Deck Launcher (`fefp-launcher`):**
  - Distinct **Sumud** visual identity (deep obsidian glass, chalk white, brave crimson, heritage emerald) with custom Palette Studio & 13-language UI (including Arabic RTL).
  - **2-Column Bento Command Dashboard** with embedded Play stage, **3 One-Click Play Profiles** (`Competitive`, `Balanced`, `Max Fidelity`), tactile quick-tune tiles, live hardware/stack readiness pills, **Global Settings Search** (`Ctrl+K`), integrated Runtime Install Console, and built-in SHA-256 auto-updater (`atrawgn/FEFP`).
  - **Zero-Loss Migration:** Automatically detects and migrates existing configs, saves, Proton prefixes, and downloaded D4R/FSR runtimes so you lose nothing.
- **Hardware AMD Radeon Anti-Lag 2 + End-to-End Latency Pacing:**
  - Native `IAmdExtAntiLagApi` COM integration targeting Mesa RADV `VK_AMD_anti_lag` (and AMD Adrenalin on Windows) for minimal input-to-GPU latency, with automatic software JIT pacing fallback and real-time latency measurement.
- **Pro-Gamer F9 Hardware Telemetry HUD:**
  - Live Linux/Proton sysfs hardware sensors (**GPU busy %, edge & junction/hotspot °C, board power W, GPU clock MHz, CPU package °C**), frametime graph, 1% / 0.1% / max lows, Anti-Lag 2 / Reflex latency readout, VRAM/RAM breakdown, reusable 2-slot GPU texture ring (zero HUD allocation churn), and **live movable screen corners** (`Top-Left`, `Top-Right`, `Bottom-Left`, `Bottom-Right`).
- **Redesigned 6-Tab F10 In-Game Menu:**
  - Organized gamer tabs: **`Display · Upscaling · Visuals · Controls · Untested · Apply`** with pending restart badges, live F9 HUD corner switcher, live key rebinding, and **`Save & Restart Game`** automatic relaunch.
- **D4R (DLSS 4 / 4.5 + Frame Gen on AMD), Native FSR 4 & Stutter Elimination:**
  - Full Streamline **D4R DLSS-G** frame generation + DLSS presets (`K`, `M`, `L`, `J`, `E`…) on RDNA 3/4, plus native FP8 **FSR 4** (`PROTON_FSR4_UPGRADE=1`) + **FSR 2× FG**.
  - Linux/Wine **10% VRAM headroom reservation** (`cardmem`) to prevent AMDGPU TTM PCIe thrashing, throttled mip compaction with backoff, and **8 ms bounded live PSO waits** with background compilation to eliminate traversal hitches.
  - AMD RADV facial deformation fix (`0aa7934094794dbf` + `LARP_COHERENT_VIEWS=1`), Wave32 tuning, Wayland/XWayland raw-mouse fix, and full Series X texture preservation on 12–16 GB+ GPUs.

## Requirements

- **GPU:** AMD Radeon RX 6000 / 7000 / 9000 series (RDNA 2 / 3 / 4 with DXR/RT) or compatible DX12 GPU
- **Driver:** Mesa RADV **26.3.1+** (recommended **26.3.2+** for `VK_AMD_anti_lag` + RDNA 4 RT)
- **Proton & Runner:** `umu-launcher` (`umu-run`) and **GE-Proton11-16+** (via ProtonUp-Qt or Steam `compatibilitytools.d`)
- **System Libraries:** `webkit2gtk-4.1`, `gtk3`, `libappindicator`

## Install

### Prebuilt Release (Recommended)

1. Download `fefp-linux-amd.zip` and `SHA256SUMS.txt` from **[Releases](https://github.com/atrawgn/FEFP/releases/latest)**.
2. Verify, extract, and install:
   ```bash
   sha256sum -c SHA256SUMS.txt
   unzip fefp-linux-amd.zip -d fefp-linux-amd
   cd fefp-linux-amd
   ./linux/install.sh
   ```
3. Launch **`FEFP`** from your desktop app menu (installed to `~/Applications/FEFP`).
4. Pick your game folder (`game_scarlett_master.exe`), verify **SDL3** and **AMD FidelityFX FSR** (or **D4R**) in **Runtimes**, pick a **One-Click Profile**, and click **Play**.

### Updating

Click the version pill (`v1.0.0`) in the FEFP top bar → **Update & Restart**. FEFP downloads and SHA-256 verifies the latest release from `atrawgn/FEFP`, updates `fefp-launcher`, `fefp.exe`, `shader-replace/`, and `linux/` in place, and restarts without touching saves, settings, caches, or runtimes.

### Build From Source

```bash
# Arch / CachyOS dependencies
sudo pacman -S clang lld llvm cargo-xwin directx-shader-compiler umu-launcher webkit2gtk-4.1 gtk3 nodejs pnpm
rustup target add x86_64-pc-windows-msvc

git clone https://github.com/atrawgn/FEFP.git
cd FEFP
./linux/install.sh
```

### CLI Launch

```bash
./linux/setup.sh
./linux/run.sh --execute "/path/to/game/game_scarlett_master.exe"
```

Data and caches live in `~/.local/share/fefp` and `~/.cache/fefp` (existing `~/.local/share/vodka` saves/prefixes/runtimes are preserved automatically).

## In-Game Hotkeys

| Key | Action |
| --- | --- |
| `F9` | Cycle FEFP Performance HUD (Off → Compact → Full with GPU W/°C/MHz, CPU °C, Anti-Lag 2 latency & frametime graph) |
| `F10` | Open FEFP 6-tab Settings & Controls menu (`Display · Upscaling · Visuals · Controls · Untested · Apply`) |
| `F5` | Force On-Foot toggle |
| `F6` | Lock / unlock cursor |
| `F7` | First-Person View |
| `F8` | Cycle vehicle camera auto-center (`auto` / `off` / `on`) |
| `[` / `]` | Adjust aim sensitivity live |
| `Alt+Enter` | Toggle Borderless / Windowed |

> Keep the in-game controller scheme (**Pause → Settings → Controls**) on **`Classic`** so PC keybinds and key-cap prompts match out of the box.

## License & Credits

Licensed under **GPL-3.0-or-later** — see [LICENSE](LICENSE).

FEFP builds upon open-source upstream work and community research:
- **Upstream base:** [skuza-oss/vodka](https://github.com/skuza-oss/vodka) and **Mhyster**'s Linux / AMD Radeon RADV port
- **D4R & GPU upscaling/FG research:** [countervolts/d4r](https://github.com/countervolts/d4r), [Schockgeber/freaky-larp-d4r](https://github.com/Schockgeber/freaky-larp-d4r), [zValiant/vodka-linux-amd-zen3](https://github.com/zValiant/vodka-linux-amd-zen3)
- **Community projects:** [VIctory](https://github.com/Marvisak/VIctory), [XCL](https://github.com/ivall/xcl), [Darner](https://git.gtahub.st/TrustNo1/Darner), [CNF-larp-GTA-6](https://github.com/roystonfernz21/CNF-larp-GTA-6), [larpcity/larp](https://github.com/larpcity/larp), [recompdev/Tequila](https://github.com/recompdev/tequila), [VI-Ultrawide](https://github.com/outcome/VI-Ultrawide), [OceanDrive](https://oceanport.site/SpaYco/OceanDrive), and MiniXS
