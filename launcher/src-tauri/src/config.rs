use std::{
    env, fs,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};

use crate::settings::{self, DEFAULT, SETTINGS};

pub const GAME_EXE: &str = "game_scarlett_master.exe";
pub const THEME_TOKENS: &[&str] = &[
    "bg",
    "bg-elevated",
    "surface",
    "surface-hover",
    "border",
    "border-strong",
    "fg",
    "fg-muted",
    "fg-subtle",
    "accent",
    "accent-fg",
    "ok",
    "warn",
    "danger",
];

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Paths {
    pub game_dir: PathBuf,
    pub larp_exe: PathBuf,
    pub data_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub bindings: PathBuf,
    pub shader_replace: PathBuf,
    pub proton_path: PathBuf,
    pub wine_prefix: PathBuf,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtonInstall {
    pub name: String,
    pub path: PathBuf,
    pub fsr4_capable: bool,
    pub recommended: bool,
    pub warning: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LaunchOptions {
    pub console: String,
    pub resolution: String,
    pub skip_intro: bool,
    pub stream_budget: Option<u64>,
    pub card_budget: Option<u64>,
    pub kept_mips_mb: Option<u64>,
    pub ultimate_edition: bool,
    pub vice_city_pack: bool,
    pub dlss_preset: String,
    pub d4r_linear_lighting: String,
    pub dlss_int8: String,
    pub rt: String,
    pub mip_bias: Option<f32>,
    pub subrender_workers: u8,
    pub lazy_pipelines: bool,
    pub perf_overlay: bool,
    pub hide_pipeline_banner: bool,
    pub auto_minimize: bool,
    pub game_language: String,
    pub ultrawide: bool,
    pub allow_tearing: bool,
    pub vsync: bool,
    pub async_compute: bool,
    pub weather_fix: bool,
    pub ds_triggers: bool,
    pub ds_trigger_strength: String,
    pub ds_lightbar: String,
    pub ds_haptics: bool,
    pub dstorage_cache_gb: Option<u64>,
    pub use_mfg_unlocker: bool,
    pub mfg_unlocker: PathBuf,
    pub fsr4_upgrade: bool,
    pub radv_transfer_queue: bool,
    pub mouse_raw_thread: bool,
    pub vkd3d_device_filter: String,
}

impl Default for LaunchOptions {
    fn default() -> Self {
        let on_linux = cfg!(target_os = "linux");
        Self {
            console: "series-s".into(),
            resolution: DEFAULT.into(),
            skip_intro: true,
            stream_budget: None,
            card_budget: None,
            kept_mips_mb: None,
            ultimate_edition: false,
            vice_city_pack: false,
            dlss_preset: DEFAULT.into(),
            d4r_linear_lighting: "off".into(),
            dlss_int8: "off".into(),
            rt: "hardware".into(),
            mip_bias: None,
            subrender_workers: 0,
            lazy_pipelines: false,
            perf_overlay: false,
            hide_pipeline_banner: false,
            auto_minimize: true,
            game_language: "auto".into(),
            ultrawide: false,
            allow_tearing: true,
            vsync: false,
            async_compute: !on_linux,
            weather_fix: false,
            ds_triggers: true,
            ds_trigger_strength: "strong".into(),
            ds_lightbar: "dynamic".into(),
            ds_haptics: true,
            dstorage_cache_gb: None,
            use_mfg_unlocker: !on_linux,
            mfg_unlocker: PathBuf::new(),
            fsr4_upgrade: on_linux,
            radv_transfer_queue: on_linux,
            mouse_raw_thread: !on_linux,
            vkd3d_device_filter: String::new(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default)]
pub struct Theme {
    pub preset: String,
    pub colors: settings::Values,
}

impl Default for Theme {
    fn default() -> Self {
        Self {
            preset: "sumud".into(),
            colors: Default::default(),
        }
    }
}

/// Use the Windows display language, which may differ from the regional format.
pub fn system_language() -> Option<String> {
    #[cfg(windows)]
    {
        use windows::Win32::Globalization::{GetUserDefaultUILanguage, LCIDToLocaleName};
        let mut name = [0u16; 85];
        // SAFETY: the default sort ID is zero. The binding supplies the buffer length.
        let n = unsafe { LCIDToLocaleName(u32::from(GetUserDefaultUILanguage()), Some(&mut name), 0) };
        if n > 1 {
            return String::from_utf16(&name[..n as usize - 1]).ok();
        }
    }
    #[cfg(not(windows))]
    {
        for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
            if let Ok(raw) = env::var(key) {
                let tag = raw.trim();
                if tag.is_empty() || tag.eq_ignore_ascii_case("C") || tag.eq_ignore_ascii_case("POSIX") {
                    continue;
                }
                let base = tag.split(['.', '@']).next().unwrap_or(tag);
                if !base.is_empty() && !base.eq_ignore_ascii_case("C") && !base.eq_ignore_ascii_case("POSIX") {
                    return Some(base.replace('_', "-"));
                }
            }
        }
    }
    None
}

fn default_language() -> String {
    "auto".into()
}

pub const SUPPORTED_LANGUAGES: &[&str] = &[
    "auto", "ar", "en", "zh-CN", "zh-TW", "es", "pt-BR", "fr", "de", "ru", "it", "pl", "tr", "ko",
];

pub const SUPPORTED_GAME_LANGUAGES: &[&str] = &[
    "auto", "en-US", "fr-FR", "de-DE", "it-IT", "es-ES", "es-MX", "pt-BR", "pt-PT", "ru-RU",
    "pl-PL", "ko-KR", "zh-CN", "zh-TW",
];

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default)]
pub struct Config {
    pub paths: Paths,
    pub launch: LaunchOptions,
    pub theme: Theme,
    #[serde(default = "default_language")]
    pub language: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            paths: Paths::default(),
            launch: LaunchOptions::default(),
            theme: Theme::default(),
            language: default_language(),
        }
    }
}

