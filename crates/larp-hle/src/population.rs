//! Live crowd/traffic population scaling (`larp_game::hooks::Population`) for
//! reducing dense-scene CPU and draw overhead.
//!
//! Population density getters in the title return a `f32` multiplier in `xmm0`.
//! Multiplying those return values live scales ambient pedestrian counts,
//! scenario peds, active traffic vehicles, and parked vehicles without waiting
//! for a restart or modifying assets.

use std::sync::{Mutex, OnceLock};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Instant;

const MAX_DENSITY_SCALE: f32 = 1.5;
const MIN_DYNAMIC_SCALE: f32 = 0.40;
const WINDOW_MS: f32 = 2000.0;

struct AdaptiveScaler {
    ema_ms: f32,
    window_ms: f32,
    recover_streak: u8,
    scale: f32,
    last_tick: Option<Instant>,
}

impl AdaptiveScaler {
    const fn new() -> Self {
        Self {
            ema_ms: 0.0,
            window_ms: 0.0,
            recover_streak: 0,
            scale: 1.0,
            last_tick: None,
        }
    }

    fn reset(&mut self) -> bool {
        let changed = (self.scale - 1.0).abs() > 1e-4;
        self.ema_ms = 0.0;
        self.window_ms = 0.0;
        self.recover_streak = 0;
        self.scale = 1.0;
        self.last_tick = None;
        changed
    }

    /// Advances the adaptive city smoothness scaler by one frame (`dt_ms`).
    /// Returns `Some(new_scale)` only when the dynamic multiplier changed.
    fn step(&mut self, dt_ms: f32, target_fps: u32) -> Option<f32> {
        if target_fps == 0 {
            return self.reset().then_some(1.0);
        }
        // Ignore pauses, loading stalls, and sub-millisecond noise.
        if !(2.0..=250.0).contains(&dt_ms) || !dt_ms.is_finite() {
            return None;
        }
        self.ema_ms = if self.ema_ms == 0.0 {
            dt_ms
        } else {
            self.ema_ms * 0.85 + dt_ms * 0.15
        };
        self.window_ms += dt_ms;
        if self.window_ms < WINDOW_MS {
            return None;
        }
        self.window_ms = 0.0;
        let target_ms = 1000.0 / target_fps as f32;
        let prev = self.scale;
        if self.ema_ms > target_ms * 1.12 {
            self.recover_streak = 0;
            self.scale = (self.scale - 0.10).max(MIN_DYNAMIC_SCALE);
        } else if self.ema_ms < target_ms * 0.92 {
            self.recover_streak = self.recover_streak.saturating_add(1);
            if self.recover_streak >= 2 {
                self.scale = (self.scale + 0.05).min(1.0);
            }
        } else {
            self.recover_streak = 0;
        }
        ((self.scale - prev).abs() > 1e-4).then_some(self.scale)
    }
}

struct HookTargets {
    crowd_cap: &'static AtomicU32,
    crowd: &'static AtomicU32,
    traffic: &'static AtomicU32,
}

struct PopulationState {
    crowd_scale_bits: AtomicU32,
    crowd_cap_scale_bits: AtomicU32,
    traffic_scale_bits: AtomicU32,
    dynamic_scale_bits: AtomicU32,
    target_fps: AtomicU32,
    crowd_hooked: AtomicBool,
    traffic_hooked: AtomicBool,
    targets: OnceLock<HookTargets>,
    scaler: Mutex<AdaptiveScaler>,
}

static STATE: PopulationState = PopulationState::new();

fn clamp_scale(scale: Option<f32>) -> f32 {
    match scale {
        Some(v) if v.is_finite() => v.clamp(0.0, MAX_DENSITY_SCALE),
        _ => 1.0,
    }
}

