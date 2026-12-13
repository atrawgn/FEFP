//! Hardware AMD Radeon Anti-Lag 2 (`IAmdExtAntiLagApi`, MIT-licensed SDK ABI).
//!
//! Works natively with zero external DLL downloads on:
//! - Linux / Proton (`vkd3d-proton` + Mesa RADV `VK_AMD_anti_lag`), via
//!   `ID3D12Device::QueryInterface(IID_IAmdExtAntiLagApi)` or Proton's `amdxc64.dll`.
//! - Windows (AMD Adrenalin), via `amdxc64.dll`'s `AmdExtD3DCreateInterface`.
//!
//! When active, `crate::reflex` delegates simulation-start pacing and end-of-frame
//! markers here instead of running software JIT sleep, and `dlssfg` / `host` tag
//! real vs interpolated presents so Anti-Lag 2 paces frame generation accurately.

use std::ffi::c_void;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering::Relaxed};
use std::sync::{Mutex, OnceLock, PoisonError};

use windows::core::{GUID, Interface};

/// `MIDL_INTERFACE("44085fbe-e839-40c5-bf38-0ebc5ab4d0a6") IAmdExtAntiLagApi`.
const IID_AMD_EXT_ANTI_LAG_API: GUID =
    GUID::from_values(0x4408_5fbe, 0xe839, 0x40c5, [0xbf, 0x38, 0x0e, 0xbc, 0x5a, 0xb4, 0xd0, 0xa6]);

const MODE_ENABLED: u32 = 1;
const MODE_DISABLED: u32 = 2;

const FLAG_SIGNAL_FG_FRAME_TYPE: u32 = 1 << 2;
const FLAG_IS_INTERPOLATED_FRAME: u32 = 1 << 3;
const FLAG_SIGNAL_END_OF_FRAME_IDX: u32 = 1 << 5;

/// `AMD::AntiLag2DX12::APIData_v1` (32 bytes).
#[repr(C)]
struct ApiDataV1 {
    ui_size: u32,
    ui_version: u32,
    e_mode: u32,
    s_control_str: *const u8,
    ui_control_str_length: u32,
    max_fps: u32,
}

/// `AMD::AntiLag2DX12::APIData_v2` (176 bytes).
#[repr(C)]
struct ApiDataV2 {
    ui_size: u32,
    ui_version: u32,
    flags: u32,
    _pad: u32,
    frame_idx: u64,
    reserved: [u64; 19],
}

const _: () = assert!(size_of::<ApiDataV1>() == 32 && size_of::<ApiDataV2>() == 176);

#[repr(C)]
struct IUnknownVtbl {
    query_interface: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
}

#[repr(C)]
struct IAmdExtAntiLagApiVtbl {
    base: IUnknownVtbl,
    update_anti_lag_state: unsafe extern "system" fn(*mut c_void, *mut c_void) -> i32,
}

struct Api {
    /// Live `IAmdExtAntiLagApi*` (lives for the process; D3D12/vkd3d-proton free-threaded).
    iface: usize,
    /// Where it came from (`"amdxc64"` or `"vkd3d-proton"`).
    source: &'static str,
}

impl Api {
    #[inline]
    unsafe fn update_state(&self, data: *mut c_void) -> i32 {
        let ptr = self.iface as *mut c_void;
        // SAFETY: `iface` is a valid COM object whose first field points to `IAmdExtAntiLagApiVtbl`.
        unsafe {
            let vtbl = *(ptr as *const *const IAmdExtAntiLagApiVtbl);
            ((*vtbl).update_anti_lag_state)(ptr, data)
        }
    }
}

static API: OnceLock<Result<Api, String>> = OnceLock::new();
/// 0 = off, 1 = on (default on: activates automatically on AMD drivers exposing Anti-Lag 2).
static WANTED: AtomicU8 = AtomicU8::new(1);
static GIVEN: AtomicU8 = AtomicU8::new(NONE);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static FRAME_IDX: AtomicU64 = AtomicU64::new(0);
const NONE: u8 = u8::MAX;

/// Enables or disables AMD Anti-Lag 2 live from any thread.
pub fn set(on: bool) {
    WANTED.store(u8::from(on), Relaxed);
}

/// Whether hardware AMD Anti-Lag 2 is currently active.
pub fn active() -> bool {
    ACTIVE.load(Relaxed)
}

/// Effective wanted state:
/// - Paused while Intel XeSS FG runs its own XeLL pacer.
/// - Paused under Wine/Proton (Mesa RADV) while FSR/DLSS frame generation is active:
///   RADV's `VK_AMD_anti_lag` delimits frames on every `vkQueuePresentKHR` (including
///   interpolated compute-queue presents), losing graphics-queue tracking and hurting
///   1% lows; pausing hardware Anti-Lag 2 hands pacing cleanly to `reflex`'s title-frame
///   software JIT pacer until FG is turned off.
fn wanted_now() -> u8 {
    if crate::xefg::on() || (crate::host::on_wine() && crate::dlssfg::running().is_some()) {
        return 0;
    }
    WANTED.load(Relaxed)
}