/// Calibrates first-launch defaults from the detected Linux GPU's VRAM and AMD RDNA
/// generation so RDNA 2/3/4 and 8-24 GB cards boot with safe, tuned settings out of the box.
#[cfg(target_os = "linux")]
pub fn calibrate_launch_for_linux_gpu(
    launch: &mut LaunchOptions,
    vram_bytes: u64,
    rdna_gen: crate::runtimes::AmdRdnaGen,
) {
    let vram_gb = vram_bytes as f64 / (1u64 << 30) as f64;
    launch.console = if vram_gb >= 11.0 {
        "series-x".into()
    } else {
        "series-s".into()
    };
    if vram_gb > 0.0 && vram_gb < 8.5 {
        launch.lazy_pipelines = true;
    }
    match rdna_gen {
        crate::runtimes::AmdRdnaGen::Rdna2 => {
            launch.fsr4_upgrade = false;
            launch.radv_transfer_queue = false;
        }
        crate::runtimes::AmdRdnaGen::Rdna3 | crate::runtimes::AmdRdnaGen::Rdna4 => {
            launch.fsr4_upgrade = true;
            launch.radv_transfer_queue = true;
        }
        crate::runtimes::AmdRdnaGen::Other => {}
    }
}

impl Config {
    pub fn initial(base: &Path) -> Self {
        let from_env = |key| {
            env::var_os(key)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        };
        let cwd = env::current_dir().ok();
        let launcher = env::current_exe().ok();
        let beside = launcher.as_deref().and_then(Path::parent);
        let home = env::var_os("HOME").map(PathBuf::from);
        let mut game_candidates: Vec<PathBuf> = [cwd.as_deref(), beside, beside.and_then(Path::parent)]
            .into_iter()
            .flatten()
            .map(Path::to_owned)
            .collect();
        if let Some(ref home) = home {
            game_candidates.push(home.join("Games/Grand Theft Auto VI/game"));
            game_candidates.push(home.join("Games/GTA VI/game"));
        }
        let game_dir = from_env("LARP_GAME_DIR")
            .or_else(|| {
                game_candidates
                    .into_iter()
                    .find(|dir| dir.join(GAME_EXE).is_file())
            })
            .unwrap_or_default();
        let mut exe_roots: Vec<PathBuf> = [beside, cwd.as_deref(), Some(game_dir.as_path())]
            .into_iter()
            .flatten()
            .filter(|dir| !dir.as_os_str().is_empty())
            .map(Path::to_owned)
            .collect();
        if let Some(dir) = beside {
            exe_roots.push(dir.join("../../../x86_64-pc-windows-msvc/release"));
            exe_roots.push(dir.join("../../../../target/x86_64-pc-windows-msvc/release"));
        }
        let larp_exe = exe_roots
            .into_iter()
            .flat_map(|dir| {
                [
                    dir.join("fefp.exe"),
                    dir.join("bin").join("fefp.exe"),
                    dir.join("vodka.exe"),
                    dir.join("bin").join("vodka.exe"),
                    dir.join("larp.exe"),
                    dir.join("bin").join("larp.exe"),
                ]
            })
            .find(|file| file.is_file())
            .unwrap_or_default();
        let bindings = from_env("LARP_MNK_BINDINGS").unwrap_or_else(|| {
            let file = game_dir.join("bindings.ini");
            if file.is_absolute() && file.is_file() {
                file
            } else {
                PathBuf::new()
            }
        });
        let safe_base_data = if cfg!(target_os = "linux") || is_in_source_tree(base) {
            let legacy_vodka_data = xdg_data_dir().join("vodka").join("data");
            let fefp_data = xdg_data_dir().join("fefp").join("data");
            if !fefp_data.join("7952987A").is_dir() && legacy_vodka_data.join("7952987A").is_dir() {
                legacy_vodka_data
            } else {
                fefp_data
            }
        } else {
            base.join("data")
        };
        let safe_base_cache = if cfg!(target_os = "linux") || is_in_source_tree(base) {
            xdg_cache_dir().join("fefp")
        } else {
            base.join("cache")
        };
        let data_dir = from_env("LARP_DATA_DIR").unwrap_or_else(|| {
            let packaged = game_dir.join("data");
            // On Linux, GTA VI ships a read-only `game/data/ttdb/` asset folder;
            // only reuse `game/data` when VODKA title data (`7952987A`) already lives there.
            let use_packaged = if cfg!(target_os = "linux") {
                packaged.is_absolute()
                    && packaged.join("7952987A").is_dir()
                    && !is_in_source_tree(&packaged)
            } else {
                packaged.is_absolute() && packaged.is_dir() && !is_in_source_tree(&packaged)
            };
            if use_packaged {
                packaged
            } else {
                safe_base_data
            }
        });
        let proton_path = if cfg!(target_os = "linux") {
            from_env("PROTONPATH")
                .filter(|p| p.join("proton").is_file())
                .or_else(|| find_proton_installations().into_iter().next().map(|p| p.path))
                .unwrap_or_default()
        } else {
            PathBuf::new()
        };
        let wine_prefix = if cfg!(target_os = "linux") {
            from_env("WINEPREFIX").unwrap_or_else(default_wine_prefix)
        } else {
            PathBuf::new()
        };
        let mut launch = LaunchOptions::default();
        #[cfg(target_os = "linux")]
        {
            let gpus = crate::hardware::detect_linux_gpus();
            if let Some(primary) = gpus.first() {
                let rdna_gen = crate::runtimes::linux_amd_rdna_gen();
                calibrate_launch_for_linux_gpu(&mut launch, primary.vram_bytes, rdna_gen);
                if gpus.len() >= 2 && primary.discrete && !primary.filter_name.is_empty() {
                    launch.vkd3d_device_filter = primary.filter_name.clone();
                }
            }
        }
        Self {
            paths: Paths {
                game_dir,
                larp_exe,
                data_dir,
                bindings,
                cache_dir: from_env("LARP_CACHE_DIR").unwrap_or(safe_base_cache),
                shader_replace: from_env("LARP_SHADER_REPLACE").unwrap_or_default(),
                proton_path,
                wine_prefix,
            },
            launch,
            ..Self::default()
        }
    }