impl PopulationState {
    const fn new() -> Self {
        Self {
            crowd_scale_bits: AtomicU32::new(1.0_f32.to_bits()),
            crowd_cap_scale_bits: AtomicU32::new(1.0_f32.to_bits()),
            traffic_scale_bits: AtomicU32::new(1.0_f32.to_bits()),
            dynamic_scale_bits: AtomicU32::new(1.0_f32.to_bits()),
            target_fps: AtomicU32::new(0),
            crowd_hooked: AtomicBool::new(false),
            traffic_hooked: AtomicBool::new(false),
            targets: OnceLock::new(),
            scaler: Mutex::new(AdaptiveScaler::new()),
        }
    }

    fn set_hook_targets(
        &self,
        crowd_cap: &'static AtomicU32,
        crowd: &'static AtomicU32,
        traffic: &'static AtomicU32,
    ) {
        let _ = self.targets.set(HookTargets {
            crowd_cap,
            crowd,
            traffic,
        });
        self.sync_targets();
    }

    fn mark_hooked(&self, crowd: bool, traffic: bool) {
        self.crowd_hooked.store(crowd, Ordering::Release);
        self.traffic_hooked.store(traffic, Ordering::Release);
        self.sync_targets();
    }

    fn sync_targets(&self) {
        if let Some(t) = self.targets.get() {
            t.crowd_cap.store(self.effective_crowd_cap().to_bits(), Ordering::Release);
            t.crowd.store(self.effective_crowd().to_bits(), Ordering::Release);
            t.traffic.store(self.effective_traffic().to_bits(), Ordering::Release);
        }
    }

    fn set_crowd(&self, scale: Option<f32>) {
        let s = clamp_scale(scale);
        let cap = s.min(1.0).to_bits();
        let dens = s.to_bits();
        self.crowd_cap_scale_bits.store(cap, Ordering::Release);
        self.crowd_scale_bits.store(dens, Ordering::Release);
        self.sync_targets();
    }

    fn crowd(&self) -> f32 {
        f32::from_bits(self.crowd_scale_bits.load(Ordering::Acquire))
    }

    fn crowd_cap(&self) -> f32 {
        f32::from_bits(self.crowd_cap_scale_bits.load(Ordering::Acquire))
    }

    fn is_crowd_hooked(&self) -> bool {
        self.crowd_hooked.load(Ordering::Acquire)
    }

    fn dynamic_scale(&self) -> f32 {
        f32::from_bits(self.dynamic_scale_bits.load(Ordering::Acquire))
    }

    fn effective_crowd(&self) -> f32 {
        if self.is_crowd_hooked() {
            (self.crowd() * self.dynamic_scale()).clamp(0.0, MAX_DENSITY_SCALE)
        } else {
            1.0
        }
    }

    fn effective_crowd_cap(&self) -> f32 {
        if self.is_crowd_hooked() {
            (self.crowd_cap() * self.dynamic_scale()).clamp(0.0, 1.0)
        } else {
            1.0
        }
    }

    fn set_traffic(&self, scale: Option<f32>) {
        let dens = clamp_scale(scale).to_bits();
        self.traffic_scale_bits.store(dens, Ordering::Release);
        self.sync_targets();
    }

    fn traffic(&self) -> f32 {
        f32::from_bits(self.traffic_scale_bits.load(Ordering::Acquire))
    }

    fn is_traffic_hooked(&self) -> bool {
        self.traffic_hooked.load(Ordering::Acquire)
    }

    fn effective_traffic(&self) -> f32 {
        if self.is_traffic_hooked() {
            (self.traffic() * self.dynamic_scale()).clamp(0.0, MAX_DENSITY_SCALE)
        } else {
            1.0
        }
    }

    fn set_target_fps(&self, fps: Option<u32>) {
        let clamped = fps.unwrap_or(0).min(120);
        self.target_fps.store(clamped, Ordering::Release);
        if clamped == 0 {
            let mut s = self.scaler.lock().unwrap_or_else(|e| e.into_inner());
            s.reset();
            self.dynamic_scale_bits.store(1.0_f32.to_bits(), Ordering::Release);
            self.sync_targets();
        }
    }

