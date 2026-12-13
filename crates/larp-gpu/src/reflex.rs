//! Reflex (NVIDIA's low latency mode): the driver holds the title's update
//! thread at the start of a game tick until the card can take the frame that
//! tick makes, so the frame's input is read as late as it can be and no
//! frame waits in the queue behind another.
//!
//! The driver needs two things from an application: a call in which it may
//! sleep, just before a frame's simulation reads its input, and markers that
//! say where a frame's simulation, its submission and its present begin and
//! end, each with the frame's number. The title has neither (a console has
//! no such driver), so the layer gives both from what it knows of the
//! title's frame:
//!
//! - The sleep and the simulation's markers stand around the title's
//!   in-game tick (`larp_game::hooks::Hooks::ingame_tick`), on its update
//!   thread: the tick runs the job graph that reads the pads, updates the
//!   game, then waits for the render thread and builds the frame's draws.
//! - The submission begins where the title's submit thread begins a frame
//!   (the origin event, [`crate::frame`]) and ends at its present; the
//!   present's markers stand around the layer's present of it. With frame
//!   generation that is where the frame is handed over: the driver puts the
//!   number on the swap chain's next present, whichever picture that shows.
//!
//! A frame's number is given at its tick and has to stand on its present,
//! which another thread makes a tick or two later. It goes there with the
//! frame, by the three places where the title hands a frame on:
//!
//! - The update thread flips the frame heaps once in the tick, when the
//!   render thread has finished the frame before and before it is let into
//!   this one ([`frame_built`]): the tick's number waits there for the
//!   render thread. A number still waiting from an earlier flip is of a
//!   frame the render thread never began.
//! - The render thread begins a frame by posting its token item to the
//!   submit thread ([`frame_posted`], `Hooks::post_frame_token`): the
//!   number joins a queue in the items' order, or with no number waiting
//!   (a frame no tick built: the loading screen) a new one does.
//! - The submit thread runs that item as the origin event and takes the
//!   queue's oldest number; the present that follows carries it.
//!
//! A tick that builds no frame (a change of the game's state) marks a
//! simulation whose number no present takes.
//!
//! The calls are NVAPI's (`nvapi64.dll`): the driver's own on Windows, and
//! under Proton dxvk-nvapi's, which hands them to vkd3d-proton's low latency
//! device (`VK_NV_low_latency2`). dxvk-nvapi numbers the frames anew in the
//! order it first sees each; vkd3d-proton takes the number 0 as none,
//! expects the presents' numbers to rise, and gives each submission the
//! lowest number of a simulation start above the last present's end. Numbers
//! from one counter, first marked at their ticks and presented in the ticks'
//! order, meet all of it; where frames of ticks and frames of none mix (into
//! and out of the loading screen) a present can come out of order, and
//! vkd3d-proton then leaves it without a number.
//!
//! The mode is asked for ([`set`]: off, on, or on with boost, which also
//! holds the card at its highest clock whatever the load) by the layer's
//! settings, at the start and from its menu while the title runs. What is
//! asked for is given to the driver by the title's thread that next comes
//! to a tick, an origin event or a present, so these calls are first made
//! where the host device is sure to be there. Under Proton NVAPI is not
//! loaded at all while the mode stays off; on Windows the driver profile
//! has loaded it before the device (`crate::nvprofile`).

use std::collections::VecDeque;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, Ordering::Relaxed};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use windows::core::Interface;

/// NVAPI's functions, by their numbers for `nvapi_QueryInterface`.
const INITIALIZE: u32 = 0x0150_E828;
const SET_SLEEP_MODE: u32 = 0xAC1C_A9E0;
const SLEEP: u32 = 0x852C_D1D2;
const SET_LATENCY_MARKER: u32 = 0xD998_4C05;

/// `NV_SET_SLEEP_MODE_PARAMS_V1`.
#[repr(C)]
struct SleepMode {
    version: u32,
    low_latency: u8,
    boost: u8,
    /// The shortest frame the driver's sleep allows, 0 for no limit.
    minimum_interval_us: u32,
    use_markers: u8,
    use_min_queue_time: u8,
    reserved: [u8; 30],
}

/// `NV_LATENCY_MARKER_PARAMS_V1`.
#[repr(C)]
struct Marker {
    version: u32,
    frame: u64,
    kind: u32,
    reserved0: u64,
    reserved: [u8; 56],
}

const _: () = assert!(size_of::<SleepMode>() == 44 && size_of::<Marker>() == 88);

/// A structure's version word: its size, and version 1 above it.
pub(crate) const fn version<T>() -> u32 {
    size_of::<T>() as u32 | 1 << 16
}

/// `NV_LATENCY_MARKER_TYPE`.
#[derive(Clone, Copy)]
#[repr(u32)]
enum Kind {
    SimulationStart = 0,
    SimulationEnd = 1,
    SubmitStart = 2,
    SubmitEnd = 3,
    PresentStart = 4,
    PresentEnd = 5,
}