    pub fn load(base: &Path) -> Result<Self> {
        let path = base.join("launcher-config.json");
        let (bytes, migrated_from_legacy) = match fs::read(&path) {
            Ok(bytes) => (bytes, false),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if let Some(legacy_bytes) = read_legacy_vodka_config(base) {
                    (legacy_bytes, true)
                } else {
                    return Ok(Self::initial(base));
                }
            }
            Err(error) => return Err(error).with_context(|| format!("Opening {}", path.display())),
        };
        let mut config: Self = serde_json::from_slice(&bytes)
            .with_context(|| format!("Reading {}", path.display()))?;
        let beside = env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(Path::to_owned));
        let mut dirty = migrated_from_legacy | migrate_core_exe(&mut config.paths, beside.as_deref());
        if migrated_from_legacy && config.theme.preset == "ember" && config.theme.colors.is_empty() {
            config.theme.preset = "sumud".into();
        }
        if config.launch.subrender_workers != 0 {
            let clamped = config.launch.subrender_workers.clamp(5, 8);
            if clamped != config.launch.subrender_workers {
                config.launch.subrender_workers = clamped;
                dirty = true;
            }
        }
        if config.launch.rt != "hardware" {
            config.launch.rt = "hardware".into();
            dirty = true;
        }
        if cfg!(target_os = "linux") {
            if config.paths.proton_path.as_os_str().is_empty()
                && let Some(first) = find_proton_installations().into_iter().next()
            {
                config.paths.proton_path = first.path;
                dirty = true;
            }
            if config.paths.wine_prefix.as_os_str().is_empty() {
                config.paths.wine_prefix = default_wine_prefix();
                dirty = true;
            }
        }
        if !SUPPORTED_LANGUAGES.contains(&config.language.as_str()) {
            config.language = default_language();
            dirty = true;
        }
        if !SUPPORTED_GAME_LANGUAGES.contains(&config.launch.game_language.as_str()) {
            config.launch.game_language = "auto".into();
            dirty = true;
        }
        if dirty {
            let _ = config.save(base);
        }
        Ok(config)
    }

    pub fn save(&self, base: &Path) -> Result<()> {
        self.validate()?;
        let mut bytes = serde_json::to_vec_pretty(self)?;
        bytes.push(b'\n');
        settings::atomic_write(&base.join("launcher-config.json"), &bytes)
    }

    pub fn validate(&self) -> Result<()> {
        let options = &self.launch;
        ensure!(
            matches!(options.console.as_str(), "series-x" | "series-s"),
            "Choose a console"
        );
        ensure!(
            options.resolution == DEFAULT
                || SETTINGS.iter().any(|def| {
                    def.key == "resolution"
                        && def
                            .choices
                            .iter()
                            .any(|choice| choice.text == options.resolution)
                }),
            "Choose a supported resolution"
        );
        ensure!(
            matches!(
                options.dlss_preset.as_str(),
                "default" | "M" | "L" | "K" | "J" | "E" | "D" | "C" | "B" | "A"
            ),
            "Choose a supported DLSS preset"
        );
        ensure!(
            matches!(
                options.d4r_linear_lighting.as_str(),
                "off" | "half" | "full"
            ),
            "Choose a supported D4R linear lighting mode"
        );
        ensure!(
            matches!(
                options.dlss_int8.as_str(),
                "off"
                    | "auto-precision"
                    | "auto-performance"
                    | "m-int8"
                    | "m-perf"
                    | "l-int8"
                    | "l-perf"
            ),
            "Choose a supported DLSS INT8 mode"
        );
        ensure!(
            matches!(options.rt.as_str(), "hardware" | "off"),
            "Choose a ray tracing mode"
        );
        ensure!(
            SUPPORTED_LANGUAGES.contains(&self.language.as_str()),
            "Choose a supported launcher language"
        );
        ensure!(
            SUPPORTED_GAME_LANGUAGES.contains(&options.game_language.as_str()),
            "Choose a supported game language"
        );
        ensure!(
            options.mip_bias.is_none_or(f32::is_finite),
            "Mip bias must be a finite number"
        );
        ensure!(
            options.subrender_workers == 0 || (5..=8).contains(&options.subrender_workers),
            "Subrender workers must be Auto (0) or between 5 and 8"
        );
        for (label, value) in [
            ("Stream budget", options.stream_budget),
            ("Card budget", options.card_budget),
        ] {
            ensure!(
                value.is_none_or(|amount| (1..=(u64::MAX >> 20)).contains(&amount)),
                "{label} must be a positive number of MB"
            );
        }
        ensure!(
            options
                .dstorage_cache_gb
                .is_none_or(|amount| amount <= (u64::MAX >> 30)),
            "DirectStorage cache cap is too large"
        );
        ensure!(
            matches!(
                self.theme.preset.as_str(),
                "sumud" | "ember" | "obsidian" | "paper" | "zinc" | "chalk"
            ),
            "Unknown theme"
        );
        for (key, value) in &self.theme.colors {
            let digits = value.strip_prefix('#').unwrap_or("");
            ensure!(
                THEME_TOKENS.contains(&key.as_str())
                    && digits.len() == 6
                    && digits.bytes().all(|digit| digit.is_ascii_hexdigit()),
                "Invalid theme color {key}"
            );
        }
        Ok(())
    }
}

