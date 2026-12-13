# FEFP v1.0.8 (Linux / AMD) — test build

This release restores bilateral soft-knee bloom attenuation for bright night lamps while keeping default starburst/lens-ghost stripping (`LARP_LENS_GLARE=0`), adds the one-click `4K60 Base` launcher profile, and refreshes the README architecture diagram and launcher preview.

> **Testing status.** Only AMD RDNA 4 (RX 9070 / 9070 XT, GFX1201) has been run, with Mesa RADV 26.3.x and GE-Proton 11-16+. **RDNA 3 and RDNA 2 are untested. NVIDIA and Intel are untested.** The v1.0.8 bloom soft-knee and `4K60 Base` profile are packaged as a test build pending in-game RDNA 4 sign-off.

## Fixed

- **Night lamp bloom over-bloom (`7c649c422f6208e4.pixel.hlsl`):** Restored the local-exposure-coupled soft-knee (`bloomAtten = 0.28f * rcp(0.28f + bloomEv)`) before adding HDR bloom to scene color, preventing bright dock and street lamps from clipping into screen-sized white orbs while keeping highlights colored and preserving `LARP_LENS_GLARE=0` radial starburst and diagonal ghost removal.

## Changed

- **One-click `4K60 Base` launcher profile:** Added a full-width profile on the Play tab targeting ~16.6 ms base GPU time on 4K output (`FSR Performance`, `FG Off`, `60 FPS cap`, `AMD Anti-Lag 2 On`, low RT shadows/BVH/reflections, `SSRO = 2`, medium volumetrics, clamped raymarch, and `512×256` water reflections). Switching to any other profile resets those 10 GPU overrides back to `default`.
- **Documentation & launcher preview:** Verified and updated the `README.md` Mermaid architecture diagram to match the actual `fefp-launcher` → `umu-run` → `fefp.exe` / `larp-loader` → `larp-hle` / `larp-game` / `larp-gpu` → `vkd3d-proton` → `Mesa RADV` runtime chain, aligned `README-LINUX-AMD.md` to 5 profiles, and captured a fresh sanitized `1600×1000` `docs/fefp-launcher.png`.
- **Release workflow:** Updated `.github/workflows/release-linux-amd.yml` to publish reviewed `docs/RELEASE-NOTES-vX.Y.Z.md` notes and append the built `SHA256SUMS.txt` instead of auto-generated notes.
- **Version:** Bumped launcher and Cargo version fields to `1.0.8`.

## Known issues

- Night lamp bloom attenuation and `4K60 Base` GPU-time savings are built and unit-tested locally, awaiting live in-game RDNA 4 verification.
- RDNA 3 and RDNA 2 paths are implemented but untested; NVIDIA and Intel are untested. Volunteer reports with F9 HUD output, `play.log`, Mesa/Proton versions, and exact scene are welcome.
- One `larp-gpu` VEH unit test fails under Wine only (`watch::...veh_unaliased_writes_do_not_race`, file untouched). Native Windows CI is the reference.

## Compatibility

| Hardware | Status |
| --- | --- |
| RX 9070 / 9070 XT (RDNA 4, GFX1201) | **Tested** — RADV 26.3.x, GE-Proton 11-16+, 4K |
| RDNA 3 | **Untested / experimental** |
| RDNA 2 | **Untested / experimental** |
| NVIDIA / Intel | **Untested** |

## Install / upgrade

1. Download `fefp-linux-amd.zip` and `SHA256SUMS.txt`.
2. `sha256sum -c SHA256SUMS.txt`
3. `unzip fefp-linux-amd.zip -d fefp-linux-amd && cd fefp-linux-amd`
4. `./linux/install.sh`

Saves, `settings.ini`, the Proton prefix, and downloaded runtimes are left untouched.

## Shader cache

Only the updated replacement shader (`7c649c422f6208e4.pixel.dxil`) changes; the rest of the translated shader and pipeline cache stays valid.

## Checksums

Published in `SHA256SUMS.txt` attached to this release.

## Credits

Upstream [skuza-oss/vodka](https://github.com/skuza-oss/vodka), Mhyster for the original Linux/AMD RADV port, countervolts/d4r and the D4R contributors, and every project listed in `README.md`.