struct Api {
    /// The host device (it lives as long as the process), as NVAPI takes it.
    device: usize,
    set_sleep_mode: unsafe extern "C" fn(*mut c_void, *mut SleepMode) -> i32,
    sleep: unsafe extern "C" fn(*mut c_void) -> i32,
    marker: unsafe extern "C" fn(*mut c_void, *mut Marker) -> i32,
}

/// What the driver's low latency mode is asked to be.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Mode {
    Off = 0,
    On = 1,
    /// On, and the card held at its highest clock.
    Boost = 2,
}

/// NVAPI's calls, or why there are none; looked for when the mode is first
/// asked to be on.
static API: OnceLock<Result<Api, String>> = OnceLock::new();
/// The mode asked for, the one last given to the driver (`NONE` before the
/// first), and whether the driver has the mode on.
static WANTED: AtomicU8 = AtomicU8::new(Mode::On as u8);
static GIVEN: AtomicU8 = AtomicU8::new(NONE);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static SOFTWARE: AtomicBool = AtomicBool::new(false);
/// Smoothed input-to-GPU-finish latency in tenths of a millisecond (0: none yet).
static LATENCY_MS_X10: AtomicU32 = AtomicU32::new(0);
const NONE: u8 = u8::MAX;

/// `LARP_SW_REFLEX=0` disables the CPU-side just-in-time low-latency fallback
/// used on GPUs/drivers without NVAPI Reflex (e.g. AMD RADV under Linux/Proton).
fn software_allowed() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| {
        std::env::var("LARP_SW_REFLEX")
            .ok()
            .is_none_or(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "0" | "off" | "false" | "no"))
    })
}

/// Measured input-to-GPU-completion latency in milliseconds, if recent frames
/// carried tick timestamps.
pub(crate) fn latency_ms() -> Option<f32> {
    let v = LATENCY_MS_X10.load(Relaxed);
    (v > 0).then(|| v as f32 / 10.0)
}

/// Compact mode tag for the F9 performance HUD.
pub(crate) fn mode_tag() -> Option<&'static str> {
    if crate::antilag2::active() {
        return Some("AntiLag2");
    }
    if !ACTIVE.load(Relaxed) {
        return None;
    }
    let boost = GIVEN.load(Relaxed) == Mode::Boost as u8;
    Some(match (SOFTWARE.load(Relaxed), boost) {
        (true, true) => "LowLat+",
        (true, false) => "LowLat",
        (false, true) => "Reflex+",
        (false, false) => "Reflex",
    })
}

/// Asks for `mode`, from any thread at any time.
pub fn set(mode: Mode) {
    WANTED.store(mode as u8, Relaxed);
}

/// For the settings menu: how the mode stands now.
pub fn status() -> String {
    let wanted = WANTED.load(Relaxed);
    if crate::xefg::on() && !reflex_with_xefg() {
        return if wanted != Mode::Off as u8 {
            "Paused while XeSS frame generation uses Intel XeLL.".to_owned()
        } else {
            String::new()
        };
    }
    if GIVEN.load(Relaxed) != wanted {
        return "Given to the driver at the title's next frame.".to_owned();
    }
    if wanted != Mode::Off as u8 && SOFTWARE.load(Relaxed) {
        if crate::antilag2::active() {
            return "Paused while hardware AMD Anti-Lag 2 is active.".to_owned();
        }
        let boost = if wanted == Mode::Boost as u8 { " (boost)" } else { "" };
        return match latency_ms() {
            Some(ms) => format!("Software low-latency{boost} active ({ms:.1} ms)."),
            None => format!("Software low-latency{boost} active (just-in-time pacing)."),
        };
    }
    match API.get() {
        Some(Err(why)) if wanted != Mode::Off as u8 => format!("Not there: {why}."),
        _ if wanted != Mode::Off as u8 && !ACTIVE.load(Relaxed) => "The driver refused the mode.".to_owned(),
        _ => String::new(),
    }
}

/// `LARP_REFLEX_WITH_XEFG=1` overrides the automatic pause of NVAPI Reflex while
/// Intel XeSS Frame Generation (which runs its own XeLL pacer and doubles DXGI
/// presents) is active.
fn reflex_with_xefg() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("LARP_REFLEX_WITH_XEFG").is_some_and(|v| v == "1"))
}