pub fn absolute(path: &Path) -> Result<PathBuf> {
    ensure!(path.is_absolute(), "Choose an absolute path");
    // Keep the user-facing Windows path syntax for arguments and environment variables.
    Ok(path.to_owned())
}

fn is_in_source_tree(path: &Path) -> bool {
    path.ancestors().any(|dir| dir.join(".larp-root").is_file())
}

pub fn writable_dir(path: &Path) -> Result<PathBuf> {
    let path = absolute(path)?;
    let missing_msg = if cfg!(windows) {
        "This drive does not exist"
    } else {
        "Parent folder does not exist"
    };
    let parent = path
        .ancestors()
        .find(|dir| dir.exists())
        .context(missing_msg)?;
    let resolved = parent.canonicalize()?;
    ensure!(resolved.is_dir(), "{} is a file", parent.display());
    ensure!(
        !is_in_source_tree(&resolved),
        "Choose a folder outside the LARP source tree"
    );
    Ok(path)
}

pub fn data_dir(path: &Path) -> Result<PathBuf> {
    let dir = writable_dir(path)?;
    writable_dir(&dir.join("7952987A"))?;
    Ok(dir)
}

pub fn is_launcher_exe(path: &Path) -> bool {
    let by_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| {
            n.eq_ignore_ascii_case("fefp-launcher.exe")
                || n.eq_ignore_ascii_case("fefp-launcher")
                || n.eq_ignore_ascii_case("vodka-launcher.exe")
                || n.eq_ignore_ascii_case("larp-launcher.exe")
                || n.eq_ignore_ascii_case("vodka-launcher")
                || n.eq_ignore_ascii_case("larp-launcher")
        });
    if by_name {
        return true;
    }
    if let (Ok(given), Ok(current)) = (path.canonicalize(), std::env::current_exe().and_then(|p| p.canonicalize())) {
        return given == current;
    }
    false
}