/// For the F10 settings menu: live AMD Anti-Lag 2 status.
pub fn status() -> String {
    let wanted = WANTED.load(Relaxed);
    if crate::xefg::on() {
        return if wanted != 0 {
            "Paused while XeSS frame generation uses Intel XeLL.".to_owned()
        } else {
            String::new()
        };
    }
    if crate::host::on_wine() && crate::dlssfg::running().is_some() {
        return if wanted != 0 {
            "Paused under Proton while Frame Gen runs (title-frame JIT pacer active).".to_owned()
        } else {
            String::new()
        };
    }
    if GIVEN.load(Relaxed) != wanted {
        return "Applied at the title's next frame.".to_owned();
    }
    if wanted == 0 {
        return String::new();
    }
    if ACTIVE.load(Relaxed) {
        let via = API.get().and_then(|r| r.as_ref().ok()).map_or("driver", |a| a.source);
        return match crate::reflex::latency_ms() {
            Some(ms) => format!("AMD Anti-Lag 2 active via {via} ({ms:.1} ms)."),
            None => format!("AMD Anti-Lag 2 active via {via}."),
        };
    }
    match API.get() {
        Some(Err(why)) => format!("Not available: {why}."),
        _ => "Not available on this GPU/driver.".to_owned(),
    }
}

fn load() -> Result<Api, String> {
    let host = crate::host::host().ok_or("no host device")?;
    let device = host.device.as_raw();
    if device.is_null() {
        return Err("null host device".into());
    }
    let (iface, source) = query_amdxc64(device)
        .map(|p| (p, "amdxc64"))
        .or_else(|| query_direct(device).map(|p| (p, "vkd3d-proton")))
        .ok_or_else(|| "driver does not expose IAmdExtAntiLagApi (needs AMD Adrenalin or Mesa RADV with VK_AMD_anti_lag)".to_owned())?;

    let api = Api { iface: iface as usize, source };
    let mut init = ApiDataV1 {
        ui_size: size_of::<ApiDataV1>() as u32,
        ui_version: 1,
        e_mode: MODE_DISABLED,
        s_control_str: std::ptr::null(),
        ui_control_str_length: 0,
        max_fps: 0,
    };
    // SAFETY: `api` was just returned by the driver; `init` matches `APIData_v1`.
    let hr = unsafe { api.update_state(std::ptr::from_mut(&mut init).cast()) };
    if hr < 0 {
        // SAFETY: release failed interface.
        unsafe {
            let vtbl = *(iface as *const *const IUnknownVtbl);
            ((*vtbl).release)(iface);
        }
        return Err(format!("Anti-Lag 2 init refused ({hr:#010x})"));
    }
    Ok(api)
}

fn query_amdxc64(device: *mut c_void) -> Option<*mut c_void> {
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
    // SAFETY: NUL-terminated ASCII module & export names.
    unsafe {
        let module = GetModuleHandleA(c"amdxc64.dll".as_ptr().cast());
        if module.is_null() {
            return None;
        }
        let proc = GetProcAddress(module, c"AmdExtD3DCreateInterface".as_ptr().cast())?;
        let create: unsafe extern "C" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32 =
            std::mem::transmute(proc);
        let mut out = null_mut();
        let hr = create(device, &IID_AMD_EXT_ANTI_LAG_API, &mut out);
        (hr == 0 && !out.is_null()).then_some(out)
    }
}

fn query_direct(device: *mut c_void) -> Option<*mut c_void> {
    // SAFETY: `device` is a live `ID3D12Device` COM object.
    unsafe {
        let vtbl = *(device as *const *const IUnknownVtbl);
        let mut out = null_mut();
        let hr = ((*vtbl).query_interface)(device, &IID_AMD_EXT_ANTI_LAG_API, &mut out);
        (hr == 0 && !out.is_null()).then_some(out)
    }
}

#[cold]
fn give(wanted: u8) {
    static GIVING: Mutex<()> = Mutex::new(());
    let _one = GIVING.lock().unwrap_or_else(PoisonError::into_inner);
    if GIVEN.load(Relaxed) == wanted {
        return;
    }
    let on = wanted != 0;
    let api = if on { Some(API.get_or_init(load)) } else { API.get() };
    let active = match api {
        None => false,
        Some(Err(why)) => {
            if on {
                tracing::info!("Anti-Lag 2: not available: {why}");
            }
            false
        }
        Some(Ok(api)) => {
            let mut data = ApiDataV1 {
                ui_size: size_of::<ApiDataV1>() as u32,
                ui_version: 1,
                e_mode: if on { MODE_ENABLED } else { MODE_DISABLED },
                s_control_str: std::ptr::null(),
                ui_control_str_length: 0,
                max_fps: 0,
            };
            // SAFETY: valid `IAmdExtAntiLagApi` and `APIData_v1`.
            let hr = unsafe { api.update_state(std::ptr::from_mut(&mut data).cast()) };
            if hr < 0 {
                tracing::warn!(hr = format_args!("{hr:#010x}"), "Anti-Lag 2: UpdateAntiLagState refused");
                false
            } else if on {
                tracing::info!(via = api.source, "Anti-Lag 2: hardware low-latency pacing active");
                true
            } else {
                tracing::info!("Anti-Lag 2: off");
                false
            }
        }
    };
    ACTIVE.store(active, Relaxed);
    GIVEN.store(wanted, Relaxed);
}