/// Where the calls go: Streamline's where it is set up
/// (`crate::streamline`: DLSS frame generation needs Reflex to go through
/// it), NVAPI's when the driver supports it, else our software JIT pacer.
#[derive(Clone, Copy)]
enum Backend {
    Nvapi(&'static Api),
    Streamline,
    Software { boost: bool },
}

/// Effective Reflex mode:
/// - While Intel XeSS FG is active (running its own XeLL pacer on a proxy swap
///   chain), pause raw NVAPI Reflex so the two sleepers do not fight over
///   mismatched DXGI present counts (#224).
/// - While NVIDIA DLSS Frame Generation through Streamline is enabled, promote
///   `Off` to `On` because DLSS-G requires Reflex.
fn wanted_now() -> u8 {
    let wanted = WANTED.load(Relaxed);
    if crate::xefg::on() && !reflex_with_xefg() {
        if wanted != Mode::Off as u8 {
            static SAID: AtomicBool = AtomicBool::new(false);
            if !SAID.swap(true, Relaxed) {
                tracing::info!(
                    "Reflex: paused while XeSS frame generation uses Intel XeLL (set LARP_REFLEX_WITH_XEFG=1 to force both)"
                );
            }
        }
        return Mode::Off as u8;
    }
    if wanted == Mode::Off as u8 && crate::streamline::active() && crate::dlssfg::dlss_wanted() {
        Mode::On as u8
    } else {
        wanted
    }
}

/// The calls while the mode is on. A change of what is asked for is given
/// to the driver first.
fn api() -> Option<Backend> {
    let wanted = wanted_now();
    if GIVEN.load(Relaxed) != wanted {
        give(wanted);
    }
    if !ACTIVE.load(Relaxed) {
        return None;
    }
    if crate::streamline::active() {
        return Some(Backend::Streamline);
    }
    if SOFTWARE.load(Relaxed) {
        return Some(Backend::Software { boost: wanted == Mode::Boost as u8 });
    }
    API.get()?.as_ref().ok().map(Backend::Nvapi)
}

/// The frame the present being made carries (0: none), for its constants
/// (`crate::dlssfg`, with Streamline).
static PRESENTING: AtomicU64 = AtomicU64::new(0);

pub(crate) fn presenting_frame() -> u64 {
    PRESENTING.load(Relaxed)
}

/// Gives the mode asked for to the driver: one thread at a time.
#[cold]
fn give(wanted: u8) {
    static GIVING: Mutex<()> = Mutex::new(());
    let _one = GIVING.lock().unwrap_or_else(PoisonError::into_inner);
    if GIVEN.load(Relaxed) == wanted {
        return;
    }
    let on = wanted != Mode::Off as u8;
    if crate::streamline::active() {
        // Through Streamline, whose markers DLSS-G needs whatever the mode:
        // they are given with the mode off too.
        let given = crate::streamline::reflex_mode(u32::from(wanted));
        if given {
            tracing::info!(
                mode = ?[Mode::Off, Mode::On, Mode::Boost][usize::from(wanted.min(2))],
                "Reflex: through Streamline; the update thread sleeps before each game tick as it says"
            );
        } else {
            tracing::warn!("Reflex: Streamline refused the mode; no sleep and no markers");
        }
        ACTIVE.store(given, Relaxed);
        SOFTWARE.store(false, Relaxed);
        GIVEN.store(wanted, Relaxed);
        return;
    }
    // Off with NVAPI never loaded: nothing to tell the driver.
    let api = if on { Some(API.get_or_init(load)) } else { API.get() };
    let hw_active = match api {
        None => false,
        Some(Err(why)) => {
            if on {
                tracing::info!("Reflex: not available: {why}");
            }
            false
        }
        Some(Ok(api)) => {
            let boost = wanted == Mode::Boost as u8;
            let mut mode = SleepMode {
                version: version::<SleepMode>(),
                low_latency: u8::from(on),
                boost: u8::from(boost),
                minimum_interval_us: 0,
                use_markers: 1,
                use_min_queue_time: 0,
                reserved: [0; 30],
            };
            // SAFETY: the host device and a structure of the version it
            // names. The mode is the device's: a swap chain made later
            // takes it.
            let status = unsafe { (api.set_sleep_mode)(api.device as *mut c_void, &mut mode) };
            if status != 0 {
                tracing::warn!(status, "Reflex: NvAPI_D3D_SetSleepMode refused the low latency mode (status -3: the driver has none)");
                false
            } else if on {
                tracing::info!(
                    boost,
                    "Reflex: low latency mode on; the update thread sleeps before each game tick for as long as the driver says"
                );
                true
            } else {
                tracing::info!("Reflex: low latency mode off");
                false
            }
        }
    };
    let sw_active = on && !hw_active && software_allowed();
    if sw_active {
        tracing::info!(
            boost = wanted == Mode::Boost as u8,
            "Reflex: software low-latency pacing active (just-in-time simulation start)"
        );
    } else if !on && SOFTWARE.load(Relaxed) {
        tracing::info!("Reflex: software low-latency pacing off");
    }
    SOFTWARE.store(sw_active, Relaxed);
    ACTIVE.store(hw_active || sw_active, Relaxed);
    GIVEN.store(wanted, Relaxed);
}

/// NVAPI's one export, which takes a function's number and returns the
/// function or null.
pub(crate) type Query = unsafe extern "C" fn(u32) -> *mut c_void;

/// NVAPI (`nvapi64.dll`), loaded and initialised: its export, for this
/// module's calls and the driver profile's (`crate::nvprofile`). `Err`
/// where the library or its driver is not there.
pub(crate) fn interface() -> Result<Query, String> {
    static QUERY: OnceLock<Result<Query, String>> = OnceLock::new();
    QUERY
        .get_or_init(|| {
            use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
            let name: Vec<u16> = "nvapi64.dll\0".encode_utf16().collect();
            // SAFETY: a terminated name.
            let module = unsafe { LoadLibraryW(name.as_ptr()) };
            if module.is_null() {
                return Err("no nvapi64.dll: the card's driver is not NVIDIA's".into());
            }
            // SAFETY: a loaded module and a terminated name.
            let query = unsafe { GetProcAddress(module, c"nvapi_QueryInterface".as_ptr().cast()) }
                .ok_or("nvapi64.dll has no nvapi_QueryInterface")?;
            // SAFETY: the export is of that signature.
            let query: Query = unsafe { std::mem::transmute(query) };
            // SAFETY: as above.
            let initialize = unsafe { query(INITIALIZE) };
            if initialize.is_null() {
                return Err("NVAPI has no NvAPI_Initialize".into());
            }
            // SAFETY: NVAPI's initialisation, which takes nothing.
            let status = unsafe { std::mem::transmute::<*mut c_void, unsafe extern "C" fn() -> i32>(initialize)() };
            if status != 0 {
                return Err(format!("NvAPI_Initialize: status {status}"));
            }
            Ok(query)
        })
        .clone()
}

fn load() -> Result<Api, String> {
    let host = crate::host::host().ok_or("no host device")?;
    let query = interface()?;
    let find = |id: u32, name: &str| {
        // SAFETY: NVAPI's export ([`Query`]).
        let f = unsafe { query(id) };
        if f.is_null() { Err(format!("NVAPI has no {name}")) } else { Ok(f) }
    };
    // SAFETY: each is NVAPI's function of that number, with its signature
    // from NVAPI's header.
    let (set_sleep_mode, sleep, marker) = unsafe {
        (
            std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void, *mut SleepMode) -> i32>(find(
                SET_SLEEP_MODE,
                "NvAPI_D3D_SetSleepMode",
            )?),
            std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void) -> i32>(find(SLEEP, "NvAPI_D3D_Sleep")?),
            std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void, *mut Marker) -> i32>(find(
                SET_LATENCY_MARKER,
                "NvAPI_D3D_SetLatencyMarker",
            )?),
        )
    };
    Ok(Api { device: host.device.as_raw() as usize, set_sleep_mode, sleep, marker })
}

