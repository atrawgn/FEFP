# FEFP v1.0.7 (Linux / AMD) — test build

This build strips the spiky night lens glare/starbursts by default, pauses
hardware Anti-Lag 2 while frame generation runs under Proton, and makes the
launcher layout responsive from compact windows to 4K/ultrawide.

> **Testing status.** Only AMD RDNA 4 (RX 9070 / 9070 XT, GFX1201) has been
> run, with Mesa RADV 26.3.x and GE-Proton 11-16+. **RDNA 3 and RDNA 2 are
> untested. NVIDIA and Intel are untested.** Treat this release as a test
> build until the owner signs it off.

## Fixed

- Night lens glare: `LARP_LENS_GLARE` / F10 `lens_glare` now defaults to
  **off**. The radial starburst rays (`PS_GlareBlurPass_0..7`,
  `PS_MaskedGlareBlurPass_0..7`) and diagonal chromatic ghosts
  (`PS_CalculateGhosts`) are skipped, while normal circular bloom remains.
- Anti-Lag 2 under Proton: hardware Anti-Lag 2 is paused while FSR/DLSS
  frame generation runs, because RADV's `VK_AMD_anti_lag` delimits on every
  present (including interpolated presents) and hurts 1% lows. The
  title-frame software pacer takes over until frame generation is off.
- Software pacer: clamps single-frame hitch outliers, raises the sleep floor,
  and only falls back to JIT pacing on a true no-op Anti-Lag 2 shim (no more
  double-sleeping when the driver legitimately skips a sleep).
- Streaming: idle staging arenas are kept for 60 s (bounded to 64 MiB) and
  the upload queue keeps three spares (96 MiB), so camera pans and driving
  bursts do not stall reallocating D3D12 upload buffers.

## Changed

- Launcher header and bento dashboard are now responsive from ~780 px
  windows up to 1440p/4K/ultrawide; the header nav stays centered.
- Added the `Lens glare & starbursts` row in all 13 launcher languages.
- Version bumped to 1.0.7 across the launcher, Tauri config and Cargo files.
- The night post-FX replacement shader (`7c649c422f6208e4.pixel.hlsl`) was
  simplified to the plain bloom composite.

## Known issues

- **Bright night lamps can over-bloom into a large white orb** in this build.
  The plain bloom composite removed the v1.0.6 soft-knee; the fix is queued
  for v1.0.8. Daylight and ambient bloom are unaffected.
- RDNA 3 / RDNA 2 paths are implemented but untested. Please attach F9 HUD
  output, `play.log`, Mesa/Proton versions and the exact scene.
- One `larp-gpu` VEH unit test fails under Wine only
  (`watch::...veh_unaliased_writes_do_not_race`, file untouched). Native
  Windows CI is the reference.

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

Saves, `settings.ini`, the Proton prefix and downloaded runtimes are left
untouched. Upgrading from v1.0.6 works without a shader-cache wipe.

## Shader cache

The night post-FX shader changed and the new default strips the glare/ghost
programs, so those specific shaders are re-translated once. The rest of the
translated shader and pipeline cache stays valid.

## Checksums

```
b64091433724bb8fd0260c2ef48e0d09eb39f98330606889f25aa7168c5a4954  fefp-linux-amd.zip
```

## Credits

Upstream [skuza-oss/vodka](https://github.com/skuza-oss/vodka), Mhyster for
the original Linux/AMD RADV port, countervolts/d4r and the D4R contributors,
and every project listed in `README.md`.