pub fn validate_path(key: &str, path: &Path) -> Result<()> {
    match key {
        "gameDir" => {
            ensure!(
                absolute(path)?.join(GAME_EXE).is_file(),
                "Select the folder containing {GAME_EXE}"
            );
        }
        "larpExe" => {
            ensure!(
                absolute(path)?.is_file()
                    && path
                        .extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe")),
                "Select the FEFP executable (fefp.exe)"
            );
            ensure!(
                !is_launcher_exe(path),
                "That is the launcher itself (fefp-launcher). Select fefp.exe instead."
            );
        }
        "dataDir" => {
            data_dir(path)?;
        }
        "cacheDir" => {
            writable_dir(path)?;
        }
        "shaderReplace" => {
            ensure!(
                path.as_os_str().is_empty() || absolute(path)?.is_dir(),
                "Select a shader replacement folder"
            );
        }
        "bindings" | "mfgUnlocker" => {
            let ext = if key == "bindings" { "ini" } else { "dll" };
            ensure!(
                path.as_os_str().is_empty()
                    || (absolute(path)?.is_file()
                        && path
                            .extension()
                            .is_some_and(|given| given.eq_ignore_ascii_case(ext))),
                "Select an existing .{ext} file"
            );
        }
        "protonPath" => {
            if cfg!(target_os = "linux") {
                ensure!(
                    path.as_os_str().is_empty()
                        || (absolute(path)?.is_dir() && path.join("proton").is_file()),
                    "Select a Proton directory containing the 'proton' launcher script"
                );
            }
        }
        "winePrefix" => {
            if cfg!(target_os = "linux") && !path.as_os_str().is_empty() {
                writable_dir(path)?;
            }
        }
        _ => anyhow::bail!("Unknown path field"),
    }
    Ok(())
}

