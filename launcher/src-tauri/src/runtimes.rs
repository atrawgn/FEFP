use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use anyhow::{Context, Result, bail, ensure};
use reqwest::blocking::Client;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tempfile::NamedTempFile;
use zip::ZipArchive;

const MAX_DOWNLOAD: u64 = 512 * 1024 * 1024;
const MAX_MEMBER: u64 = 192 * 1024 * 1024;

struct Member {
    name: &'static str,
    in_archive: &'static str,
    sha256: &'static str,
    alt_sha256: &'static [&'static str],
}

impl Member {
    const fn new(name: &'static str, in_archive: &'static str, sha256: &'static str) -> Self {
        Self {
            name,
            in_archive,
            sha256,
            alt_sha256: &[],
        }
    }

    const fn with_alts(
        name: &'static str,
        in_archive: &'static str,
        sha256: &'static str,
        alt_sha256: &'static [&'static str],
    ) -> Self {
        Self {
            name,
            in_archive,
            sha256,
            alt_sha256,
        }
    }

    fn matches(&self, actual: &str) -> bool {
        actual.eq_ignore_ascii_case(self.sha256)
            || self
                .alt_sha256
                .iter()
                .any(|alt| actual.eq_ignore_ascii_case(alt))
    }
}

enum Source {
    Archive {
        url: &'static str,
        pin: Option<&'static str>,
    },
    Files {
        base: &'static str,
    },
}

struct Package {
    id: &'static str,
    title: &'static str,
    detail: &'static str,
    folder: &'static str,
    source: Source,
    members: &'static [Member],
}

