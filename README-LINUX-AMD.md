# FEFP — Linux + AMD Radeon Guide (RDNA 4 tested · RDNA 2 / 3 untested · Mesa RADV)

Native Linux + AMD Radeon runtime (`fefp.exe`) and desktop launcher (`fefp-launcher`), tested on **AMD Radeon RX 9070 / 9070 XT (RDNA 4 / GFX1201, 16 GB VRAM)** running **Mesa RADV 26.3.2+**, **GE-Proton11-16+**, and **`umu-run`**. RDNA 3 and RDNA 2 code paths exist but are **untested**; NVIDIA and Intel are also untested.

**This repository and its release archive contain no title files, title assets, saves, caches, or proprietary SDK binaries.** Supply your own copy of the title and install verified runtimes (`SDL3`, `AMD FidelityFX FSR`, optional `D4R` / `XeSS`) inside FEFP's **Runtimes** tab.

## Highlights

- **FEFP Command-Deck Launcher (`fefp-launcher`)**: Native Tauri 2 / GTK3 / WebKit2GTK app with **Sumud** Bento Dashboard, 5 one-click play profiles (`4K60 Base`, `Competitive`, `Balanced`, `Max Fidelity`, `City 60 Smooth`), global settings search (`Ctrl+K`), Linux/RADV/Proton **PC Setup**, 13-language localization, runtime install console, and one-click App Finder integration (**`FEFP`**).
- **AMD Radeon Anti-Lag 2 (`VK_AMD_anti_lag`)**: Hardware low-latency frame pacing via `IAmdExtAntiLagApi` through Proton/Mesa RADV with real-time input-to-GPU latency telemetry.
- **Pro-Gamer F9 HUD & 6-Tab F10 Menu**: Live sysfs GPU power (W), edge + hotspot temps (°C), GPU clock (MHz), GPU busy %, CPU temp (°C), frametime graph, movable HUD corners, and `Save & Restart Game` auto-relaunch.
- **VRAM Headroom & Traversal Stutter Fixes**: 10% Linux/Wine VRAM headroom cushion preventing AMDGPU TTM PCIe thrashing, throttled mip compaction, reusable 2-slot GPU overlay texture ring, and 8 ms bounded live PSO waits.
- **FSR 4 + D4R (DLSS 4 / 4.5 + DLSS-G) + RADV Fixes**: Native FP8 FSR 4 (`PROTON_FSR4_UPGRADE=1`), FSR 2× FG, Streamline D4R DLSS-G (tested on RDNA 4; RDNA 3 untested), open-mouth facial shader fix (`0aa7934094794dbf` + `LARP_COHERENT_VIEWS=1`), Wave32 tuning, and Wayland/XWayland mouse fix.

## Quick Install

```bash
sha256sum -c SHA256SUMS.txt
unzip fefp-linux-amd.zip -d fefp-linux-amd
cd fefp-linux-amd
./linux/install.sh
```

Or build from source:

```bash
git clone https://github.com/atrawgn/FEFP.git
cd FEFP
./linux/install.sh
```

Launch **`FEFP`** from your desktop app menu (installed in `~/Applications/FEFP`).