/// The counter the frames' numbers come from (the first is 1).
static LAST: AtomicU64 = AtomicU64::new(0);

fn number() -> u64 {
    LAST.fetch_add(1, Relaxed) + 1
}

/// The frame of the tick being run (only the update thread ticks), and the
/// last one whose heaps flipped.
static TICK: AtomicU64 = AtomicU64::new(0);
static FLIPPED: AtomicU64 = AtomicU64::new(0);

/// The frame the update thread has built and the render thread has not
/// begun, 0 for none.
static BUILT: AtomicU64 = AtomicU64::new(0);

/// A frame's number, and whether a tick gave it.
type Frame = (u64, bool);

/// Frames whose token item the render thread has posted and the submit
/// thread has not run, oldest first, and the frame the submit thread is in.
#[derive(Default)]
struct Submitting {
    posted: VecDeque<Frame>,
    current: Option<Frame>,
}

/// The render thread ends a frame only when the submit thread has made the
/// present before last (one present is in flight), so more posted frames
/// than this are of items that did not come to the origin event.
const POSTED: usize = 4;

fn submitting() -> std::sync::MutexGuard<'static, Submitting> {
    static SUBMITTING: OnceLock<Mutex<Submitting>> = OnceLock::new();
    SUBMITTING.get_or_init(Mutex::default).lock().unwrap_or_else(PoisonError::into_inner)
}

/// Since the last line: sleeps, their microseconds and the longest; presents
/// that carried a tick's number and those that carried their own; built
/// frames the render thread did not begin and posted ones the submit thread
/// did not; calls NVAPI refused.
static SLEEPS: AtomicU64 = AtomicU64::new(0);
static SLEPT_US: AtomicU64 = AtomicU64::new(0);
static LONGEST_US: AtomicU64 = AtomicU64::new(0);
static OF_A_TICK: AtomicU64 = AtomicU64::new(0);
static OF_THEIR_OWN: AtomicU64 = AtomicU64::new(0);
static NOT_BEGUN: AtomicU64 = AtomicU64::new(0);
static NOT_RUN: AtomicU64 = AtomicU64::new(0);
static REFUSED: AtomicU64 = AtomicU64::new(0);