const PACKAGES: &[Package] = &[
    Package {
        id: "agility",
        title: "Direct3D 12 Agility SDK 1.620.2",
        detail: "Microsoft’s Direct3D 12 runtime.",
        folder: "D3D12",
        source: Source::Archive {
            url: "https://api.nuget.org/v3-flatcontainer/microsoft.direct3d.d3d12/1.620.2/microsoft.direct3d.d3d12.1.620.2.nupkg",
            pin: None,
        },
        members: &[
            Member::new(
                "D3D12Core.dll",
                "build/native/bin/x64/D3D12Core.dll",
                "70A6D47D335B4A15180544C01A35B84474522A369DC582D85FE057313A3AEAA0",
            ),
            Member::new(
                "LICENSE.txt",
                "LICENSE.txt",
                "c30b054818f141f016901bbb6260069bed3bdb0ee30bbad52f389258ec1a50af",
            ),
        ],
    },
    Package {
        id: "sdl",
        title: "SDL3 3.4.20",
        detail: "Window and controller support.",
        folder: "",
        source: Source::Archive {
            url: "https://github.com/libsdl-org/SDL/releases/download/release-3.4.20/SDL3-3.4.20-win32-x64.zip",
            pin: None,
        },
        members: &[
            Member::new(
                "SDL3.dll",
                "SDL3.dll",
                "66844F10251CC1C10619ED5D8E4E3224F564900EE6D69BA87D63DE782ADDAE40",
            ),
            Member::new(
                "sdl3-license.txt",
                "LICENSE.txt",
                "1c040b8271b37e5076359f8fd54240e371114112924d2df81ef87c7d6a1dfdfd",
            ),
        ],
    },
    Package {
        id: "dlss",
        title: "NVIDIA DLSS 310.9.16",
        detail: "DLSS upscaling for GeForce RTX.",
        folder: "dlss",
        source: Source::Files {
            base: "https://github.com/NVIDIA/DLSS/raw/9981c6350dc58c0ce21f024fd65e31e851c31689/lib/Windows_x86_64/rel",
        },
        members: &[Member::new(
            "nvngx_dlss.dll",
            "",
            "d00b5b0ab29c3ca101b70c3a5ecb3a01b7ef33766a3383a28a18623083e6123e",
        )],
    },
    Package {
        id: "dlss-rr",
        title: "NVIDIA DLSS Ray Reconstruction 310.9.16",
        detail: "Reduces noise in reflections and lighting on RTX cards.",
        folder: "dlss",
        source: Source::Files {
            base: "https://github.com/NVIDIA/DLSS/raw/9981c6350dc58c0ce21f024fd65e31e851c31689/lib/Windows_x86_64/rel",
        },
        members: &[Member::new(
            "nvngx_dlssd.dll",
            "",
            "b49435ae346f227feafe7bbe937d88277ea0ee7323975ec06488f377fdb46cee",
        )],
    },
    Package {
        id: "dlss-int8",
        title: "DLSS INT8 Accelerator 0.4.3-bugfix2",
        detail: "Speeds up DLSS on RTX 20 and 30 series cards.",
        folder: "dlss-int8",
        source: Source::Archive {
            url: "https://github.com/sdli1995/dlssg_for_sm86/releases/download/0.4.3-bugfix2/dlssg-release-0.4.3-bugfix2-x64.zip",
            pin: Some("032735c063d372d52961ca4583d449fa2f800be74d5d6373da3ee9b574bc0860"),
        },
        members: &[
            // Use a private name so Windows only loads the DLL when VODKA requests it.
            Member::new(
                "dlssg_sm86.dll",
                "version.dll",
                "898190fe1521027cd6b3a2a881a2558a993be7dbf9c94ec90c6128e36f634a56",
            ),
            Member::new(
                "dlssg_sm86/backend/sm86_backend.dll",
                "dlssg_sm86/backend/sm86_backend.dll",
                "2e73ff16db16cf75bd9aecfdbe918520c112db4595572602bab0be311e472fdb",
            ),
            Member::new(
                "dlssg_sm86/kernels/fg_kernels.dll",
                "dlssg_sm86/kernels/fg_kernels.dll",
                "1b98a185873edefbfac0fbc2874b1da85289b84c963d340f87c7cc5e7eaff7b3",
            ),
            Member::new(
                "dlssg_sm86/runtime/nvngx_dlssg.dll",
                "dlssg_sm86/runtime/nvngx_dlssg.dll",
                "cadee1aa6db3907babdc3285da2aebc4553d92b89c38ba3eae8abd8bba1bea72",
            ),
            Member::new(
                "dlssg_sm86/sr/nvngx_dlss.dll",
                "dlssg_sm86/sr/nvngx_dlss.dll",
                "858ccff96360c3098db9264cd6f13d04a027e09b6ce7ad5bbc297570e824b4f2",
            ),
            Member::new(
                "dlssg_sm86/sr/sr_kernels.dll",
                "dlssg_sm86/sr/sr_kernels.dll",
                "da77fb2ee39137145545511b68a179c85942b32615ddc615dcc4807a9c48801c",
            ),
            Member::new(
                "dlssg_sm86/rr/nvngx_dlssd.dll",
                "dlssg_sm86/rr/nvngx_dlssd.dll",
                "8be37e0da7a04852a84e45315f7d231ca59a3c3c71f6b4ea9680e883966b3cbf",
            ),
            Member::new(
                "dlssg_sm86/rr/rr_kernels.dll",
                "dlssg_sm86/rr/rr_kernels.dll",
                "66450c1e516c8341323adb95eb4b872b8165ee6bec0edc0c7919368c94d4cc7a",
            ),
            Member::new(
                "THIRD_PARTY_NOTICES.txt",
                "THIRD_PARTY_NOTICES.txt",
                "4963071aad4988b4b2323a35eb36ae0fbb23faba3d50be03cf0d85313f5206b9",
            ),
        ],
    },
    Package {
        id: "fsr",
        title: "AMD FidelityFX FSR 4 / 2.4.0",
        detail: "FSR 4 / 3.1 upscaling and 2× frame generation (accepts AMD-signed FSR 4.1.1 and FidelityFX SDK 2.4.0 DLLs).",
        folder: "fsr",
        source: Source::Files {
            base: "https://github.com/GPUOpen-LibrariesAndSDKs/FidelityFX-SDK/raw/7539ae8b6568ad29ed78a753404351daf3b5cca7/Kits/FidelityFX/signedbin",
        },
        members: &[
            Member::with_alts(
                "amd_fidelityfx_loader_dx12.dll",
                "",
                "e2191d3c0828be45eb8affd4e3ec0378f2293adc345b772a7170edcf3b021ecb",
                &["e2d85aa05a9bd9ed8b38935fdf5199372cca6f74c12015143bb6f945ee1608aa"],
            ),
            Member::with_alts(
                "amd_fidelityfx_upscaler_dx12.dll",
                "",
                "aad4fccccb29084a655f9a4f9f613bd22c8c03fb4a0f8840148cc6543b4ccace",
                &["d0dcccc74a43c44ba435b7a369b456e0970d8a4464e4bd683119b374f2c9fb46"],
            ),
            Member::with_alts(
                "amd_fidelityfx_framegeneration_dx12.dll",
                "",
                "e6843252f58b0341a0d80f6a20bc0d840643ee95bc48c22cac08745344577bb6",
                &["02297beedd285e822d3a64f314cf00faf378dcec0edc47ff0c4dd71b3a8c2f18"],
            ),
        ],
    },
    Package {
        id: "xess",
        title: "Intel XeSS 3.0.2",
        detail: "XeSS upscaling and frame generation.",
        folder: "xess",
        source: Source::Archive {
            url: "https://github.com/intel/xess/releases/download/v3.0.2/XeSS_SDK_3.0.2.zip",
            pin: Some("88b8a373f30e33f3558a77a93e634f11b8132fc3047ea1a8edeead32b8471990"),
        },
        members: &[
            Member::new(
                "libxess.dll",
                "bin/libxess.dll",
                "251659dd84a3e84de67c886a4186e01f3eca49b00641906fe38bb6b807e5d5b7",
            ),
            Member::new(
                "libxess_fg.dll",
                "bin/libxess_fg.dll",
                "ec5e0c65e075570c6ede72618bb666d0be0c2e10b2ea9762c0fe8cb8e375ab27",
            ),
            Member::new(
                "libxell.dll",
                "bin/libxell.dll",
                "d2030dcd694fda8f2ec7e044b13e6db8f0b56d4ba9113a5efad334e3f3ded8c7",
            ),
            Member::new(
                "LICENSE.txt",
                "LICENSE.txt",
                "784be42c39a4a4d03cf85d88e15e59d75828fca773ce45b8dbfffbd7eaf208df",
            ),
        ],
    },
    Package {
        id: "streamline",
        title: "NVIDIA Streamline 2.14.16",
        detail: "DLSS frame generation and NVIDIA Reflex.",
        folder: "streamline",
        source: Source::Archive {
            url: "https://github.com/NVIDIA-RTX/Streamline/releases/download/v2.14.16/streamline-sdk-v2.14.16.zip",
            pin: Some("32041e51db0cab709a271b72a352281b690c2abbd669a827809401a5dd23956b"),
        },
        // Member pins come from the archive verified against the release pin above.
        members: &[
            Member::new(
                "sl.interposer.dll",
                "bin/x64/sl.interposer.dll",
                "b1d7395aebd7b9722841d64dcf7433680020b6a8e421f851c16d5ba0c2182edf",
            ),
            Member::new(
                "sl.common.dll",
                "bin/x64/sl.common.dll",
                "38eea3b4209afc455636ea372b5933d65fcc13becec6c84d101dcfc4d8648f75",
            ),
            Member::new(
                "sl.dlss_g.dll",
                "bin/x64/sl.dlss_g.dll",
                "3ed9538df724993bea8a050195a6a78b9c8c8a566d5b05ade477aab3c390e90f",
            ),
            Member::new(
                "sl.reflex.dll",
                "bin/x64/sl.reflex.dll",
                "443577e869352436ff7ec8f4d9c90418d3e95368436ce219261e0f4f07a38122",
            ),
            Member::new(
                "sl.pcl.dll",
                "bin/x64/sl.pcl.dll",
                "5698c38e722318681f215c9fe68e45b9bedd51378acc699d8eee26e961e57770",
            ),
            Member::new(
                "nvngx_dlssg.dll",
                "bin/x64/nvngx_dlssg.dll",
                "8d59d49b36410dd6b62fef2503a5871d347415bd85d943fa0848563a95dd50c7",
            ),
        ],
    },
    Package {
        id: "mfg",
        title: "Universal MFG-Unlocker 1.7.3",
        detail: "Enables DLSS frame generation on RTX 20, 30 and 40 series cards.",
        folder: "mfg",
        source: Source::Archive {
            url: "https://github.com/dashdogy/MFG-Unlocker/releases/download/v1.7.3/MFGUnlocker-v1.7.3.zip",
            pin: Some("004a22747fd00aa0ea906b5d9a6f2f7ef35578631b7f3849da73cba811cd1222"),
        },
        members: &[Member::new(
            "MFGUnlocker.dll",
            "MFGUnlocker.dll",
            "ae31d1d40ad47c017e7a61c94b40ee828475ebc544bf4a84711c70b7fa46db7c",
        )],
    },
];