fn api() -> Option<&'static Api> {
    let wanted = wanted_now();
    if GIVEN.load(Relaxed) != wanted {
        give(wanted);
    }
    if !ACTIVE.load(Relaxed) {
        return None;
    }
    API.get()?.as_ref().ok()
}

fn enable_params(on: bool, max_fps: u32) -> ApiDataV1 {
    ApiDataV1 {
        ui_size: size_of::<ApiDataV1>() as u32,
        ui_version: 1,
        e_mode: if on { MODE_ENABLED } else { MODE_DISABLED },
        s_control_str: std::ptr::null(),
        ui_control_str_length: 0,
        max_fps,
    }
}

/// Called right before `ingame_tick` polls input: invokes AMD Anti-Lag 2's
/// per-frame `UpdateAntiLagState(&APIData_v1)` so the driver inserts its
/// hardware latency-reducing delay. Returns `true` if the call succeeded.
pub(crate) fn sleep() -> bool {
    let Some(api) = api() else { return false };
    FRAME_IDX.fetch_add(1, Relaxed);
    let cap = if crate::dlssfg::running().is_some() { 0 } else { crate::frame::target_fps() };
    let mut data = enable_params(true, cap);
    // SAFETY: live `IAmdExtAntiLagApi` and valid `APIData_v1` per AMD Anti-Lag 2 DX12 SDK.
    let hr = unsafe { api.update_state(std::ptr::from_mut(&mut data).cast()) };
    hr >= 0
}

/// Called when main frame rendering submission completes (before present / FG).
pub(crate) fn mark_end_of_frame_rendering() {
    if !ACTIVE.load(Relaxed) {
        return;
    }
    let Some(Ok(api)) = API.get() else { return };
    let mut data = fg_params(FLAG_SIGNAL_END_OF_FRAME_IDX);
    // SAFETY: live interface and valid `APIData_v2`.
    let _ = unsafe { api.update_state(std::ptr::from_mut(&mut data).cast()) };
}

/// Called immediately before `SwapChain::Present` so Anti-Lag 2 knows whether
/// the presented frame is an interpolated FG frame or a real rendered frame.
pub(crate) fn set_frame_gen_frame_type(interpolated: bool) {
    if !ACTIVE.load(Relaxed) {
        return;
    }
    let Some(Ok(api)) = API.get() else { return };
    let flags = FLAG_SIGNAL_FG_FRAME_TYPE | if interpolated { FLAG_IS_INTERPOLATED_FRAME } else { 0 };
    let mut data = fg_params(flags);
    // SAFETY: live interface and valid `APIData_v2`.
    let _ = unsafe { api.update_state(std::ptr::from_mut(&mut data).cast()) };
}

fn fg_params(flags: u32) -> ApiDataV2 {
    ApiDataV2 {
        ui_size: size_of::<ApiDataV2>() as u32,
        ui_version: 2,
        flags,
        _pad: 0,
        frame_idx: FRAME_IDX.load(Relaxed),
        reserved: [0; 19],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn antilag2_abi_layouts_and_flags_match_amd_sdk() {
        assert_eq!(size_of::<ApiDataV1>(), 32);
        assert_eq!(size_of::<ApiDataV2>(), 176);
        assert_eq!(std::mem::offset_of!(ApiDataV1, s_control_str), 16);
        assert_eq!(std::mem::offset_of!(ApiDataV2, frame_idx), 16);
        let v1 = enable_params(true, 0);
        assert_eq!(v1.ui_size, 32);
        assert_eq!(v1.ui_version, 1);
        assert_eq!(v1.e_mode, MODE_ENABLED);
        FRAME_IDX.store(9, Relaxed);
        let real = fg_params(FLAG_SIGNAL_FG_FRAME_TYPE);
        let interp = fg_params(FLAG_SIGNAL_FG_FRAME_TYPE | FLAG_IS_INTERPOLATED_FRAME);
        assert_eq!(real.ui_size, 176);
        assert_eq!(real.ui_version, 2);
        assert_eq!(real.flags, 0x04);
        assert_eq!(interp.flags, 0x0C);
        assert_eq!(real.frame_idx, 9);
        assert_eq!(fg_params(FLAG_SIGNAL_END_OF_FRAME_IDX).flags, 0x20);
    }
}