fn read_legacy_vodka_config(base: &Path) -> Option<Vec<u8>> {
    // Only auto-migrate when starting inside the real FEFP config directory,
    // never inside isolated unit-test tempdirs.
    let dir_name = base.file_name().and_then(|n| n.to_str())?;
    if !dir_name.eq_ignore_ascii_case("app.fefp.launcher") {
        return None;
    }
    let parent = base.parent()?;
    fs::read(parent.join("app.skuza.vodka").join("launcher-config.json")).ok()
}

pub fn migrate_core_exe(paths: &mut Paths, beside: Option<&Path>) -> bool {
    let is_legacy_name = paths
        .larp_exe
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| {
            n.eq_ignore_ascii_case("vodka.exe") || n.eq_ignore_ascii_case("larp.exe")
        });
    if is_legacy_name
        && let Some(parent) = paths.larp_exe.parent()
    {
        let sibling = parent.join("fefp.exe");
        if sibling.is_file() {
            paths.larp_exe = sibling;
            return true;
        }
    }
    if is_legacy_name
        && let Some(dir) = beside
    {
        let beside_fefp = dir.join("fefp.exe");
        if beside_fefp.is_file() {
            paths.larp_exe = beside_fefp;
            return true;
        }
    }
    if (paths.larp_exe.as_os_str().is_empty() || !paths.larp_exe.is_file())
        && let Some(dir) = beside
    {
        for name in ["fefp.exe", "vodka.exe"] {
            let candidate = dir.join(name);
            if candidate.is_file() {
                paths.larp_exe = candidate;
                return true;
            }
        }
    }
    false
}

fn xdg_data_dir() -> PathBuf {
    env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
        .unwrap_or_else(|| PathBuf::from("/tmp"))
}

fn xdg_cache_dir() -> PathBuf {
    env::var_os("XDG_CACHE_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache")))
        .unwrap_or_else(|| PathBuf::from("/tmp"))
}

pub fn default_wine_prefix() -> PathBuf {
    let data = xdg_data_dir();
    for existing in [
        data.join("fefp").join("pfx"),
        data.join("vodka").join("pfx"),
        data.join("larp").join("pfx"),
    ] {
        if existing.join("pfx").join("system.reg").is_file()
            || existing.join("system.reg").is_file()
        {
            return existing;
        }
    }
    data.join("fefp").join("pfx")
}

fn parse_ge_proton_version(name: &str) -> Option<(u32, u32)> {
    let rest = name
        .strip_prefix("GE-Proton")
        .or_else(|| name.strip_prefix("ge-proton"))?;
    let mut parts = rest.split('-');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    Some((major, minor))
}