#[derive(Clone, Copy, PartialEq, Serialize)]
enum State {
    Verified,
    Installed,
    Missing,
}

#[derive(Serialize)]
pub struct Status {
    id: &'static str,
    title: &'static str,
    detail: &'static str,
    folder: &'static str,
    status: State,
    missing: Vec<&'static str>,
    mismatched: Vec<&'static str>,
}

#[derive(Clone, Serialize)]
struct Progress<'a> {
    id: &'static str,
    message: &'a str,
    bytes: u64,
    total: Option<u64>,
}

#[derive(Clone, Serialize)]
struct RuntimeLog<'a> {
    id: &'a str,
    text: &'a str,
}

fn log_line(app: &AppHandle, id: &str, text: &str) {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return;
    }
    let _ = app.emit("runtime-log", RuntimeLog { id, text: trimmed });
}

fn progress(app: &AppHandle, package: &Package, message: &str, bytes: u64, total: Option<u64>) {
    let _ = app.emit(
        "runtime-progress",
        Progress {
            id: package.id,
            message,
            bytes,
            total,
        },
    );
}

fn hash(source: impl Read) -> Result<String> {
    let mut hash = Sha256::new();
    std::io::copy(&mut source.take(MAX_DOWNLOAD + 1), &mut hash).and_then(|bytes| {
        if bytes > MAX_DOWNLOAD {
            Err(std::io::Error::other("File exceeds the download limit"))
        } else {
            Ok(bytes)
        }
    })?;
    Ok(format!("{:x}", hash.finalize()))
}

fn verify(actual: &str, expected: &str, file: &str) -> Result<()> {
    ensure!(
        actual.eq_ignore_ascii_case(expected),
        "SHA-256 mismatch for {file}. Expected {expected}, received {actual}"
    );
    Ok(())
}

fn verify_member(actual: &str, member: &Member) -> Result<()> {
    ensure!(
        member.matches(actual),
        "SHA-256 mismatch for {}. Expected {}, received {actual}",
        member.name,
        member.sha256
    );
    Ok(())
}

fn package_applicable(package: &Package) -> bool {
    #[cfg(target_os = "linux")]
    {
        // Never install Windows D3D12 Agility SDK beside vodka.exe on Linux:
        // it shadows vkd3d-proton's d3d12core.dll and breaks Proton startup.
        if package.id == "agility" {
            return false;
        }
        let is_nvidia = crate::hardware::detect_linux_gpus()
            .first()
            .is_some_and(|g| g.vendor == 0x10de);
        if !is_nvidia
            && matches!(
                package.id,
                "dlss" | "dlss-rr" | "dlss-int8" | "streamline" | "mfg"
            )
        {
            return false;
        }
    }
    let _ = package;
    true
}

fn local_fsr_sources() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.push(home.join(".local/share/fefp/fsr"));
        dirs.push(home.join(".local/share/vodka/fsr"));
        dirs.push(home.join(".local/share/larp/fsr"));
    }
    dirs
}

fn status(root: &Path, package: &Package) -> Status {
    let dir = root.join(package.folder);
    let mut missing = Vec::new();
    let mut mismatched = Vec::new();
    for member in package.members {
        let file = dir.join(member.name);
        if !file.is_file() {
            missing.push(member.name);
        } else if !File::open(file)
            .ok()
            .and_then(|file| hash(file).ok())
            .is_some_and(|actual| member.matches(&actual))
        {
            mismatched.push(member.name);
        }
    }
    let status = if !missing.is_empty() {
        State::Missing
    } else if !mismatched.is_empty() {
        State::Installed
    } else {
        State::Verified
    };
    Status {
        id: package.id,
        title: package.title,
        detail: package.detail,
        folder: package.folder,
        status,
        missing,
        mismatched,
    }
}

pub fn list(root: Option<&Path>) -> Vec<Status> {
    let mut items: Vec<Status> = PACKAGES
        .iter()
        .filter(|package| package_applicable(package))
        .map(|package| {
            if let Some(root) = root {
                status(root, package)
            } else {
                Status {
                    id: package.id,
                    title: package.title,
                    detail: package.detail,
                    folder: package.folder,
                    status: State::Missing,
                    missing: package.members.iter().map(|file| file.name).collect(),
                    mismatched: Vec::new(),
                }
            }
        })
        .collect();
    #[cfg(target_os = "linux")]
    if is_linux_amd() {
        items.push(d4r_status());
    }
    items
}