/// CPU-side just-in-time frame pacer and input-to-GPU latency estimator.
/// Used for sleep pacing when `Backend::Software` is active (e.g. AMD RADV
/// where NVAPI Reflex is unavailable), and passively for live latency readout
/// in all modes.
struct SoftwarePacer {
    /// Recent `(frame, post_sleep_tick_at)` timestamps.
    ticks: VecDeque<(u64, Instant)>,
    /// Submitted presents not yet landed on the GPU: `(submit_at, Option<tick_at>)`.
    in_flight: VecDeque<(Instant, Option<Instant>)>,
    /// Timestamp of the last GPU present completion.
    last_gpu_done: Option<Instant>,
    /// Smoothed GPU frame interval in microseconds.
    gpu_interval_us: f64,
    /// Smoothed CPU tick-to-submit lead time in microseconds.
    cpu_lead_us: f64,
    /// Adaptive safety margin before estimated GPU completion (microseconds).
    margin_us: f64,
    /// Smoothed end-to-end input-to-GPU-finish latency (milliseconds).
    latency_ms: f64,
    /// Consecutive hardware Anti-Lag 2 sleep calls that returned immediately
    /// (<200 us) while GPU work was in flight (detects no-op Wine/RADV shims).
    al2_noop_streak: u32,
    /// True once hardware Anti-Lag 2 has performed a real sleep (>=200 us),
    /// preventing software double-sleeping when Anti-Lag 2 legitimately skips
    /// sleeping on 99%-GPU-bound frames.
    al2_ever_slept: bool,
    /// Count of GPU completions observed, so initial warm-up accepts raw `dt`
    /// while steady-state rejects single-frame hitch outliers.
    gpu_samples: u32,
}

impl Default for SoftwarePacer {
    fn default() -> Self {
        Self {
            ticks: VecDeque::with_capacity(8),
            in_flight: VecDeque::with_capacity(6),
            last_gpu_done: None,
            gpu_interval_us: 16_667.0,
            cpu_lead_us: 4_000.0,
            margin_us: 2_000.0,
            latency_ms: 0.0,
            al2_noop_streak: 0,
            al2_ever_slept: false,
            gpu_samples: 0,
        }
    }
}

impl SoftwarePacer {
    const STALE: Duration = Duration::from_millis(250);
    const MAX_SLEEP_US: u64 = 25_000;

    fn note_tick(&mut self, frame: u64, at: Instant) {
        if self.ticks.len() >= 8 {
            self.ticks.pop_front();
        }
        self.ticks.push_back((frame, at));
    }

    fn take_tick(&mut self, frame: u64) -> Option<Instant> {
        let pos = self.ticks.iter().position(|&(f, _)| f == frame)?;
        let (_, at) = self.ticks.remove(pos)?;
        // Drop older unconsumed ticks so stale entries never linger.
        while self.ticks.front().is_some_and(|&(f, _)| f < frame) {
            self.ticks.pop_front();
        }
        Some(at)
    }

    /// Computes how long (in microseconds) the update thread should sleep
    /// before starting the next game tick so its submission lands just before
    /// the GPU finishes the currently in-flight frame.
    fn sleep_us(&mut self, now: Instant, boost: bool) -> u64 {
        let Some(last_done) = self.last_gpu_done else {
            return 0;
        };
        if now.saturating_duration_since(last_done) > Self::STALE {
            self.in_flight.clear();
            return 0;
        }
        let queued = self.in_flight.len();
        if queued == 0 {
            return 0;
        }
        let floor = if boost { 900.0 } else { 1_300.0 };
        let margin = self.margin_us.max(floor);
        // Keep GPU queue depth tight at ~1 frame ahead so input is polled just
        // in time for the next GPU slot without starving a 99%-busy GPU into
        // sawtooth 1% low drops.
        let frames_ahead = if queued >= 2 { 1.15 } else { 1.0 };
        let target_offset_us = (self.gpu_interval_us * frames_ahead) - (self.cpu_lead_us + margin);
        if target_offset_us <= 0.0 {
            return 0;
        }
        let elapsed_since_done_us = now.saturating_duration_since(last_done).as_micros() as f64;
        let wait_us = target_offset_us - elapsed_since_done_us;
        if wait_us <= 200.0 {
            return 0;
        }
        let cap = (self.gpu_interval_us.min(20_000.0) as u64).min(Self::MAX_SLEEP_US);
        (wait_us as u64).min(cap)
    }

    /// Safety-net sleep when hardware Anti-Lag 2 returned `al2_slept_us`.
    /// Real hardware sleeps disable software fallback permanently for the run
    /// so we never double-sleep when Anti-Lag 2 legitimately chooses 0 sleep
    /// on GPU-bound frames; only a true no-op shim triggers JIT fallback.
    fn al2_fallback_sleep_us(&mut self, now: Instant, al2_slept_us: u64) -> u64 {
        if al2_slept_us >= 200 {
            self.al2_noop_streak = 0;
            self.al2_ever_slept = true;
            return 0;
        }
        if self.al2_ever_slept || self.in_flight.is_empty() {
            return 0;
        }
        self.al2_noop_streak = self.al2_noop_streak.saturating_add(1);
        if self.al2_noop_streak >= 12 {
            self.sleep_us(now, true)
        } else {
            0
        }
    }