    fn tick_frame(&self) {
        let target = self.target_fps.load(Ordering::Acquire);
        if target == 0 || (!self.is_crowd_hooked() && !self.is_traffic_hooked()) {
            return;
        }
        let now = Instant::now();
        let mut s = self.scaler.lock().unwrap_or_else(|e| e.into_inner());
        let dt_ms = s.last_tick.replace(now).map(|t| now.duration_since(t).as_secs_f32() * 1000.0);
        if let Some(dt) = dt_ms
            && let Some(new_scale) = s.step(dt, target)
        {
            self.dynamic_scale_bits.store(new_scale.to_bits(), Ordering::Release);
            drop(s);
            self.sync_targets();
        }
    }

    fn smoothness_status(&self) -> String {
        let target = self.target_fps.load(Ordering::Acquire);
        if target == 0 {
            return String::new();
        }
        if !self.is_crowd_hooked() && !self.is_traffic_hooked() {
            return "Population hooks are unavailable for this build.".to_owned();
        }
        let pct = (self.dynamic_scale() * 100.0).round() as u32;
        format!("Holding {target} fps target (live city density multiplier: {pct}%).")
    }

    fn crowd_status(&self) -> String {
        if self.is_crowd_hooked() {
            String::new()
        } else {
            "Crowd density hooks are unavailable for this build.".to_owned()
        }
    }

    fn traffic_status(&self) -> String {
        if self.is_traffic_hooked() {
            String::new()
        } else {
            "Traffic density hooks are unavailable for this build.".to_owned()
        }
    }
}

/// Registers local hook atomics in the binary crate so naked detours can
/// load scale factors with a single local RIP-relative `vmulss`.
pub fn set_hook_targets(
    crowd_cap: &'static AtomicU32,
    crowd: &'static AtomicU32,
    traffic: &'static AtomicU32,
) {
    STATE.set_hook_targets(crowd_cap, crowd, traffic);
}

/// Marks whether crowd (`ped_desired_scale`, `ped_density`, `ped_scenario_density`)
/// and traffic (`vehicle_density`, `vehicle_parked_density`) hook groups were all
/// placed cleanly for this executable build. Incomplete groups stay locked at `1.0`.
pub fn mark_hooked(crowd: bool, traffic: bool) {
    STATE.mark_hooked(crowd, traffic);
}

/// Sets the live ambient pedestrian & scenario crowd density multiplier (`0.0..=1.5`, `None` -> `1.0`).
/// Desired active-pool cap scale is clamped to `<= 1.0` so pool capacity is never exceeded.
pub fn set_crowd(scale: Option<f32>) {
    STATE.set_crowd(scale);
}

/// Current requested pedestrian crowd density multiplier.
pub fn crowd() -> f32 {
    STATE.crowd()
}

/// Current requested pedestrian desired-cap multiplier (clamped to `<= 1.0`).
pub fn crowd_cap() -> f32 {
    STATE.crowd_cap()
}

/// Sets the live road & parked traffic density multiplier (`0.0..=1.5`, `None` -> `1.0`).
pub fn set_traffic(scale: Option<f32>) {
    STATE.set_traffic(scale);
}

/// Current requested vehicle traffic density multiplier.
pub fn traffic() -> f32 {
    STATE.traffic()
}

/// Status string for F10 `crowd_density` diagnostics when crowd hooks are unavailable.
pub fn crowd_status() -> String {
    STATE.crowd_status()
}

/// Status string for F10 `traffic_density` diagnostics when traffic hooks are unavailable.
pub fn traffic_status() -> String {
    STATE.traffic_status()
}

/// Sets the dynamic city smoothness target real FPS (`None` / `Some(0)` disables).
pub fn set_target_fps(fps: Option<u32>) {
    STATE.set_target_fps(fps);
}