fn download(
    app: &AppHandle,
    client: &Client,
    package: &Package,
    dir: &Path,
    url: &str,
    name: &str,
) -> Result<NamedTempFile> {
    let mut response = client
        .get(url)
        .send()
        .with_context(|| format!("Downloading {name}"))?
        .error_for_status()
        .with_context(|| format!("Downloading {name}"))?;
    let total = response.content_length();
    ensure!(
        total.is_none_or(|bytes| bytes <= MAX_DOWNLOAD),
        "{name} exceeds the download size limit"
    );
    let mut file = NamedTempFile::new_in(dir)?;
    let mut buffer = vec![0u8; 128 * 1024];
    let mut bytes = 0;
    let mut last = Instant::now();
    progress(app, package, name, 0, total);
    loop {
        let read = response.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        bytes += read as u64;
        ensure!(
            bytes <= MAX_DOWNLOAD,
            "{name} exceeds the download size limit"
        );
        file.write_all(&buffer[..read])?;
        if last.elapsed() >= Duration::from_millis(100) {
            progress(app, package, name, bytes, total);
            last = Instant::now();
        }
    }
    progress(app, package, name, bytes, total);
    file.seek(SeekFrom::Start(0))?;
    Ok(file)
}

fn stage(mut source: impl Read, parent: &Path, member: &Member) -> Result<NamedTempFile> {
    // Stage on the runtime filesystem so persisting into a subdirectory is atomic.
    let mut output = NamedTempFile::new_in(parent)?;
    let bytes = std::io::copy(&mut source.by_ref().take(MAX_MEMBER + 1), &mut output)?;
    ensure!(
        bytes <= MAX_MEMBER,
        "{} exceeds the file size limit",
        member.name
    );
    output.seek(SeekFrom::Start(0))?;
    verify_member(&hash(&mut output)?, member)?;
    output.as_file().sync_all()?;
    Ok(output)
}

type Staged<'a> = Vec<(&'a Member, NamedTempFile)>;

fn extract<'a>(
    mut archive: impl Read + Seek,
    parent: &Path,
    members: &'a [Member],
    pin: Option<&str>,
) -> Result<Staged<'a>> {
    if let Some(pin) = pin {
        verify(&hash(&mut archive)?, pin, "the runtime archive")?;
        archive.seek(SeekFrom::Start(0))?;
    }
    let mut archive = ZipArchive::new(archive).context("Opening the runtime archive")?;
    members
        .iter()
        .map(|member| {
            let entry = archive
                .by_name(member.in_archive)
                .with_context(|| format!("Finding {} in the runtime archive", member.in_archive))?;
            Ok((member, stage(entry, parent, member)?))
        })
        .collect()
}

fn commit(dir: &Path, staged: Staged<'_>) -> Result<()> {
    for (member, file) in staged {
        let destination = dir.join(member.name);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        file.persist(&destination)
            .with_context(|| format!("Installing {}", destination.display()))?;
    }
    Ok(())
}

fn lookup(id: &str) -> Result<&'static Package> {
    PACKAGES
        .iter()
        .find(|package| package.id == id)
        .context("Unknown runtime package")
}

fn install_one(
    app: &AppHandle,
    client: &Client,
    root: &Path,
    package: &Package,
    current: &Status,
) -> Result<()> {
    let dir = root.join(package.folder);
    fs::create_dir_all(&dir)?;
    log_line(app, package.id, &format!("Installing {}...", package.title));
    if package.id == "fsr" {
        // Prefer local verified AMD-signed FSR 4.1.1 / SDK 2.4.0 DLLs when already on disk.
        let mut local_staged = Vec::new();
        for member in package.members.iter().filter(|member| {
            current.missing.contains(&member.name) || current.mismatched.contains(&member.name)
        }) {
            if let Some(src) = local_fsr_sources()
                .into_iter()
                .map(|d| d.join(member.name))
                .find(|p| p.is_file())
                && let Ok(file) = File::open(&src)
                && let Ok(staged_file) = stage(file, &dir, member)
            {
                log_line(app, package.id, &format!("Verified local {}", src.display()));
                local_staged.push((member, staged_file));
            }
        }
        if local_staged.len()
            == package
                .members
                .iter()
                .filter(|m| {
                    current.missing.contains(&m.name) || current.mismatched.contains(&m.name)
                })
                .count()
            && !local_staged.is_empty()
        {
            progress(app, package, "Installing local verified FSR files", 0, None);
            commit(&dir, local_staged)?;
            log_line(app, package.id, &format!("Installed {} from local verified cache.", package.title));
            return Ok(());
        }
    }
    let staged = match package.source {
        Source::Archive { url, pin } => {
            log_line(app, package.id, &format!("Downloading {url}"));
            let file = download(
                app,
                client,
                package,
                &dir,
                url,
                "Downloading official archive",
            )?;
            log_line(app, package.id, "Verifying archive SHA-256 and extracting files...");
            progress(app, package, "Verifying archive files", 0, None);
            extract(file, &dir, package.members, pin)?
        }
        Source::Files { base } => {
            let mut staged = Vec::new();
            for member in package.members.iter().filter(|member| {
                current.missing.contains(&member.name) || current.mismatched.contains(&member.name)
            }) {
                log_line(app, package.id, &format!("Downloading {}...", member.name));
                let file = download(
                    app,
                    client,
                    package,
                    &dir,
                    &format!("{base}/{}", member.name),
                    member.name,
                )?;
                let staged_file = stage(file, &dir, member)?;
                log_line(app, package.id, &format!("SHA-256 verified: {}", member.name));
                staged.push((member, staged_file));
            }
            staged
        }
    };
    progress(app, package, "Installing verified files", 0, None);
    commit(&dir, staged)?;
    log_line(app, package.id, &format!("Installed {}.", package.title));
    Ok(())
}