    fn on_submit(&mut self, frame: u64, now: Instant, boost: bool) {
        let tick_at = self.take_tick(frame);
        if let Some(tick) = tick_at {
            let lead = now.saturating_duration_since(tick).as_micros() as f64;
            if (200.0..=150_000.0).contains(&lead) {
                // Fast attack so CPU spikes never starve the GPU; gentle decay.
                let alpha = if lead > self.cpu_lead_us { 0.35 } else { 0.08 };
                self.cpu_lead_us += (lead - self.cpu_lead_us) * alpha;
            }
        }
        let floor = if boost { 900.0 } else { 1_300.0 };
        if self.in_flight.is_empty() {
            // Previous frame had already finished on the GPU: nudge margin up
            // so we never starve the GPU into a frame-time spike.
            self.margin_us = (self.margin_us + 350.0).min(4_500.0);
        } else {
            // Arrived while GPU was still busy: gently tighten margin toward floor.
            self.margin_us = (self.margin_us - 50.0).max(floor);
        }
        while self.in_flight.len() >= 4 {
            self.in_flight.pop_front();
        }
        self.in_flight.push_back((now, tick_at));
    }

    fn on_gpu_landed(&mut self, at: Instant) -> Option<f32> {
        if let Some(prev) = self.last_gpu_done {
            let dt = at.saturating_duration_since(prev).as_micros() as f64;
            if (2_000.0..=100_000.0).contains(&dt) {
                // Clamp single-frame streaming hitches once warm so one slow
                // frame never inflates `gpu_interval_us` and cascades into
                // over-sleeping on the following frame.
                let sample = if self.gpu_samples >= 8 {
                    dt.clamp(self.gpu_interval_us * 0.65, self.gpu_interval_us * 1.40)
                } else {
                    dt
                };
                self.gpu_interval_us += (sample - self.gpu_interval_us) * 0.15;
                self.gpu_samples = self.gpu_samples.saturating_add(1);
            }
        }
        self.last_gpu_done = Some(at);
        let (_, tick_at) = self.in_flight.pop_front()?;
        let tick = tick_at?;
        let ms = at.saturating_duration_since(tick).as_secs_f64() * 1e3;
        if (1.0..=250.0).contains(&ms) {
            self.latency_ms = if self.latency_ms == 0.0 {
                ms
            } else {
                self.latency_ms + (ms - self.latency_ms) * 0.15
            };
            return Some(self.latency_ms as f32);
        }
        None
    }
}

fn pacer() -> std::sync::MutexGuard<'static, SoftwarePacer> {
    static PACER: OnceLock<Mutex<SoftwarePacer>> = OnceLock::new();
    PACER.get_or_init(Mutex::default).lock().unwrap_or_else(PoisonError::into_inner)
}

/// Records that a presented frame's GPU work completed at `at`, updating
/// software low-latency pacing and measured input-to-GPU latency.
pub(crate) fn gpu_landed(at: Instant) {
    if let Some(ms) = pacer().on_gpu_landed(at) {
        LATENCY_MS_X10.store((ms * 10.0).round().clamp(1.0, 9999.0) as u32, Relaxed);
    }
}

fn mark(api: Backend, frame: u64, kind: Kind) {
    let given = match api {
        Backend::Streamline => crate::streamline::marker(kind as u32, frame),
        Backend::Nvapi(api) => {
            let mut marker = Marker { version: version::<Marker>(), frame, kind: kind as u32, reserved0: 0, reserved: [0; 56] };
            // SAFETY: the host device and a structure of the version it names.
            unsafe { (api.marker)(api.device as *mut c_void, &mut marker) == 0 }
        }
        Backend::Software { .. } => true,
    };
    if !given {
        REFUSED.fetch_add(1, Relaxed);
    }
}

/// The title's update thread is about to run a game tick: the driver's
/// sleep, then the simulation of a new frame begins.
pub fn tick_begin() {
    let api = api();
    // Numbered first: Streamline's sleep is for the frame about to begin.
    let frame = number();
    let before = Instant::now();
    // Hardware AMD Anti-Lag 2 takes precedence over software JIT sleep so the
    // two never double-sleep on AMD GPUs.
    let al2_slept = !matches!(api, Some(Backend::Streamline | Backend::Nvapi(_)))
        && crate::antilag2::sleep();
    if al2_slept {
        let mut slept = before.elapsed().as_micros() as u64;
        if software_allowed() {
            let wait_us = pacer().al2_fallback_sleep_us(Instant::now(), slept);
            if wait_us > 0 {
                crate::frame::sleep_then_spin(Duration::from_micros(wait_us));
                slept = before.elapsed().as_micros() as u64;
            }
        }
        crate::host::note_hitch_us(crate::host::HITCH_REFLEX, slept);
        SLEEPS.fetch_add(1, Relaxed);
        SLEPT_US.fetch_add(slept, Relaxed);
        LONGEST_US.fetch_max(slept, Relaxed);
    } else if let Some(api) = api {
        let _zone = larp_tracy::zone!("Reflex: the driver's sleep before the game tick");
        let slept_ok = match api {
            Backend::Streamline => crate::streamline::reflex_sleep(frame),
            // SAFETY: the host device.
            Backend::Nvapi(api) => unsafe { (api.sleep)(api.device as *mut c_void) == 0 },
            Backend::Software { boost } => {
                let wait_us = pacer().sleep_us(before, boost);
                if wait_us > 0 {
                    crate::frame::sleep_then_spin(Duration::from_micros(wait_us));
                }
                true
            }
        };
        if !slept_ok {
            REFUSED.fetch_add(1, Relaxed);
        }
        let slept = before.elapsed().as_micros() as u64;
        crate::host::note_hitch_us(crate::host::HITCH_REFLEX, slept);
        SLEEPS.fetch_add(1, Relaxed);
        SLEPT_US.fetch_add(slept, Relaxed);
        LONGEST_US.fetch_max(slept, Relaxed);
        mark(api, frame, Kind::SimulationStart);
    }
    // Stamp AFTER sleeping: the game polls mouse/pad input right after this returns.
    pacer().note_tick(frame, Instant::now());
    TICK.store(frame, Relaxed);
}

