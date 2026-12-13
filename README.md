<p align="center">
  <img src="launcher/src-tauri/icons/icon.png" alt="FEFP logo" width="96" />
</p>

<h1 align="center">FEFP</h1>

<p align="center">
  Linux &amp; AMD Radeon runtime and desktop launcher for the title (Xbox Series build), built on <a href="https://github.com/skuza-oss/vodka">VODKA</a>.
</p>

<p align="center">
  <a href="https://github.com/atrawgn/FEFP/releases/latest">Download latest release</a> ·
  <a href="#install">Install</a> ·
  <a href="#what-changed-from-vodka">What's different</a> ·
  <a href="#hotkeys">Hotkeys</a> ·
  <a href="#license-and-credits">License</a>
</p>

<p align="center">
  <img src="docs/fefp-launcher.png" alt="FEFP Launcher v1.0.7 — Sumud Edition" width="920" />
</p>

---

FEFP started because running the game on Linux with an AMD Radeon RX 9070 (RDNA 4) took too much manual hacking — broken FSR 4 env flags, D4R frame-gen ghosting, 6-core CPU hitches in dense city areas, VRAM thrashing on RADV, and a launcher built around Windows/NVIDIA workflows.

This fork keeps the core translation work from upstream VODKA and adds a completely redesigned launcher, Linux/AMD-first defaults, anti-ghosting fixes across every upscaler and frame generator, and a Sumud startup shader-compile screen.

> **Note:** Nothing copyrighted is shipped here. No game files, saves, shader caches, or proprietary upscaler DLLs live in this repo or its releases. You supply your own copy of the game and download SDL3 / AMD FSR / optional D4R or XeSS locally from the **Runtimes** tab.

## What's different

- **Redesigned launcher (`fefp-launcher`):** Built from scratch visually (Sumud obsidian palette, keffiyeh-etched hero stage, top pill nav, 4 one-click profiles including a 6-core **City 60 Smooth** preset, live **Proton Runner** switcher with FSR 4 readiness badges right on the main screen, one-click shader cache clearing, and built-in SHA-256 self-updates).
- **Anti-ghosting fixes across all upscalers and FG paths:** Fixed missing reactive-mask `UAV -> SRV` barriers in DLSS/D4R and XeSS, wired XeSS's `RESPONSIVE_PIXEL_MASK`, added automatic camera-cut / teleport / hitch history resets across FSR, DLSS/D4R, XeSS, FSR FG, D4R DLSS-G, Streamline DLSS-G, and XeSS FG, and suppressed un-seeded reset frames in FSR FG.
- **AMD RDNA 2 / 3 / 4 tuning:** Automatic PCI ID detection configures FSR 4 (`PROTON_FSR4_UPGRADE` on RDNA 4, `PROTON_FSR4_RDNA3_UPGRADE` on RDNA 3, clean FSR 3.1 on RDNA 2), D4R Vulkan engine & full/lite DLSS-G defaults, Wave32 RT shadow/reflection shader fixes (ported from VODKA v0.7.0), and adaptive VRAM headroom so RADV doesn't spill into system RAM.
- **6-core CPU & city frame pacing:** Auto thread scaling (`subrender_workers = 0` picks 5–8 threads based on logical cores), capped in-world shader compile workers so gameplay threads don't starve, 75/25 spike-damped FG cadence, and a live **City Smoothness Guard** (`city_smoothness`) that gently trims crowds/traffic during heavy downtown CPU dips and restores them when FPS recovers.
- **AMD Anti-Lag 2 + F9 HUD + 6-tab F10 menu:** Native `IAmdExtAntiLagApi` support for Mesa RADV `VK_AMD_anti_lag` with a software pacing fallback, movable F9 telemetry HUD (GPU °C / W / MHz, CPU °C, frametime graph, latency), a 6-tab F10 menu with `Save & Restart`, and a centered Sumud shader-compile landing screen on startup.

## How it works

The title is not a native Linux binary. `fefp.exe` is a Windows PE (the `larp` runtime) running under Wine/Proton. The loader maps the Xbox title into that same process, so the title's x86-64 code runs natively while we replace the platform underneath it.

```mermaid
flowchart TD
    files["Title files<br/>game_scarlett_master.exe + DLLs"] --> umu["umu-run<br/>GE-Proton / Wine"]
    umu --> fefp["fefp.exe (larp)<br/>loader + HLE + D3D12 translation"]
    fefp --> loader["larp-loader<br/>maps the patched title PE<br/>into the same process"]
    loader --> title["Title x86-64 code<br/>runs natively under Wine"]
    title --> hle["larp-hle<br/>Xbox system APIs<br/>xmem, xgameruntime, input, files"]
    title --> game["larp-game<br/>title hooks: settings, prompts, denoisers"]
    title --> d3d["larp-gpu<br/>Xbox D3D12.X → host D3D12"]
    title --> shader["larp-shader<br/>Xbox DXBC / GFX10 → DXIL"]
    shader --> d3d
    d3d --> vkd3d["vkd3d-proton<br/>D3D12 → Vulkan"]
    vkd3d --> radv["Mesa RADV<br/>Vulkan driver"]
    radv --> gpu["AMD GPU"]
    hle --> host["Host Windows APIs<br/>via Wine → Linux syscalls"]
    uw["larp-ultrawide<br/>aspect-ratio mod"] -.-> title
    pace["Anti-Lag 2 / Reflex<br/>frame pacing"] -.-> vkd3d
```