#[cfg(target_os = "linux")]
const D4R_ZIP_URL: &str =
    "https://github.com/countervolts/d4r-nightly/releases/download/linux.11.30/d4r-nightly.20261130.zip";
#[cfg(target_os = "linux")]
const D4R_ZIP_SHA256: &str = "5cf2b5a00e276122f88b5dfc725932b82edf1516039ed1318fc6376a539ad5bb";
#[cfg(target_os = "linux")]
const D4R_REQUIRED: &[&str] = &[
    "d3d12.dll",
    "d3d12core.dll",
    "d4r/nvngx.dll",
    "d4r/d4r.ini",
    "d4r/nvngx_dlss.dll",
];
#[cfg(target_os = "linux")]
const D4R_DETAIL: &str =
    "DLSS 3/4/4.5 upscaling & Frame Generation on AMD Radeon via countervolts/d4r (~310 MB download + local GPU kernel build).";

#[cfg(target_os = "linux")]
pub fn is_linux_amd() -> bool {
    crate::hardware::detect_linux_gpus()
        .first()
        .is_some_and(|g| g.vendor == 0x1002)
}

#[cfg(target_os = "linux")]
pub fn d4r_dir() -> PathBuf {
    if let Some(custom) = std::env::var_os("LARP_LINUX_D4R_DIR").filter(|v| !v.is_empty()) {
        return PathBuf::from(custom);
    }
    let data = std::env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            std::env::var_os("HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".local/share")
        });
    let fefp = data.join("fefp").join("d4r");
    let legacy_vodka = data.join("vodka").join("d4r");
    if !d4r_ready(&fefp) && d4r_ready(&legacy_vodka) {
        legacy_vodka
    } else {
        fefp
    }
}

#[cfg(target_os = "linux")]
pub fn d4r_ready(dir: &Path) -> bool {
    D4R_REQUIRED.iter().all(|rel| dir.join(rel).is_file())
}

#[cfg(target_os = "linux")]
fn d4r_status() -> Status {
    let dir = d4r_dir();
    let missing: Vec<&'static str> = D4R_REQUIRED
        .iter()
        .copied()
        .filter(|rel| !dir.join(rel).is_file())
        .collect();
    Status {
        id: "d4r",
        title: "D4R (DLSS 4 / 4.5 on AMD)",
        detail: D4R_DETAIL,
        folder: "d4r",
        status: if missing.is_empty() {
            State::Verified
        } else {
            State::Missing
        },
        missing,
        mismatched: Vec::new(),
    }
}

#[cfg(target_os = "linux")]
fn emit_d4r_progress(app: &AppHandle, message: &str, bytes: u64, total: Option<u64>) {
    let _ = app.emit(
        "runtime-progress",
        Progress {
            id: "d4r",
            message,
            bytes,
            total,
        },
    );
}

#[cfg(target_os = "linux")]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum AmdRdnaGen {
    Other = 0,
    Rdna2 = 2,
    Rdna3 = 3,
    Rdna4 = 4,
}

#[cfg(target_os = "linux")]
pub fn classify_amd_pci_id(id: u32) -> AmdRdnaGen {
    match id {
        // RDNA 4 (gfx12xx): RX 9060 / 9070 series
        0x7550..=0x759f => AmdRdnaGen::Rdna4,
        // RDNA 3 / 3.5 (gfx11xx): RX 7600-7900 series + Phoenix/Hawk/Strix/Krackan APUs
        0x7440..=0x748f | 0x15bf | 0x15c8 | 0x150e | 0x1586 | 0x1114 => AmdRdnaGen::Rdna3,
        // RDNA 2 (gfx103x): RX 6400-6950 series + Steam Deck / Rembrandt / Raphael / Mendocino APUs
        0x73a0..=0x73ff | 0x7420..=0x743f | 0x163f | 0x164d | 0x1681 | 0x164e | 0x1506 | 0x1435 => {
            AmdRdnaGen::Rdna2
        }
        _ => AmdRdnaGen::Other,
    }
}

/// Detects the highest AMD RDNA generation present on the system (prefers a
/// discrete RDNA 3/4 card over an integrated RDNA 2 Ryzen iGPU).
#[cfg(target_os = "linux")]
pub fn linux_amd_rdna_gen() -> AmdRdnaGen {
    let Ok(entries) = fs::read_dir("/sys/class/drm") else {
        return AmdRdnaGen::Other;
    };
    let mut best = AmdRdnaGen::Other;
    for entry in entries.flatten() {
        let dev = entry.path().join("device");
        let Ok(vendor) = fs::read_to_string(dev.join("vendor")) else {
            continue;
        };
        if !vendor.trim().eq_ignore_ascii_case("0x1002") {
            continue;
        }
        let Ok(id_str) = fs::read_to_string(dev.join("device")) else {
            continue;
        };
        let hex = id_str.trim().trim_start_matches("0x").trim_start_matches("0X");
        if let Ok(id) = u32::from_str_radix(hex, 16) {
            best = best.max(classify_amd_pci_id(id));
        }
    }
    best
}

#[cfg(target_os = "linux")]
pub fn linux_has_rdna4() -> bool {
    linux_amd_rdna_gen() == AmdRdnaGen::Rdna4
}