/// The game tick [`tick_begin`] opened has returned.
pub fn tick_end() {
    let frame = TICK.swap(0, Relaxed);
    if frame != 0
        && let Some(api) = api()
    {
        mark(api, frame, Kind::SimulationEnd);
    }
}

/// The update thread flips the frame heaps: the tick it is in has a frame
/// for the render thread. Outside a tick (the title's start and end) and at
/// a tick's second flip, nothing.
pub fn frame_built() {
    let frame = TICK.load(Relaxed);
    if frame != 0 {
        if FLIPPED.swap(frame, Relaxed) != frame && BUILT.swap(frame, Relaxed) != 0 {
            NOT_BEGUN.fetch_add(1, Relaxed);
        }
    }
}

/// The render thread posts a frame's token item, with the token the frame's
/// record has: 0 for a new frame, whose item the submit thread runs as the
/// origin event. A record that has its token is shown again with no origin
/// event; its present takes a number of its own.
pub fn frame_posted(token: u64) {
    let built = BUILT.swap(0, Relaxed);
    if token != 0 {
        NOT_BEGUN.fetch_add(u64::from(built != 0), Relaxed);
        return;
    }
    let frame = if built != 0 { (built, true) } else { (number(), false) };
    let mut submitting = submitting();
    submitting.posted.push_back(frame);
    while submitting.posted.len() > POSTED {
        submitting.posted.pop_front();
        NOT_RUN.fetch_add(1, Relaxed);
    }
}

/// The title's submit thread begins a frame at the origin event: the oldest
/// posted one, or with none posted one of its own.
pub(crate) fn submit_begin() {
    let frame = {
        let mut submitting = submitting();
        let frame = submitting.posted.pop_front().unwrap_or_else(|| (number(), false));
        submitting.current = Some(frame);
        frame.0
    };
    if let Some(api) = api() {
        mark(api, frame, Kind::SubmitStart);
    }
}

/// The title presents: the frame its submission ends and its present
/// begins with, for [`present_end`]; 0 without the mode.
pub(crate) fn present_begin() -> u64 {
    let api = api();
    let (frame, ticked) = submitting().current.take().unwrap_or_else(|| (number(), false));
    let boost = matches!(api, Some(Backend::Software { boost: true }));
    pacer().on_submit(frame, Instant::now(), boost);
    crate::antilag2::mark_end_of_frame_rendering();
    let Some(api) = api else { return 0 };
    if ticked { &OF_A_TICK } else { &OF_THEIR_OWN }.fetch_add(1, Relaxed);
    mark(api, frame, Kind::SubmitEnd);
    mark(api, frame, Kind::PresentStart);
    PRESENTING.store(frame, Relaxed);
    frame
}

/// The present [`present_begin`] opened has been made.
pub(crate) fn present_end(frame: u64) {
    PRESENTING.store(0, Relaxed);
    if frame != 0
        && let Some(api) = api()
    {
        mark(api, frame, Kind::PresentEnd);
    }
}

