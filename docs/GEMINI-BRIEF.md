# FEFP v1.0.8 — English handoff brief (for Gemini)

Repo: `github.com/atrawgn/FEFP` · build: Linux → Windows PE (cargo-xwin + DXC),
Tauri launcher · current commit: `e594e19` (v1.0.7).

This brief is the source of truth for the next patch. Read section 1 before
touching git.

## 1. Hard rules

1. **Do not create or push a git tag, and do not publish a GitHub Release,
   until the owner has finished in-game testing and signed off.** Build,
   install locally, test, then tag. A tag is a promise, not a build step.
2. **The v1.0.7 tag already exists** (it was pushed before this rule was
   written). Treat it as a test/pre-release until the owner validates it.
   Delete or re-tag it only with explicit owner approval.
3. **No auto-generated release notes.** Write a reviewed changelog
   (section 4), then publish.
4. **Be honest about hardware coverage.** Only AMD RDNA 4 (RX 9070 / 9070 XT,
   GFX1201) has been tested, on Mesa RADV 26.3.x + GE-Proton 11-16+ at 4K.
   **RDNA 3 and RDNA 2 are UNTESTED.** NVIDIA and Intel are UNTESTED. Do not
   write "supported", "fixed on RDNA 3", or a green compatibility row for
   hardware nobody ran.
5. A screenshot or a README claim is not test evidence. Label unverified
   behavior as "untested / needs a volunteer report".

## 2. Current state

- `v1.0.7` is committed and pushed to `fefp/main`; the Release workflow is
  running from the tag. It can finish, but do not call it stable yet.
- Local install was refreshed from the built artifacts
  (`~/Applications/FEFP`, 110 `.dxil` replacement shaders).
- Tests that passed locally: `larp-shader` (172), launcher Rust (75),
  launcher JS (5), cross-compiled Windows tests for `larp-hle` (129) and
  `larp-game` (74). `larp-gpu` passed 435 under Wine; one unrelated
  `watch::...veh_unaliased_writes_do_not_race` test fails under Wine
  (VEH behavior, file untouched). Native Windows CI must still confirm it.
- RDNA 4 is the only machine this has actually run on.

## 3. First fix for v1.0.8: night lamp bloom is one huge white orb

**Symptom.** A bright dock/street lamp at night becomes a screen-sized white
ball. The lens-glare strip did not cause this; it only removes radial
starburst rays and diagonal ghosts.

**Cause.** v1.0.7 reverted the bloom soft-knee in
`shaders/replace/7c649c422f6208e4.pixel.hlsl` to the plain composite:

```hlsl
color = mad(r040.x * expScale, bloomRGB, localExp * color);
```

v1.0.6 attenuated the bloom with local exposure and a soft knee
(`bloomAtten = 0.28 / (0.28 + bloomEv)`). Without it, an emissive adds its
full HDR bloom with no rolloff.

**Fix.** Restore bloom attenuation only; keep the lens-glare strip:

```hlsl
float3 bloomTerm = (r040.x * expScale) * bloomRGB;
bloomTerm *= lerp(1.0f, min(localExp, 1.0f), 0.65f);
float camExp = max(inp.tc0.z, 1e-4f);
float bloomEv = max(bloomTerm.r, max(bloomTerm.g, bloomTerm.b)) * camExp;
float bloomAtten = 0.28f * rcp(0.28f + bloomEv);
color = mad(bloomAtten, bloomTerm, localExp * color);
color = max(color * inp.tc0.z, 0.0f);
```

Leave `streakDamp` out; the starburst/ghost branches are already stripped by
`LARP_LENS_GLARE=0`. Clamp the bloom before the add so channels roll off
together and highlights stay colored instead of clipping to white.

**Acceptance.** Same save, weather and time of day: lamp is a soft halo, not
a screen-sized orb; daylight and ambient bloom unchanged; no new banding.
Test on RDNA 4 first. Do not claim RDNA 2/3.

## 4. GitHub Release changelog (required format)

Use this order. Keep it short; link the full commit range.

```markdown
# FEFP vX.Y.Z (Linux / AMD)

One-paragraph summary of what changed and who it is for.

## Fixed
- ...

## Changed
- ...

## Known issues
- Night lamp bloom can over-bloom (fixed in this build / tracked for vX.Y.Z+1).
- RDNA 3 and RDNA 2 are untested; NVIDIA/Intel are untested.

## Compatibility
| Hardware | Status |
| --- | --- |
| RX 9070 / 9070 XT (RDNA 4, GFX1201) | Tested |
| RDNA 3 | Untested / experimental |
| RDNA 2 | Untested / experimental |
| NVIDIA / Intel | Untested |

Tested with Mesa RADV 26.3.x, GE-Proton 11-16+, umu-launcher, 4K output.
Your mileage will vary on untested hardware.

## Install / upgrade
- Download `fefp-linux-amd.zip` + `SHA256SUMS.txt`.
- `sha256sum -c SHA256SUMS.txt`
- `./linux/install.sh`
- Saves, `settings.ini`, prefix and runtimes are untouched.
- Shader cache: <state whether translated shaders stay valid and whether
  replacement shaders changed>.

## Checksums
<contents of SHA256SUMS.txt>

## Credits
- Upstream VODKA and the contributors listed in README.md.
```