/// Called once per rendered frame to adapt city density toward the target FPS.
pub fn tick_frame() {
    STATE.tick_frame();
}

/// Status string for F10 `city_smoothness`.
pub fn smoothness_status() -> String {
    STATE.smoothness_status()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crowd_and_traffic_scales_clamp_safely() {
        set_crowd(None);
        assert_eq!(crowd(), 1.0);
        assert_eq!(crowd_cap(), 1.0);
        set_crowd(Some(-0.5));
        assert_eq!(crowd(), 0.0);
        assert_eq!(crowd_cap(), 0.0);
        set_crowd(Some(2.5));
        assert_eq!(crowd(), 1.5);
        assert_eq!(crowd_cap(), 1.0);
        set_crowd(Some(f32::NAN));
        assert_eq!(crowd(), 1.0);

        set_traffic(None);
        assert_eq!(traffic(), 1.0);
        set_traffic(Some(-1.0));
        assert_eq!(traffic(), 0.0);
        set_traffic(Some(3.0));
        assert_eq!(traffic(), 1.5);
        set_traffic(Some(f32::INFINITY));
        assert_eq!(traffic(), 1.0);

        set_crowd(None);
        set_traffic(None);
    }

    #[test]
    fn partial_hook_readiness_locks_failed_group_scales() {
        static TEST_CROWD_CAP: AtomicU32 = AtomicU32::new(1.0_f32.to_bits());
        static TEST_CROWD: AtomicU32 = AtomicU32::new(1.0_f32.to_bits());
        static TEST_TRAFFIC: AtomicU32 = AtomicU32::new(1.0_f32.to_bits());

        let state = PopulationState::new();
        let bits = |a: &AtomicU32| f32::from_bits(a.load(Ordering::Acquire));

        state.set_crowd(Some(0.4));
        state.set_traffic(Some(0.6));
        state.set_hook_targets(&TEST_CROWD_CAP, &TEST_CROWD, &TEST_TRAFFIC);
        assert_eq!(bits(&TEST_CROWD_CAP), 1.0);
        assert_eq!(bits(&TEST_CROWD), 1.0);
        assert_eq!(bits(&TEST_TRAFFIC), 1.0);

        state.mark_hooked(false, true);
        assert_eq!(bits(&TEST_CROWD_CAP), 1.0);
        assert_eq!(bits(&TEST_CROWD), 1.0);
        assert!((bits(&TEST_TRAFFIC) - 0.6).abs() < 1e-6);

        state.mark_hooked(true, true);
        assert!((bits(&TEST_CROWD_CAP) - 0.4).abs() < 1e-6);
        assert!((bits(&TEST_CROWD) - 0.4).abs() < 1e-6);
        assert!((bits(&TEST_TRAFFIC) - 0.6).abs() < 1e-6);
    }

    #[test]
    fn adaptive_city_scaler_trims_under_load_and_recovers() {
        let mut s = AdaptiveScaler::new();
        // Target 45 fps (22.2 ms). Simulate sustained 32 ms (~31 fps) downtown frames.
        for _ in 0..80 {
            let _ = s.step(32.0, 45);
        }
        assert!(s.scale < 1.0 && s.scale >= MIN_DYNAMIC_SCALE, "expected trim, got {}", s.scale);
        // Sustained 15 ms (~66 fps) outside city recovers smoothly back toward 1.0.
        let trimmed = s.scale;
        for _ in 0..400 {
            let _ = s.step(15.0, 45);
        }
        assert!(s.scale > trimmed, "expected recovery from {trimmed}, got {}", s.scale);
        // Disabling resets immediately to 1.0.
        assert_eq!(s.step(16.0, 0), if (s.scale - 1.0).abs() > 1e-4 { Some(1.0) } else { None });
        assert_eq!(s.scale, 1.0);
    }
}