#[cfg(target_os = "linux")]
fn set_ini_key(path: &Path, section: &str, key: &str, value: &str) -> Result<()> {
    let content = fs::read_to_string(path)?;
    let mut out = String::with_capacity(content.len() + 64);
    let mut in_section = false;
    let mut done = false;
    let section_hdr = format!("[{}]", section.to_ascii_lowercase());
    for raw in content.lines() {
        let line = raw.trim_end_matches('\r');
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            if in_section && !done {
                out.push_str(&format!("{key} = {value}\n"));
                done = true;
            }
            in_section = trimmed.to_ascii_lowercase().starts_with(&section_hdr);
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if in_section && !done {
            let uncommented = trimmed.trim_start_matches(';').trim_start();
            if let Some((lhs, _)) = uncommented.split_once('=')
                && lhs.trim().eq_ignore_ascii_case(key)
                && !trimmed.starts_with("; ")
            {
                out.push_str(&format!("{key} = {value}\n"));
                done = true;
                continue;
            }
        }
        out.push_str(line);
        out.push('\n');
    }
    if in_section && !done {
        out.push_str(&format!("{key} = {value}\n"));
    }
    fs::write(path, out)?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn read_ini_key(path: &Path, section: &str, key: &str) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    let mut in_section = false;
    let section_hdr = format!("[{}]", section.to_ascii_lowercase());
    for raw in content.lines() {
        let trimmed = raw.trim();
        if trimmed.starts_with('[') {
            in_section = trimmed.to_ascii_lowercase().starts_with(&section_hdr);
            continue;
        }
        if in_section
            && !trimmed.starts_with(';')
            && !trimmed.starts_with('#')
            && let Some((lhs, rhs)) = trimmed.split_once('=')
            && lhs.trim().eq_ignore_ascii_case(key)
        {
            let val = rhs.split([';', '#']).next().unwrap_or("").trim();
            if !val.is_empty() {
                return Some(val.to_owned());
            }
        }
    }
    None
}

/// Resolves the translated DLSS-G (`nvxrt`) kernel cache directory for D4R, if ready.
#[cfg(target_os = "linux")]
pub fn d4r_dlssg_cache_dir(dir: &Path) -> Option<PathBuf> {
    if !dir.join("d4r/fg/dlssg/nvngx.dll_dlssg_host.dll").is_file()
        || !dir.join("d4r/fg/dlssg/dlssg_host.ini").is_file()
        || !dir.join("d4r/fg/dlssg/layer/nvxrt_layer.json").is_file()
    {
        return None;
    }
    let from_ini = read_ini_key(&dir.join("d4r/d4r.ini"), "FrameGeneration", "KernelCache")
        .map(PathBuf::from)
        .filter(|p| p.is_dir());
    if from_ini.is_some() {
        return from_ini;
    }
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let primary = if linux_has_rdna4() { "nvxrt" } else { "nvxrt-gfx11" };
    let fallback = if linux_has_rdna4() { "nvxrt-gfx11" } else { "nvxrt" };
    [home.join(".cache").join(primary), home.join(".cache").join(fallback)]
        .into_iter()
        .find(|p| p.is_dir() && fs::read_dir(p).ok().is_some_and(|mut it| it.next().is_some()))
}

#[cfg(target_os = "linux")]
fn stream_install_pipe(
    app: AppHandle,
    mut stream: impl Read,
    tail: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
) {
    let mut buf = [0u8; 4096];
    let mut pending = Vec::new();
    let mut last_bar = Instant::now() - Duration::from_secs(1);
    let mut emit = |raw: &str| {
        let clean = raw.trim();
        if clean.is_empty() {
            return;
        }
        let is_bar = clean.starts_with('#') || clean.starts_with('=');
        if is_bar {
            if last_bar.elapsed() < Duration::from_millis(600) {
                return;
            }
            last_bar = Instant::now();
        } else {
            emit_d4r_progress(&app, clean, 0, None);
            let mut guard = tail.lock().unwrap_or_else(|e| e.into_inner());
            guard.push(clean.to_owned());
            if guard.len() > 16 {
                guard.remove(0);
            }
        }
        log_line(&app, "d4r", clean);
    };
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                pending.extend_from_slice(&buf[..n]);
                while let Some(pos) = pending.iter().position(|&b| b == b'\n' || b == b'\r') {
                    let chunk: Vec<u8> = pending.drain(..=pos).collect();
                    let text = String::from_utf8_lossy(&chunk);
                    emit(&text);
                }
            }
            Err(_) => break,
        }
    }
    if !pending.is_empty() {
        let text = String::from_utf8_lossy(&pending);
        emit(&text);
    }
}