Do not use `gh release create --generate-notes` for the final release.
Draft the notes in `docs/RELEASE-NOTES-vX.Y.Z.md`, review, then publish.

## 5. README homepage changes

- Replace the stale `v1.0.2` update sentence with the current release / a
  "version pill in the top-right" wording that never goes stale.
- Add a **Compatibility** table with the exact status from section 4.
- Add a **How it works** section with the diagram from section 6.
- Add **Known issues** linking the bloom bug until it is fixed.
- Keep the existing screenshot reference; re-capture after the fix.
- Do not change the GPL-3.0 license or upstream credit blocks.

## 6. How FEFP works (flowchart)

The title is not a native Linux binary. `fefp.exe` is a Windows PE (the
`larp` runtime) running under Wine/Proton. The loader maps the Xbox title
into that same process, so the title's x86-64 code runs natively, while we
replace the platform underneath it.

```mermaid
flowchart TD
    files["Title files<br/>game_scarlett_master.exe + DLLs"] --> umu["umu-run<br/>GE-Proton / Wine"]
    umu --> fefp["fefp.exe (larp)<br/>CLI + loader + HLE + D3D12 translation"]
    fefp --> loader["larp-loader<br/>maps a patched copy of the title PE<br/>into the same process"]
    loader --> title["Title x86-64 code<br/>runs natively under Wine"]
    title --> hle["larp-hle<br/>Xbox system APIs<br/>xmem, xgameruntime, input, files, threads"]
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

Reading it the same way as the reference diagram:

1. **Title files** — your own copy of the game.
2. **umu-run + GE-Proton** — starts a Wine process and runs `fefp.exe`.
3. **larp-loader** — marks a copy of the Xbox PE as a DLL, maps it with the
   Windows loader, rebinds imports to `larp-hle`, and starts the original
   entry point.
4. **Title code** — the original x86-64 machine code, running natively in
   that Wine process. No CPU emulation.
5. **larp-hle / larp-game** — Xbox-only services (`xmem`, `xgameruntime`,
   input, files, threads) plus title-specific hooks/settings.
6. **larp-gpu** — Xbox D3D12.X command recording is turned into host
   D3D12 calls. `larp-shader` translates Xbox shaders to DXIL first.
7. **vkd3d-proton** — host D3D12 → Vulkan.
8. **Mesa RADV → AMD GPU.**

The important difference from a `nativ64-run`-style flow: our loader is a
Windows binary under Proton, not a native Linux process. The title still
believes it is on Windows; only the platform and GPU layers are replaced.

## 7. Performance and fidelity backlog

### 4K / 60 fps reality check

From the v1.0.7 screenshot: GPU 28.4 ms at 2224x1248 (FSR Balanced), 96%
busy, CPU 59%, 49 base fps / 98 with FSR 2x FG, 1% low 34 fps. A flat 60
base needs 16.6 ms, i.e. **41% less GPU time**.

- FSR Performance 1920x1080 projects ~21 ms.
- ~0.44x render scale (~1700x950) reaches ~16.6 ms.
- Ultra Performance 1280x720 is ~9-10 ms.
- Frame generation is not a substitute: 49 → 98 still has ~63 ms latency.

### Priority

1. **P0 — bloom fix** (section 3). One shader change, highest visual impact.
2. **P1 — `4K60` launcher profile.** FSR Performance + RT balanced/low +
   volumetrics medium + water reflection halved + 60 cap. Use existing
   `untested` settings rows: `rt_directional_shadows`, `rt_local_shadows`,
   `rt_dynamic_shadows`, `bvh_quality`, `reflection_quality`,
   `ssro_sample_count`, `volumetrics_raymarch_resolution_unclamped`.
3. **P2 — 1% lows.** 34 fps now, likely streaming/PSO rather than average
   GPU cost. Add top-3 longest-frame reasons to F9, keep PSO prewarm bounded,
   watch VRAM (12.1 / 13.9 GB used).
4. **P3 — fidelity.** Bloom v2 (soft-knee + mip chain, colored highlights),
   granular lens-glare intensity, one sharpening stage (RCAS 0.2–0.4),
   reactive masks for particles/water, exposure/highlight rolloff.
5. **P4 — dynamic resolution guard.** Change FSR input scale from measured GPU
   time with hysteresis. FSR re-init will hitch; use only if 1–3 miss 16.6 ms.

## 8. Sign-off checklist before tagging

- [ ] Bloom orb fixed in the night dock scene; daylight unchanged.
- [ ] 4K60 profile measured on a fixed route; 1% low and longest frame recorded.
- [ ] FSR on/off, FG on/off, Anti-Lag 2 on/off do not crash or double-pace.
- [ ] F10 settings save/restart; settings survive.
- [ ] Fresh install and upgrade from v1.0.6 both work.
- [ ] README, screenshot, release notes and checksums reviewed.
- [ ] RDNA 4 sign-off recorded. RDNA 3 / RDNA 2 marked untested unless a
      volunteer supplies logs.
- [ ] **Only then:** create `vX.Y.Z`, push the tag, publish the release.