1. **Title files** — your own copy of the game.
2. **umu-run + GE-Proton** — starts a Wine process and runs `fefp.exe`.
3. **larp-loader** — marks a copy of the Xbox PE as a DLL, maps it with the Windows loader, rebinds imports to `larp-hle`, and starts the original entry point.
4. **Title code** — the original x86-64 machine code, running natively in that Wine process. No CPU emulation.
5. **larp-hle / larp-game** — Xbox-only services (`xmem`, `xgameruntime`, input, files, threads) plus title-specific hooks and settings.
6. **larp-gpu + larp-shader** — Xbox D3D12.X command recording becomes host D3D12 calls; Xbox shaders are translated to DXIL first.
7. **vkd3d-proton → Mesa RADV → AMD GPU.**

The important difference from a native-loader flow: our loader is a Windows binary under Proton, not a native Linux process. The title still believes it is on Windows; only the platform and GPU layers are replaced.

## Requirements

- **GPU:** AMD Radeon RX 9000 (RDNA 4) tested. RX 6000 / 7000 (RDNA 2 / 3) and NVIDIA/Intel are untested — see the compatibility table below.
- **Driver:** Mesa RADV 26.3.1+ (26.3.2+ recommended for RDNA 4 RT & Anti-Lag 2)
- **Proton:** `umu-launcher` (`umu-run`) + **GE-Proton11-16+** (selectable directly on the Play screen)
- **Linux packages:** `webkit2gtk-4.1`, `gtk3`, `libappindicator`

### Compatibility

| Hardware | Status |
| --- | --- |
| RX 9070 / 9070 XT (RDNA 4, GFX1201) | **Tested** — RADV 26.3.x, GE-Proton 11-16+, 4K |
| RDNA 3 | **Untested / experimental** |
| RDNA 2 | **Untested / experimental** |
| NVIDIA / Intel | **Untested** |

Only RDNA 4 has been validated. RDNA 2/3 paths are implemented and need volunteer logs before they can be called supported; bug reports are welcome, support claims are not.

> **Known issue (v1.0.7):** bright night lamps can over-bloom into a large white orb. The fix is queued for v1.0.8.

## Install

### Release zip (easiest)

1. Grab `fefp-linux-amd.zip` and `SHA256SUMS.txt` from [Releases](https://github.com/atrawgn/FEFP/releases/latest).
2. Verify and install:
   ```bash
   sha256sum -c SHA256SUMS.txt
   unzip fefp-linux-amd.zip -d fefp-linux-amd
   cd fefp-linux-amd
   ./linux/install.sh
   ```
3. Launch **FEFP** from your app menu (installs to `~/Applications/FEFP`).
4. Point it at your game folder (`game_scarlett_master.exe`), pick your Proton version on the home screen, verify **SDL3** + **FSR** (or **D4R**) in **Runtimes**, and hit **Play**.

To update later, click the version pill in the top-right corner of the launcher. Your saves, `settings.ini`, Proton prefix, and runtimes stay untouched.

### Build from source (Arch / CachyOS)

```bash
sudo pacman -S clang lld llvm cargo-xwin directx-shader-compiler umu-launcher webkit2gtk-4.1 gtk3 nodejs pnpm
rustup target add x86_64-pc-windows-msvc

git clone https://github.com/atrawgn/FEFP.git
cd FEFP
./linux/install.sh
```

Existing `~/.local/share/vodka` saves, prefixes, and downloaded runtimes are detected automatically if you're coming from VODKA.

## Hotkeys

| Key | What it does |
| --- | --- |
| `F9` | Cycle Performance HUD (Off → Compact → Full) |
| `F10` | Open 6-tab Settings & Controls menu (`Save & Restart` supported) |
| `F5` | Force On-Foot |
| `F6` | Lock / unlock mouse cursor |
| `F7` | First-Person toggle |
| `F8` | Cycle vehicle camera auto-center |
| `[` / `]` | Adjust aim sensitivity live |
| `Alt+Enter` | Toggle Borderless / Windowed |

Leave the in-game controller layout on **Classic** so keyboard/mouse prompts line up properly.

## License and credits

FEFP is free software licensed under **GNU GPL-3.0-or-later** — see [LICENSE](LICENSE). It is a modified derivative of [skuza-oss/vodka](https://github.com/skuza-oss/vodka) and keeps all upstream GPLv3 obligations and notices intact.

Huge thanks to everyone whose work made this possible:
- [skuza-oss/vodka](https://github.com/skuza-oss/vodka) (upstream base, including v0.7.0 Wave32 RT shadow & reflection fixes)
- **Mhyster** for the original Linux / AMD RADV port
- [countervolts/d4r](https://github.com/countervolts/d4r) and [Schockgeber/freaky-larp-d4r](https://github.com/Schockgeber/freaky-larp-d4r) for DLSS / DLSS-G on Radeon
- [VGLALALA/vodka-rdna](https://github.com/VGLALALA/vodka-rdna), [recompdev/Tequila](https://github.com/recompdev/tequila), [zValiant/vodka-linux-amd-zen3](https://github.com/zValiant/vodka-linux-amd-zen3), [VIctory](https://github.com/Marvisak/VIctory), [XCL](https://github.com/ivall/xcl), [Darner](https://git.gtahub.st/TrustNo1/Darner), [CNF-larp-GTA-6](https://github.com/roystonfernz21/CNF-larp-GTA-6), [larpcity/larp](https://github.com/larpcity/larp), and [VI-Ultrawide](https://github.com/outcome/VI-Ultrawide)