#[cfg(target_os = "linux")]
fn install_d4r(app: &AppHandle, client: &Client) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    use std::process::Stdio;
    use std::sync::{Arc, Mutex};

    let dir = d4r_dir();
    let needs_fg_setup = dir.join("d4r/fg/dlssg/nvngx.dll_dlssg_host.dll").is_file()
        && !dir.join("d4r/fg/dlssg/dlssg_host.ini").is_file();
    if d4r_ready(&dir) && !needs_fg_setup {
        log_line(app, "d4r", &format!("D4R is already installed in {}.", dir.display()));
        return Ok(());
    }
    log_line(app, "d4r", &format!("Installing D4R into {}...", dir.display()));
    fs::create_dir_all(&dir).with_context(|| format!("Creating {}", dir.display()))?;
    let cache = std::env::var_os("XDG_CACHE_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            std::env::var_os("HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".cache")
        })
        .join("fefp");
    fs::create_dir_all(&cache)?;
    let zip_path = cache.join("d4r-nightly.20261130.zip");

    let cached_ok = File::open(&zip_path)
        .ok()
        .and_then(|f| hash(f).ok())
        .is_some_and(|h| h.eq_ignore_ascii_case(D4R_ZIP_SHA256));

    if !cached_ok {
        log_line(app, "d4r", &format!("Downloading {D4R_ZIP_URL}"));
        emit_d4r_progress(app, "Downloading d4r nightly (~310 MB)…", 0, None);
        let mut response = client
            .get(D4R_ZIP_URL)
            .send()
            .context("Downloading d4r nightly")?
            .error_for_status()
            .context("Downloading d4r nightly")?;
        let total = response.content_length();
        let mut temp = NamedTempFile::new_in(&cache)?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 128 * 1024];
        let mut bytes = 0u64;
        let mut last = Instant::now();
        loop {
            let n = response.read(&mut buf)?;
            if n == 0 {
                break;
            }
            bytes += n as u64;
            ensure!(bytes <= MAX_DOWNLOAD, "d4r archive exceeds size limit");
            hasher.update(&buf[..n]);
            temp.write_all(&buf[..n])?;
            if last.elapsed() >= Duration::from_millis(120) {
                emit_d4r_progress(app, "Downloading d4r nightly (~310 MB)…", bytes, total);
                last = Instant::now();
            }
        }
        temp.flush()?;
        log_line(app, "d4r", "Verifying d4r archive SHA-256...");
        emit_d4r_progress(app, "Verifying d4r SHA-256…", bytes, total);
        let actual = format!("{:x}", hasher.finalize());
        verify(&actual, D4R_ZIP_SHA256, "d4r-nightly.20261130.zip")?;
        temp.persist(&zip_path)
            .map_err(|e| anyhow::anyhow!("Saving {}: {}", zip_path.display(), e.error))?;
        log_line(app, "d4r", "SHA-256 verified.");
    } else {
        log_line(app, "d4r", &format!("Using cached d4r archive ({}).", zip_path.display()));
    }

    if !dir.join("install.sh").is_file() {
        log_line(app, "d4r", "Unpacking d4r archive...");
        emit_d4r_progress(app, "Unpacking d4r archive…", 0, None);
        let file = File::open(&zip_path)?;
        let mut archive = ZipArchive::new(file).context("Opening d4r ZIP archive")?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            let Some(enclosed) = entry.enclosed_name() else {
                continue;
            };
            let dest = dir.join(enclosed);
            if entry.is_dir() {
                fs::create_dir_all(&dest)?;
            } else {
                if let Some(parent) = dest.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut out = File::create(&dest)?;
                std::io::copy(&mut entry, &mut out)?;
                if let Some(mode) = entry.unix_mode() {
                    let _ = fs::set_permissions(&dest, fs::Permissions::from_mode(mode & 0o777));
                }
            }
        }
        log_line(app, "d4r", "Archive unpacked.");
    }

    emit_d4r_progress(
        app,
        "Running d4r installer (fetches NVIDIA DLSS & builds GPU kernels — takes a few minutes)…",
        0,
        None,
    );
    log_line(app, "d4r", "Running bash install.sh --yes (downloads NVIDIA DLSS/Streamline & compiles GPU kernels)...");
    let mut cmd = crate::process::command("bash");
    cmd.arg("install.sh")
        .arg("--yes")
        .current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("WINEDLLOVERRIDES", "winemenubuilder.exe=d");
    if let Some(proton) = crate::config::find_proton_installations().into_iter().next() {
        cmd.env("D4R_PROTON", &proton.path);
        log_line(app, "d4r", &format!("Using Proton: {}", proton.path.display()));
    }
    let mut child = cmd.spawn().context("Running d4r install.sh")?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let tail = Arc::new(Mutex::new(Vec::<String>::new()));
    let app_out = app.clone();
    let tail_out = tail.clone();
    let t_out = std::thread::spawn(move || stream_install_pipe(app_out, stdout, tail_out));
    let app_err = app.clone();
    let tail_err = tail.clone();
    let t_err = std::thread::spawn(move || stream_install_pipe(app_err, stderr, tail_err));
    let status = child.wait().context("Waiting for d4r install.sh")?;
    let _ = t_out.join();
    let _ = t_err.join();
    if !status.success() && !d4r_ready(&dir) {
        let lines = tail.lock().unwrap_or_else(|e| e.into_inner());
        let summary = lines.iter().rev().take(6).rev().cloned().collect::<Vec<_>>().join(" | ");
        log_line(app, "d4r", &format!("d4r installer failed ({status}): {summary}"));
        bail!("d4r installer failed ({status}): {summary}");
    }

    let ini = dir.join("d4r/d4r.ini");
    if ini.is_file() {
        let _ = set_ini_key(&ini, "DLSS", "Model", "game");
        let _ = set_ini_key(&ini, "Engine", "Enabled", "auto");
        let _ = set_ini_key(&ini, "Kernels", "NativeKernels", "on");
        let _ = set_ini_key(&ini, "Kernels", "NativeFp8", "on");
        let _ = set_ini_key(&ini, "Kernels", "Fp8Wmma", "true");
    }
    let shim = dir.join("d4r/nvngx.dll");
    let next = dir.join("d4r/d4r_dlssg_next.dll");
    if dir.join("d4r/fg/dlssg/nvngx.dll_dlssg_host.dll").is_file() && shim.is_file() {
        let _ = fs::copy(&shim, &next);
    }

    ensure!(
        d4r_ready(&dir),
        "d4r installation finished but required files are still missing in {}",
        dir.display()
    );
    if let Some(cache_dir) = d4r_dlssg_cache_dir(&dir) {
        log_line(
            app,
            "d4r",
            &format!("D4R ready: DLSS SR + DLSS-G Frame Generation (kernels: {}).", cache_dir.display()),
        );
    } else {
        log_line(app, "d4r", "D4R ready: DLSS Super Resolution installed (DLSS-G requires RDNA3/RDNA4).");
    }
    Ok(())
}

pub fn install(app: &AppHandle, root: &Path, id: Option<&str>) -> Result<()> {
    let client = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(900))
        .user_agent("LARP Launcher/0.1")
        .build()?;
    if let Some(id) = id {
        #[cfg(target_os = "linux")]
        if id == "d4r" {
            return install_d4r(app, &client);
        }
        let package = lookup(id)?;
        let current = status(root, package);
        if current.status != State::Verified {
            install_one(app, &client, root, package, &current)?;
        }
        return Ok(());
    }
    let mut errors = Vec::new();
    for package in PACKAGES.iter().filter(|p| package_applicable(p)) {
        let current = status(root, package);
        if current.status == State::Missing
            && let Err(error) = install_one(app, &client, root, package, &current)
        {
            errors.push(format!("{}: {error:#}", package.title));
        }
    }
    ensure!(errors.is_empty(), "{}", errors.join("\n"));
    Ok(())
}