/// The log's line of what was counted since the last, while the mode is on.
pub(crate) fn line() {
    if !ACTIVE.load(Relaxed) {
        return;
    }
    let sleeps = SLEEPS.swap(0, Relaxed);
    let slept = SLEPT_US.swap(0, Relaxed);
    tracing::debug!(
        "Reflex{} since the last line: {} sleeps before a game tick, {:.1} ms on average, the longest {:.1} ms; latency {:.1} ms; presents with a tick's frame number {} and with one of their own {}; built frames the render thread did not begin {} and posted ones the submit thread did not {}; calls refused {}",
        if SOFTWARE.load(Relaxed) { " (software)" } else { "" },
        sleeps,
        slept as f64 / 1e3 / sleeps.max(1) as f64,
        LONGEST_US.swap(0, Relaxed) as f64 / 1e3,
        latency_ms().unwrap_or(0.0),
        OF_A_TICK.swap(0, Relaxed),
        OF_THEIR_OWN.swap(0, Relaxed),
        NOT_BEGUN.swap(0, Relaxed),
        NOT_RUN.swap(0, Relaxed),
        REFUSED.swap(0, Relaxed),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn software_pacer_sleeps_when_gpu_bound_and_preserves_margin() {
        let mut p = SoftwarePacer::default();
        let t0 = Instant::now();
        // Establish 20 ms GPU frame interval and 6 ms CPU lead.
        p.gpu_interval_us = 20_000.0;
        p.cpu_lead_us = 6_000.0;
        p.margin_us = 2_000.0;
        p.last_gpu_done = Some(t0);
        // Frame 1 is in flight on the GPU.
        p.note_tick(1, t0);
        p.on_submit(1, t0 + Duration::from_millis(6), false);
        // Tick 2 starts at t0 + 6 ms: target start is 20 - (6 + margin) ~ 12 ms -> ~5-6 ms sleep.
        let wait = p.sleep_us(t0 + Duration::from_millis(6), false);
        assert!((3_000..=7_000).contains(&wait), "expected ~5-6 ms JIT sleep, got {wait} us");
        // Boost uses tighter margin floor -> sleeps at least as much or more once margin settles.
        p.margin_us = 800.0;
        let wait_on = p.sleep_us(t0 + Duration::from_millis(6), false);
        let wait_boost = p.sleep_us(t0 + Duration::from_millis(6), true);
        assert!(wait_boost > wait_on, "boost ({wait_boost}) should sleep slightly longer than on ({wait_on})");
    }

    #[test]
    fn software_pacer_never_sleeps_when_idle_or_stale() {
        let mut p = SoftwarePacer::default();
        let t0 = Instant::now();
        assert_eq!(p.sleep_us(t0, false), 0);
        p.last_gpu_done = Some(t0);
        // No frame in flight on the GPU: never starve the GPU.
        assert_eq!(p.sleep_us(t0 + Duration::from_millis(2), false), 0);
        // Stale GPU timestamp (>250 ms): reset and never stall.
        p.in_flight.push_back((t0 + Duration::from_millis(5), Some(t0)));
        assert_eq!(p.sleep_us(t0 + Duration::from_millis(300), false), 0);
        assert!(p.in_flight.is_empty());
    }

    #[test]
    fn software_pacer_measures_end_to_end_latency() {
        let mut p = SoftwarePacer::default();
        let t0 = Instant::now();
        p.note_tick(1, t0);
        p.on_submit(1, t0 + Duration::from_millis(6), false);
        let ms = p.on_gpu_landed(t0 + Duration::from_millis(26)).expect("latency sample");
        assert!((ms - 26.0).abs() < 0.2, "expected ~26.0 ms latency, got {ms}");
    }

    #[test]
    fn al2_noop_fallback_paces_after_stub_streak_and_disables_after_hw_sleep() {
        let mut p = SoftwarePacer::default();
        let t0 = Instant::now();
        p.gpu_interval_us = 20_000.0;
        p.cpu_lead_us = 6_000.0;
        p.margin_us = 1_000.0;
        p.last_gpu_done = Some(t0);
        p.note_tick(1, t0);
        p.on_submit(1, t0 + Duration::from_millis(6), true);
        let now = t0 + Duration::from_millis(6);
        // First 11 zero-sleep AL2 calls wait to confirm a true no-op shim.
        for _ in 0..11 {
            assert_eq!(p.al2_fallback_sleep_us(now, 15), 0);
        }
        // 12th consecutive no-op engages JIT sleep to keep queue depth tight.
        let wait = p.al2_fallback_sleep_us(now, 15);
        assert!(wait >= 4_000, "expected JIT fallback sleep after stub streak, got {wait} us");
        // Once real hardware Anti-Lag 2 sleeps, software fallback never double-sleeps.
        assert_eq!(p.al2_fallback_sleep_us(now, 3_000), 0);
        assert_eq!(p.al2_noop_streak, 0);
        for _ in 0..20 {
            assert_eq!(p.al2_fallback_sleep_us(now, 10), 0);
        }
    }

    #[test]
    fn software_pacer_clamps_single_frame_hitch_outliers() {
        let mut p = SoftwarePacer::default();
        let mut t = Instant::now();
        // Warm up with 10 steady 16.7 ms frames.
        for _ in 0..10 {
            p.on_gpu_landed(t);
            t += Duration::from_micros(16_667);
        }
        let before = p.gpu_interval_us;
        // Inject a 78 ms streaming hitch.
        p.on_gpu_landed(t + Duration::from_millis(78));
        // Clamped to 1.4x (<= ~23.3 ms), so EMA shifts by < 1.2 ms instead of +9 ms.
        assert!(
            p.gpu_interval_us - before < 1_500.0,
            "hitch inflated gpu_interval_us from {before:.0} to {:.0}",
            p.gpu_interval_us
        );
    }
}