#[cfg(target_os = "linux")]
pub fn find_proton_installations() -> Vec<ProtonInstall> {
    let mut roots = Vec::new();
    if let Some(home) = env::var_os("HOME").map(PathBuf::from) {
        roots.push(home.join(".local/share/Steam/compatibilitytools.d"));
        roots.push(home.join(".steam/root/compatibilitytools.d"));
        roots.push(home.join(".steam/steam/compatibilitytools.d"));
        roots.push(home.join(".local/share/Steam/steamapps/common"));
    }
    roots.push(PathBuf::from("/usr/share/steam/compatibilitytools.d"));

    let mut seen = std::collections::HashSet::new();
    let mut found = Vec::new();
    for root in roots {
        let Ok(entries) = fs::read_dir(&root) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() || !path.join("proton").is_file() {
                continue;
            }
            let canonical = fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
            if !seen.insert(canonical) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let script = fs::read_to_string(path.join("proton")).unwrap_or_default();
            let fsr4_capable = script.contains("PROTON_FSR4_UPGRADE");
            let ge_ver = parse_ge_proton_version(&name);
            let mut warning = None;
            let mut recommended = false;
            if let Some((maj, min)) = ge_ver {
                if (maj, min) == (11, 6) {
                    warning = Some(
                        "GE-Proton11-6 has a known RADV/dxil-spirv issue with GTA VI; use GE-Proton11-16 or newer."
                            .into(),
                    );
                } else if (maj, min) >= (11, 16) && fsr4_capable {
                    recommended = true;
                }
            } else if name.to_ascii_lowercase().contains("cachyos") && !fsr4_capable {
                warning = Some("This Proton build does not advertise PROTON_FSR4_UPGRADE.".into());
            }
            found.push(ProtonInstall {
                name,
                path,
                fsr4_capable,
                recommended,
                warning,
            });
        }
    }

    found.sort_by(|a, b| {
        b.recommended
            .cmp(&a.recommended)
            .then_with(|| b.fsr4_capable.cmp(&a.fsr4_capable))
            .then_with(|| b.warning.is_none().cmp(&a.warning.is_none()))
            .then_with(|| parse_ge_proton_version(&b.name).cmp(&parse_ge_proton_version(&a.name)))
            .then_with(|| b.name.cmp(&a.name))
    });
    found
}