pub fn import(app: &AppHandle, root: &Path, id: &str, files: &[PathBuf]) -> Result<()> {
    let package = lookup(id)?;
    let dir = root.join(package.folder);
    ensure!(!files.is_empty(), "Choose at least one runtime file");
    fs::create_dir_all(&dir)?;
    let mut staged = Vec::new();
    for file in files {
        let display = file
            .file_name()
            .context("Missing file name")?
            .to_string_lossy();
        progress(app, package, &format!("Verifying {display}"), 0, None);
        log_line(app, package.id, &format!("Verifying {display}..."));
        let mut source = File::open(file).with_context(|| format!("Opening {}", file.display()))?;
        let actual = hash(&mut source)?;
        source.seek(SeekFrom::Start(0))?;
        if let Some(member) = package
            .members
            .iter()
            .find(|member| member.matches(&actual))
        {
            staged.push((member, stage(source, &dir, member)?));
        } else if let Source::Archive { pin, .. } = package.source {
            staged.extend(
                extract(source, &dir, package.members, pin).with_context(|| {
                    format!(
                        "{} is not a verified file or archive for {}",
                        display, package.title
                    )
                })?,
            );
        } else {
            bail!(
                "SHA-256 mismatch: {display} does not match a file for {}",
                package.title
            );
        }
    }
    commit(&dir, staged)?;
    log_line(app, package.id, &format!("Imported verified files for {}.", package.title));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sdl_license_matches_get_runtimes_layout() {
        let temp = tempfile::tempdir().unwrap();
        let sdl = lookup("sdl").unwrap();
        let license = sdl
            .members
            .iter()
            .find(|m| m.in_archive == "LICENSE.txt")
            .unwrap();
        assert_eq!(license.name, "sdl3-license.txt");

        fs::write(temp.path().join("SDL3.dll"), b"placeholder").unwrap();
        fs::write(temp.path().join("LICENSE.txt"), b"unrelated").unwrap();
        assert_eq!(status(temp.path(), sdl).missing, ["sdl3-license.txt"]);
        fs::write(temp.path().join("sdl3-license.txt"), b"placeholder").unwrap();
        let installed = status(temp.path(), sdl);
        assert!(installed.missing.is_empty());
        assert!(installed.mismatched.contains(&"sdl3-license.txt"));
    }

    #[test]
    fn commit_creates_nested_runtime_directories() {
        let temp = tempfile::tempdir().unwrap();
        let member = Member::new(
            "dlssg_sm86/backend/sample.dll",
            "",
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        );
        let staged = stage(&b"abc"[..], temp.path(), &member).unwrap();
        commit(temp.path(), vec![(&member, staged)]).unwrap();
        assert_eq!(
            fs::read(temp.path().join(member.name)).unwrap().as_slice(),
            b"abc"
        );
    }

    #[test]
    fn invalid_runtime_file_never_replaces_an_installed_file() {
        let temp = tempfile::tempdir().unwrap();
        let old = temp.path().join("sample.dll");
        fs::write(&old, "original").unwrap();
        let member = Member::new(
            "sample.dll",
            "",
            "d00b5b0ab29c3ca101b70c3a5ecb3a01b7ef33766a3383a28a18623083e6123e",
        );
        assert!(stage("modified".as_bytes(), temp.path(), &member).is_err());
        assert_eq!(fs::read_to_string(old).unwrap(), "original");
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn d4r_dlssg_cache_reads_ini_path_when_host_files_exist() {
        let temp = tempfile::tempdir().unwrap();
        let cache = temp.path().join("nvxrt-cache");
        fs::create_dir_all(&cache).unwrap();
        let fg = temp.path().join("d4r/fg/dlssg");
        fs::create_dir_all(fg.join("layer")).unwrap();
        fs::write(fg.join("nvngx.dll_dlssg_host.dll"), b"host").unwrap();
        fs::write(fg.join("dlssg_host.ini"), b"[Host]\n").unwrap();
        fs::write(fg.join("layer/nvxrt_layer.json"), b"{}").unwrap();
        fs::write(
            temp.path().join("d4r/d4r.ini"),
            format!("[FrameGeneration]\nBackend = dlssg\nKernelCache = {}\n", cache.display()),
        )
        .unwrap();
        assert_eq!(d4r_dlssg_cache_dir(temp.path()), Some(cache));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn classifies_rdna2_rdna3_and_rdna4_pci_ids() {
        assert_eq!(classify_amd_pci_id(0x73bf), AmdRdnaGen::Rdna2); // RX 6800 XT
        assert_eq!(classify_amd_pci_id(0x163f), AmdRdnaGen::Rdna2); // Steam Deck Van Gogh
        assert_eq!(classify_amd_pci_id(0x744c), AmdRdnaGen::Rdna3); // RX 7900 XTX
        assert_eq!(classify_amd_pci_id(0x15bf), AmdRdnaGen::Rdna3); // Radeon 780M
        assert_eq!(classify_amd_pci_id(0x150e), AmdRdnaGen::Rdna3); // Radeon 890M (RDNA 3.5)
        assert_eq!(classify_amd_pci_id(0x7550), AmdRdnaGen::Rdna4); // RX 9070 / 9070 XT
        assert_eq!(classify_amd_pci_id(0x7590), AmdRdnaGen::Rdna4); // RX 9060 XT
        assert!(AmdRdnaGen::Rdna4 > AmdRdnaGen::Rdna3 && AmdRdnaGen::Rdna3 > AmdRdnaGen::Rdna2);
    }
}