#[cfg(not(target_os = "linux"))]
pub fn find_proton_installations() -> Vec<ProtonInstall> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dlss_int8_defaults_to_off_and_validates_modes() {
        let mut config: Config =
            serde_json::from_str(r#"{"launch": {"dlssPreset": "K"}}"#).unwrap();
        assert_eq!(config.launch.dlss_int8, "off");
        for mode in [
            "off",
            "auto-precision",
            "auto-performance",
            "m-int8",
            "m-perf",
            "l-int8",
            "l-perf",
        ] {
            config.launch.dlss_int8 = mode.into();
            config.validate().unwrap();
        }
        config.launch.dlss_int8 = "unsupported".into();
        assert_eq!(
            config.validate().unwrap_err().to_string(),
            "Choose a supported DLSS INT8 mode"
        );
    }

    #[test]
    fn launcher_language_follows_windows_unless_explicitly_chosen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("launcher-config.json");
        for (json, expected) in [
            ("{}", "auto"),
            (r#"{"language":"en"}"#, "en"),
            (r#"{"language":"ar"}"#, "ar"),
            (r#"{"language":"unknown"}"#, "auto"),
        ] {
            fs::write(&path, json).unwrap();
            let config = Config::load(dir.path()).unwrap();
            assert_eq!(config.language, expected);
            assert_eq!(config.launch.game_language, "auto");
            config.validate().unwrap();
        }
    }

    #[test]
    fn migrates_legacy_rt_off_to_hardware() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("launcher-config.json"),
            r#"{"launch": {"rt": "off"}}"#,
        )
        .unwrap();
        let loaded = Config::load(dir.path()).unwrap();
        assert_eq!(loaded.launch.rt, "hardware");
    }

    #[test]
    fn migrates_legacy_vodka_and_larp_exe_to_fefp_exe() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join("vodka.exe");
        let fefp = dir.path().join("fefp.exe");
        fs::write(&legacy, b"old").unwrap();
        fs::write(&fefp, b"new").unwrap();
        let mut paths = Paths {
            larp_exe: legacy,
            ..Paths::default()
        };
        assert!(migrate_core_exe(&mut paths, None));
        assert_eq!(paths.larp_exe, fefp);

        // Also test seamless Vodka -> FEFP config migration
        let cfg_root = tempfile::tempdir().unwrap();
        let vodka_cfg_dir = cfg_root.path().join("app.skuza.vodka");
        let fefp_cfg_dir = cfg_root.path().join("app.fefp.launcher");
        fs::create_dir_all(&vodka_cfg_dir).unwrap();
        fs::create_dir_all(&fefp_cfg_dir).unwrap();
        fs::write(
            vodka_cfg_dir.join("launcher-config.json"),
            r#"{"paths":{"gameDir":"/games/gtavi"},"theme":{"preset":"ember","colors":{}}}"#,
        )
        .unwrap();
        let migrated = Config::load(&fefp_cfg_dir).unwrap();
        assert_eq!(migrated.paths.game_dir, PathBuf::from("/games/gtavi"));
        assert_eq!(migrated.theme.preset, "sumud");
        assert!(fefp_cfg_dir.join("launcher-config.json").is_file());
    }

    #[test]
    fn config_round_trips_paths_launch_and_palette() {
        let dir = tempfile::tempdir().unwrap();
        let mut config = Config::initial(dir.path());
        config.launch.resolution = "2560x1440".into();
        config.launch.card_budget = Some(6144);
        config.theme.preset = "paper".into();
        config
            .theme
            .colors
            .insert("accent".into(), "#333333".into());
        config.save(dir.path()).unwrap();
        assert_eq!(Config::load(dir.path()).unwrap(), config);
        config
            .theme
            .colors
            .insert("accent".into(), "#xyzxyz".into());
        assert!(config.save(dir.path()).is_err());
        assert_eq!(
            Config::load(dir.path()).unwrap().theme.colors["accent"],
            "#333333"
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_initial_uses_xdg_cache_and_data_outside_config() {
        let dir = tempfile::tempdir().unwrap();
        let config = Config::initial(dir.path());
        assert!(
            !config.paths.cache_dir.starts_with(dir.path()),
            "cache_dir should default to XDG cache, not config dir: {}",
            config.paths.cache_dir.display()
        );
        assert!(
            !config.paths.data_dir.starts_with(dir.path()),
            "data_dir should default to XDG data, not config dir: {}",
            config.paths.data_dir.display()
        );
        assert!(
            !config.paths.data_dir.ends_with("game/data"),
            "data_dir must not collide with GTA VI game/data/ttdb assets: {}",
            config.paths.data_dir.display()
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_gpu_calibration_adapts_by_rdna_gen_and_vram() {
        use crate::runtimes::AmdRdnaGen;
        let gi = 1u64 << 30;

        let mut rdna4 = LaunchOptions::default();
        calibrate_launch_for_linux_gpu(&mut rdna4, 16 * gi, AmdRdnaGen::Rdna4);
        assert_eq!(rdna4.console, "series-x");
        assert!(rdna4.fsr4_upgrade);
        assert!(rdna4.radv_transfer_queue);
        assert!(!rdna4.lazy_pipelines);

        let mut rdna3_8g = LaunchOptions::default();
        calibrate_launch_for_linux_gpu(&mut rdna3_8g, 8 * gi, AmdRdnaGen::Rdna3);
        assert_eq!(rdna3_8g.console, "series-s");
        assert!(rdna3_8g.fsr4_upgrade);
        assert!(rdna3_8g.radv_transfer_queue);
        assert!(rdna3_8g.lazy_pipelines);

        let mut rdna2_16g = LaunchOptions::default();
        calibrate_launch_for_linux_gpu(&mut rdna2_16g, 16 * gi, AmdRdnaGen::Rdna2);
        assert_eq!(rdna2_16g.console, "series-x");
        assert!(!rdna2_16g.fsr4_upgrade);
        assert!(!rdna2_16g.radv_transfer_queue);
    }
}
