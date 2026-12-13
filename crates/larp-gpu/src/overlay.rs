//! Panels of text the layer draws over the frame it presents: the settings
//! menu (`larp_hle::settings`) in the middle, the performance panel
//! ([`perf`]) in the top left corner, and the pipelines' progress
//! (`crate::pipeline`) in the middle of the top, each shown and hidden on
//! its own.
//! Drawn on the host side, at the output size, after the title's frame is
//! copied into the swap chain's buffer.
//!
//! A panel is opaque. It is drawn into pixels on the processor once per
//! change of its content, into an upload buffer of its own, and each
//! present while it shows copies that buffer into the back buffer
//! (`CopyTextureRegion`), on either path a picture reaches the swap chain
//! by (`Host::present`, and frame generation's own presents). With none
//! shown, the present reads one flag and nothing else is done; nothing runs
//! on the recording threads. The performance panel is rasterized and
//! uploaded by its own worker, so a present only records the copy.

mod font;
pub mod perf;

use std::sync::{Mutex, OnceLock};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

/// The colour of a span of text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Heading,
    Text,
    Dim,
    /// A value as it stands.
    Value,
    /// A value fixed elsewhere (by the environment).
    Fixed,
    /// "Takes effect at once".
    Now,
    /// "Takes effect at the next start".
    Later,
    /// A colour of its own (the performance panel's memory pools).
    Rgb([u8; 3]),
}

/// What a row is, which sets its height and its background.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Band {
    Plain,
    /// The panel's title row.
    Title,
    /// The row the cursor is on.
    Selected,
    /// A thin row with a line across.
    Rule,
    /// A bar graph across the row, oldest bar first, the newest against
    /// the right margin: each bar's height (255 the row's) and colour.
    /// Its spans are not drawn.
    Bars(Vec<(u8, Tone)>),
    /// A row of two lines' height whose first span is drawn at twice the
    /// size (each of its characters takes two columns); the other spans
    /// stand on its baseline.
    Head,
    /// A thin bar across the row, `thick` pixels high before scaling, a
    /// pixel below the row's top: a dim track, the parts laid on it from
    /// the left (each's length in 65,535ths of the track, and its colour),
    /// and a light mark across the row's height at `mark` (the same
    /// scale). The row is three pixels higher than the bar. Its spans are
    /// not drawn.
    Meter { parts: Vec<(u16, [u8; 3])>, mark: Option<u16>, thick: u8 },
    /// Geometric Palestinian keffiyeh diamond-lattice & Sumud chevron accent strip
    /// (Obsidian + Chalk weave, Crimson left chevron, Heritage Emerald hairline).
    Keffiyeh,
}

/// Text at a column of the panel's grid.
#[derive(Debug, Clone, PartialEq)]
pub struct Span {
    pub column: u16,
    pub text: String,
    pub tone: Tone,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub band: Band,
    pub spans: Vec<Span>,
}

/// A panel: rows of spans on a grid `columns` characters wide (what is
/// past the edge is cut).
#[derive(Debug, Clone, PartialEq)]
pub struct Panel {
    pub columns: u16,
    pub rows: Vec<Row>,
}

/// A place a panel is drawn at, each with a panel of its own: the middle
/// of the output (the menu's, [`show`]), its top left corner
/// ([`show_in_corner`]) and the middle of its top ([`show_at_top`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Place {
    Middle = 0,
    Corner = 1,
    Top = 2,
    Splash = 3,
}

const PLACES: [Place; 4] = [Place::Splash, Place::Middle, Place::Corner, Place::Top];

/// A place's panel: whether it shows, and the panel with its number (one
/// more at each show, over all places).
struct Slot {
    shown: AtomicBool,
    panel: Mutex<Option<(u64, Panel)>>,
}

static SLOTS: [Slot; 4] = [const { Slot { shown: AtomicBool::new(false), panel: Mutex::new(None) } }; 4];
/// Whether any panel shows: the one thing the present reads while none does.
static SHOWN: AtomicBool = AtomicBool::new(false);
/// Held while a place's flag and [`SHOWN`] change together, so that one
/// place hiding does not clear [`SHOWN`] while the other is being shown.
static CHANGING: Mutex<()> = Mutex::new(());
static NUMBER: AtomicU64 = AtomicU64::new(0);

fn put(place: Place, panel: Panel) {
    let slot = &SLOTS[place as usize];
    let number = NUMBER.fetch_add(1, Ordering::Relaxed) + 1;
    *slot.panel.lock().unwrap_or_else(|e| e.into_inner()) = Some((number, panel));
    mark_shown(place);
}

fn mark_shown(place: Place) {
    let slot = &SLOTS[place as usize];
    let _changing = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
    slot.shown.store(true, Ordering::Release);
    SHOWN.store(true, Ordering::Release);
}

fn take_away(place: Place) {
    let _changing = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
    SLOTS[place as usize].shown.store(false, Ordering::Release);
    SHOWN.store(SLOTS.iter().any(|s| s.shown.load(Ordering::Acquire)), Ordering::Release);
}

/// Shows `panel` in the middle from the next present on, in place of the
/// one shown there.
pub fn show(panel: Panel) {
    put(Place::Middle, panel);
}

/// Shows no panel in the middle from the next present on.
pub fn hide() {
    take_away(Place::Middle);
}

/// Shows `panel` in the top left corner from the next present on, in place
/// of the one shown there.
pub(crate) fn show_in_corner(panel: Panel) {
    put(Place::Corner, panel);
}

/// Shows no panel in the corner from the next present on.
pub(crate) fn hide_corner() {
    take_away(Place::Corner);
}

/// Shows `panel` in the middle of the top from the next present on, in
/// place of the one shown there.
pub(crate) fn show_at_top(panel: Panel) {
    put(Place::Top, panel);
}

/// Shows no panel at the top from the next present on.
pub(crate) fn hide_top() {
    take_away(Place::Top);
}

/// Shows `panel` as a centered startup landing splash (yields automatically while F10 is open).
pub(crate) fn show_splash(panel: Panel) {
    put(Place::Splash, panel);
}

/// Hides the startup landing splash.
pub(crate) fn hide_splash() {
    take_away(Place::Splash);
}

/// Which screen corner the F9 performance HUD docks to (`0` top-left,
/// `1` top-right, `2` bottom-left, `3` bottom-right).
static HUD_CORNER: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// Sets the F9 performance HUD corner live from F10 settings.
pub fn set_corner(corner: u32) {
    HUD_CORNER.store((corner.min(3)) as u8, Ordering::Relaxed);
}

/// Current F9 HUD corner index (`0..=3`).
pub fn corner() -> u32 {
    u32::from(HUD_CORNER.load(Ordering::Relaxed))
}

/// Whether a panel is to be drawn.
pub(crate) fn shown() -> bool {
    SHOWN.load(Ordering::Acquire)
}

/// A cell of the grid before scaling: the smoothed glyph (10 x 18) and a
/// pixel of space on either side and below it.
const CELL_W: u32 = 12;
const GLYPH_H: u32 = 18;
/// Rows' heights before scaling, and the panel's margin.
const ROW_H: u32 = 27;
const TITLE_H: u32 = 42;
const RULE_H: u32 = 12;
const MARGIN: u32 = 22;

/// How a panel is drawn: the scale of its pixels, and its spacing before
/// scaling.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Look {
    /// Pixels of the picture for one before scaling; need not be whole.
    scale: f32,
    /// Around the rows, and between the panel's sides and its text.
    margin: u32,
    /// A plain row's height.
    row: u32,
    /// A line around the panel.
    border: bool,
    /// Corner radius of the card before scaling.
    radius: u32,
    /// Outer soft drop-shadow padding before scaling.
    shadow: u32,
    /// Card surface opacity (`0.0..=1.0`).
    alpha: f32,
}

impl Look {
    /// The settings menu's, at a whole scale.
    fn menu(scale: u32) -> Look {
        Look {
            scale: scale as f32,
            margin: MARGIN,
            row: ROW_H,
            border: true,
            radius: 10,
            shadow: 12,
            alpha: 0.92,
        }
    }

    /// The corner and top banner panels: closer set, translucent frosted glass card.
    fn corner(scale: f32) -> Look {
        Look {
            scale,
            margin: 14,
            row: 23,
            border: true,
            radius: 8,
            shadow: 8,
            alpha: 0.85,
        }
    }

    /// A length before scaling, in the picture's pixels.
    fn px(&self, v: u32) -> u32 {
        (v as f32 * self.scale).round() as u32
    }
}

/// Theme palette for all in-game overlays (F9 performance HUD, F10 settings
/// menu, and pipeline compilation banner). Mirrors the VODKA launcher's CSS
/// design tokens (`launcher/src/theme.css`), defaulting to **Ember** (dark
/// volcanic charcoal & orange) and overridable via `LARP_OVERLAY_THEME`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct OverlayPalette {
    bg: [u8; 3],
    bg_elevated: [u8; 3],
    surface: [u8; 3],
    surface_hover: [u8; 3],
    border: [u8; 3],
    border_strong: [u8; 3],
    fg: [u8; 3],
    fg_muted: [u8; 3],
    fg_subtle: [u8; 3],
    accent: [u8; 3],
    ok: [u8; 3],
    warn: [u8; 3],
    danger: [u8; 3],
}

fn blend(a: [u8; 3], b: [u8; 3], t: f32) -> [u8; 3] {
    std::array::from_fn(|i| (f32::from(a[i]) + (f32::from(b[i]) - f32::from(a[i])) * t).round().clamp(0.0, 255.0) as u8)
}

fn parse_hex_rgb(value: &str) -> Option<[u8; 3]> {
    let hex = value.trim().strip_prefix('#').unwrap_or(value.trim());
    if hex.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
    let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
    let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
    Some([r, g, b])
}

impl OverlayPalette {
    const SUMUD: Self = Self {
        bg: [0x09, 0x0b, 0x0a],
        bg_elevated: [0x10, 0x14, 0x12],
        surface: [0x17, 0x1d, 0x1a],
        surface_hover: [0x21, 0x29, 0x24],
        border: [0x26, 0x30, 0x2a],
        border_strong: [0x3d, 0x4b, 0x42],
        fg: [0xf7, 0xf8, 0xf6],
        fg_muted: [0xa7, 0xb2, 0xab],
        fg_subtle: [0x6e, 0x7b, 0x73],
        accent: [0xe1, 0x1d, 0x2a],
        ok: [0x22, 0xc5, 0x5e],
        warn: [0xf5, 0x9e, 0x0b],
        danger: [0xef, 0x44, 0x44],
    };

    const EMBER: Self = Self {
        bg: [0x0c, 0x0b, 0x0a],
        bg_elevated: [0x14, 0x12, 0x10],
        surface: [0x1c, 0x19, 0x17],
        surface_hover: [0x26, 0x22, 0x1f],
        border: [0x2a, 0x25, 0x22],
        border_strong: [0x43, 0x3b, 0x35],
        fg: [0xf5, 0xf2, 0xee],
        fg_muted: [0xa8, 0x9f, 0x96],
        fg_subtle: [0x73, 0x6a, 0x62],
        accent: [0xf9, 0x73, 0x16],
        ok: [0x4a, 0xde, 0x80],
        warn: [0xfb, 0xbf, 0x24],
        danger: [0xf8, 0x71, 0x71],
    };

    const OBSIDIAN: Self = Self {
        bg: [0x0c, 0x0c, 0x0c],
        bg_elevated: [0x12, 0x12, 0x12],
        surface: [0x18, 0x18, 0x18],
        surface_hover: [0x22, 0x22, 0x22],
        border: [0x26, 0x26, 0x26],
        border_strong: [0x3e, 0x3e, 0x3e],
        fg: [0xf2, 0xf2, 0xf2],
        fg_muted: [0xa3, 0xa3, 0xa3],
        fg_subtle: [0x6e, 0x6e, 0x6e],
        accent: [0xf5, 0xf5, 0xf5],
        ok: [0x7f, 0xa6, 0x8a],
        warn: [0xbf, 0xa0, 0x6c],
        danger: [0xbf, 0x75, 0x75],
    };

    const PAPER: Self = Self {
        bg: [0xf7, 0xf6, 0xf3],
        bg_elevated: [0xfd, 0xfd, 0xfc],
        surface: [0xef, 0xed, 0xe8],
        surface_hover: [0xe5, 0xe2, 0xdb],
        border: [0xde, 0xdb, 0xd4],
        border_strong: [0xb5, 0xb0, 0xa6],
        fg: [0x14, 0x14, 0x13],
        fg_muted: [0x52, 0x50, 0x4c],
        fg_subtle: [0x82, 0x7f, 0x78],
        accent: [0x14, 0x14, 0x13],
        ok: [0x3f, 0x6b, 0x4b],
        warn: [0x8f, 0x6c, 0x2e],
        danger: [0x94, 0x3d, 0x3d],
    };

    const ZINC: Self = Self {
        bg: [0x18, 0x18, 0x1b],
        bg_elevated: [0x1f, 0x1f, 0x23],
        surface: [0x27, 0x27, 0x2c],
        surface_hover: [0x31, 0x31, 0x38],
        border: [0x32, 0x32, 0x3a],
        border_strong: [0x4d, 0x4d, 0x59],
        fg: [0xf4, 0xf4, 0xf6],
        fg_muted: [0xa1, 0xa1, 0xaa],
        fg_subtle: [0x71, 0x71, 0x7a],
        accent: [0xf4, 0xf4, 0xf6],
        ok: [0x7e, 0xa6, 0x8d],
        warn: [0xc2, 0xa4, 0x6e],
        danger: [0xc2, 0x78, 0x7c],
    };

    const CHALK: Self = Self {
        bg: [0xe6, 0xe6, 0xe4],
        bg_elevated: [0xf0, 0xf0, 0xee],
        surface: [0xdc, 0xdc, 0xd9],
        surface_hover: [0xd0, 0xd0, 0xcc],
        border: [0xc4, 0xc4, 0xc0],
        border_strong: [0x92, 0x92, 0x8d],
        fg: [0x17, 0x17, 0x17],
        fg_muted: [0x4a, 0x4a, 0x48],
        fg_subtle: [0x72, 0x72, 0x6f],
        accent: [0x1a, 0x1a, 0x1a],
        ok: [0x38, 0x61, 0x44],
        warn: [0x87, 0x64, 0x28],
        danger: [0x8c, 0x38, 0x38],
    };

    const INK: Self = Self {
        bg: [0x00, 0x00, 0x00],
        bg_elevated: [0x08, 0x08, 0x08],
        surface: [0x11, 0x11, 0x11],
        surface_hover: [0x1d, 0x1d, 0x1d],
        border: [0x2c, 0x2c, 0x2c],
        border_strong: [0x68, 0x68, 0x68],
        fg: [0xff, 0xff, 0xff],
        fg_muted: [0xc2, 0xc2, 0xc2],
        fg_subtle: [0x80, 0x80, 0x80],
        accent: [0xff, 0xff, 0xff],
        ok: [0xff, 0xff, 0xff],
        warn: [0xb8, 0xb8, 0xb8],
        danger: [0xff, 0xff, 0xff],
    };

    fn from_preset(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "sumud" | "fefp" | "palestine" => Some(Self::SUMUD),
            "ember" => Some(Self::EMBER),
            "obsidian" => Some(Self::OBSIDIAN),
            "paper" => Some(Self::PAPER),
            "zinc" => Some(Self::ZINC),
            "chalk" => Some(Self::CHALK),
            "ink" => Some(Self::INK),
            _ => None,
        }
    }

    fn parse(spec: &str) -> Self {
        let mut p = Self::SUMUD;
        for part in spec.split(';').map(str::trim).filter(|s| !s.is_empty()) {
            if let Some((key, val)) = part.split_once('=') {
                if key.eq_ignore_ascii_case("preset") {
                    if let Some(preset) = Self::from_preset(val) {
                        p = preset;
                    }
                    continue;
                }
                let Some(rgb) = parse_hex_rgb(val) else { continue };
                match key.trim().to_ascii_lowercase().as_str() {
                    "bg" => p.bg = rgb,
                    "bg-elevated" => p.bg_elevated = rgb,
                    "surface" => p.surface = rgb,
                    "surface-hover" => p.surface_hover = rgb,
                    "border" => p.border = rgb,
                    "border-strong" => p.border_strong = rgb,
                    "fg" => p.fg = rgb,
                    "fg-muted" => p.fg_muted = rgb,
                    "fg-subtle" => p.fg_subtle = rgb,
                    "accent" => p.accent = rgb,
                    "ok" => p.ok = rgb,
                    "warn" => p.warn = rgb,
                    "danger" => p.danger = rgb,
                    _ => {}
                }
            } else if let Some(preset) = Self::from_preset(part) {
                p = preset;
            }
        }
        p
    }

    fn text(&self) -> [u8; 3] {
        blend(self.fg, self.fg_muted, 0.12)
    }
}

fn palette() -> &'static OverlayPalette {
    static PALETTE: OnceLock<OverlayPalette> = OnceLock::new();
    PALETTE.get_or_init(|| {
        std::env::var("LARP_OVERLAY_THEME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(|s| OverlayPalette::parse(&s))
            .unwrap_or(OverlayPalette::SUMUD)
    })
}

pub(crate) fn accent_rgb() -> [u8; 3] {
    palette().accent
}

pub(crate) fn ok_rgb() -> [u8; 3] {
    palette().ok
}

pub(crate) fn free_rgb() -> [u8; 3] {
    palette().border_strong
}

pub(crate) fn other_rgb() -> [u8; 3] {
    palette().fg_subtle
}

pub(crate) fn unnamed_rgb() -> [u8; 3] {
    palette().surface_hover
}

fn tone(t: Tone) -> [u8; 3] {
    let p = palette();
    match t {
        Tone::Heading => p.fg,
        Tone::Text => p.text(),
        Tone::Dim => p.fg_muted,
        Tone::Value => p.accent,
        Tone::Fixed => p.warn,
        Tone::Now => p.ok,
        Tone::Later => p.warn,
        Tone::Rgb(colour) => colour,
    }
}

fn row_height(band: &Band, look: &Look) -> u32 {
    match band {
        Band::Title => TITLE_H,
        Band::Rule => RULE_H,
        Band::Bars(_) => 2 * look.row + 4,
        Band::Head => 2 * look.row + 2,
        Band::Meter { thick, .. } => u32::from(*thick) + 6,
        Band::Keffiyeh => 14,
        Band::Plain | Band::Selected => look.row,
    }
}

/// Where the first row starts before scaling: a title or hero head row sits
/// neatly against the top accent stripe, any other a margin below it.
fn top(panel: &Panel, look: &Look) -> u32 {
    if panel.rows.first().is_some_and(|r| matches!(r.band, Band::Title | Band::Head | Band::Keffiyeh)) {
        3
    } else {
        look.margin
    }
}

/// The panel's logical card size in pixels before scaling (excluding outer shadow).
fn size(panel: &Panel, look: &Look) -> (u32, u32) {
    let width = 2 * look.margin + u32::from(panel.columns) * CELL_W;
    let height = top(panel, look) + look.margin + panel.rows.iter().map(|r| row_height(&r.band, look)).sum::<u32>();
    (width, height)
}

/// The largest whole scale at which the menu's panel fits the output, from
/// one for each 1080 rows of it; 0 if it does not fit at 1.
fn scale(panel: &Panel, width: u32, height: u32) -> u32 {
    let look = Look::menu(1);
    let (w, h) = size(panel, &look);
    let pad = 2 * look.shadow;
    let mut s = (height / 1080).max(1);
    while s > 0 && ((w + pad) * s > width || (h + pad) * s > height) {
        s -= 1;
    }
    s
}

/// A panel drawn: `width` x `height` pixels, premultiplied sRGB RGBA8, rows
/// top to bottom, with `shadow` pixels of soft drop-shadow padding around the
/// card's logical bounds.
pub(crate) struct Picture {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) shadow: u32,
    pub(crate) pixels: Vec<[u8; 4]>,
}

/// Signed distance from pixel center `(px, py)` to the rounded rectangle
/// `[x0, x1] x [y0, y1]` with corner radius `r` (negative inside, positive outside).
#[inline]
fn rrect_sdf(px: f32, py: f32, x0: f32, y0: f32, x1: f32, y1: f32, r: f32) -> f32 {
    let hx = ((x1 - x0) * 0.5).max(0.0);
    let hy = ((y1 - y0) * 0.5).max(0.0);
    let r = r.min(hx).min(hy).max(0.0);
    let cx = (x0 + x1) * 0.5;
    let cy = (y0 + y1) * 0.5;
    let qx = (px - cx).abs() - (hx - r);
    let qy = (py - cy).abs() - (hy - r);
    let out = qx.max(0.0).hypot(qy.max(0.0));
    let inside = qx.max(qy).min(0.0);
    out + inside - r
}

/// Porter-Duff source-over compositing of straight `(rgb, alpha)` onto
/// premultiplied RGBA8 `dst`, maintaining `r,g,b <= a`.
#[inline]
fn over_pm(dst: [u8; 4], rgb: [u8; 3], alpha: f32) -> [u8; 4] {
    let a = alpha.clamp(0.0, 1.0);
    if a <= 0.0 {
        return dst;
    }
    let inv = 1.0 - a;
    let out_a = (a * 255.0 + f32::from(dst[3]) * inv).round().clamp(0.0, 255.0) as u8;
    let ch = |c: u8, d: u8| {
        (f32::from(c) * a + f32::from(d) * inv)
            .round()
            .clamp(0.0, f32::from(out_a)) as u8
    };
    [ch(rgb[0], dst[0]), ch(rgb[1], dst[1]), ch(rgb[2], dst[2]), out_a]
}

/// Draws `panel` as a translucent rounded glass card with soft drop shadow,
/// crisp anti-aliased borders, accent pills, and smoothed glyphs.
fn raster(panel: &Panel, look: Look) -> Picture {
    let p = palette();
    let is_light = p.bg[0] > 128;
    let (cw, ch) = size(panel, &look);
    let px = |v: u32| look.px(v);
    let card_w = px(cw).max(1);
    let card_h = px(ch).max(1);
    let shadow = px(look.shadow);
    let width = card_w + 2 * shadow;
    let height = card_h + 2 * shadow;
    let one = px(1).max(1) as f32;
    let radius = px(look.radius) as f32;
    let cx0 = shadow as f32;
    let cy0 = shadow as f32;
    let cx1 = (shadow + card_w) as f32;
    let cy1 = (shadow + card_h) as f32;

    let mut pixels = vec![[0u8; 4]; (width * height) as usize];

    // 1. Soft outer drop shadow + translucent vertical-gradient glass card body.
    let top_bg = blend(p.bg_elevated, p.bg, 0.28);
    let bot_bg = p.bg;
    let shadow_max = if is_light { 0.22f32 } else { 0.48f32 };
    let shadow_spread = (shadow as f32).max(1.0);
    let shadow_dy = (px(3) as f32).min(shadow_spread * 0.5);
    for y in 0..height {
        let py = y as f32 + 0.5;
        let grad_t = ((py - cy0) / (cy1 - cy0).max(1.0)).clamp(0.0, 1.0);
        let body_rgb = blend(top_bg, bot_bg, grad_t);
        let row_off = (y * width) as usize;
        for x in 0..width {
            let px_f = x as f32 + 0.5;
            let d = rrect_sdf(px_f, py, cx0, cy0, cx1, cy1, radius);
            let card_cov = (0.5 - d).clamp(0.0, 1.0);
            let mut dst = [0u8; 4];
            if card_cov < 1.0 && shadow > 0 {
                let sd = rrect_sdf(px_f, py - shadow_dy, cx0, cy0, cx1, cy1, radius);
                if sd > -1.0 && sd < shadow_spread {
                    let t = 1.0 - (sd.max(0.0) / shadow_spread);
                    let sa = shadow_max * t * t * t;
                    dst = over_pm(dst, [0, 0, 0], sa);
                }
            }
            if card_cov > 0.0 {
                dst = over_pm(dst, body_rgb, look.alpha * card_cov);
            }
            pixels[row_off + x as usize] = dst;
        }
    }

    // Helper: fill a rounded rectangle clipped to the outer card silhouette.
    let fill_rrect = |pixels: &mut [[u8; 4]],
                      x0: f32,
                      y0: f32,
                      x1: f32,
                      y1: f32,
                      r: f32,
                      top_col: [u8; 3],
                      bot_col: [u8; 3],
                      alpha: f32,
                      clip_card: bool| {
        let ix0 = (x0.floor() as i32).max(0) as u32;
        let iy0 = (y0.floor() as i32).max(0) as u32;
        let ix1 = (x1.ceil() as i32).clamp(0, width as i32) as u32;
        let iy1 = (y1.ceil() as i32).clamp(0, height as i32) as u32;
        let span_y = (y1 - y0).max(1.0);
        for y in iy0..iy1 {
            let py = y as f32 + 0.5;
            let t = ((py - y0) / span_y).clamp(0.0, 1.0);
            let col = if top_col == bot_col { top_col } else { blend(top_col, bot_col, t) };
            let row_off = (y * width) as usize;
            for x in ix0..ix1 {
                let px_f = x as f32 + 0.5;
                let mut cov = (0.5 - rrect_sdf(px_f, py, x0, y0, x1, y1, r)).clamp(0.0, 1.0);
                if clip_card && cov > 0.0 {
                    let card_cov = (0.5 - rrect_sdf(px_f, py, cx0, cy0, cx1, cy1, radius)).clamp(0.0, 1.0);
                    cov *= card_cov;
                }
                if cov > 0.0 {
                    let at = row_off + x as usize;
                    pixels[at] = over_pm(pixels[at], col, alpha * cov);
                }
            }
        }
    };

    // Helper: stroke a 1px rounded rectangle outline.
    let stroke_rrect = |pixels: &mut [[u8; 4]],
                        x0: f32,
                        y0: f32,
                        x1: f32,
                        y1: f32,
                        r: f32,
                        thickness: f32,
                        col: [u8; 3],
                        alpha: f32| {
        let ix0 = (x0.floor() as i32 - 1).max(0) as u32;
        let iy0 = (y0.floor() as i32 - 1).max(0) as u32;
        let ix1 = (x1.ceil() as i32 + 1).clamp(0, width as i32) as u32;
        let iy1 = (y1.ceil() as i32 + 1).clamp(0, height as i32) as u32;
        for y in iy0..iy1 {
            let py = y as f32 + 0.5;
            let row_off = (y * width) as usize;
            for x in ix0..ix1 {
                let px_f = x as f32 + 0.5;
                let d = rrect_sdf(px_f, py, x0, y0, x1, y1, r);
                let outer = (0.5 - d).clamp(0.0, 1.0);
                let inner = (0.5 - (d + thickness)).clamp(0.0, 1.0);
                let cov = (outer - inner).clamp(0.0, 1.0);
                if cov > 0.0 {
                    let at = row_off + x as usize;
                    pixels[at] = over_pm(pixels[at], col, alpha * cov);
                }
            }
        }
    };

    // 2. Bands (headers, selected pills, soft dividers, framed graphs, rounded meters).
    let mut y = top(panel, &look);
    // Text queue: (column, top before scaling, glyph scale, text, colour, subtle shadow).
    let mut texts: Vec<(u32, u32, u32, &str, [u8; 3], bool)> = Vec::new();
    for (row_idx, row) in panel.rows.iter().enumerate() {
        let rh = row_height(&row.band, &look);
        let y0 = cy0 + px(y) as f32;
        let y1 = cy0 + px(y + rh) as f32;
        match &row.band {
            Band::Title => {
                fill_rrect(&mut pixels, cx0, cy0, cx1, y1, 0.0, p.surface, p.bg_elevated, 0.72, true);
                fill_rrect(&mut pixels, cx0 + one, y1 - one, cx1 - one, y1, 0.0, p.border, p.border, 0.90, true);
                // Active tab pill behind any Tone::Value span in the title bar.
                let pill_pad_x = px(8) as f32;
                let pill_pad_y = px(5) as f32;
                let pill_r = px(6) as f32;
                let pill_top = y0 + pill_pad_y;
                let pill_bot = y1 - pill_pad_y;
                for span in &row.spans {
                    if span.tone == Tone::Value && !span.text.is_empty() {
                        let tx0 = cx0 + px(look.margin + u32::from(span.column) * CELL_W) as f32 - pill_pad_x;
                        let tx1 = cx0 + px(look.margin + (u32::from(span.column) + span.text.chars().count() as u32) * CELL_W) as f32 + pill_pad_x;
                        let pill_top_c = blend(p.surface, p.accent, 0.28);
                        let pill_bot_c = blend(p.surface, p.accent, 0.16);
                        fill_rrect(&mut pixels, tx0, pill_top, tx1, pill_bot, pill_r, pill_top_c, pill_bot_c, 0.95, true);
                        stroke_rrect(&mut pixels, tx0, pill_top, tx1, pill_bot, pill_r, one, p.accent, 0.65);
                    }
                }
            }
            Band::Head => {
                if row_idx == 0 {
                    fill_rrect(&mut pixels, cx0, cy0, cx1, y1, 0.0, p.bg_elevated, p.bg, 0.55, true);
                    fill_rrect(&mut pixels, cx0 + px(look.margin) as f32, y1 - one, cx1 - px(look.margin) as f32, y1, 0.0, p.border, p.border, 0.75, true);
                }
            }
            Band::Selected => {
                let inset_x = px(look.margin / 2) as f32;
                let sx0 = cx0 + inset_x;
                let sx1 = cx1 - inset_x;
                let sel_r = px(5) as f32;
                let sel_top = blend(p.surface_hover, p.accent, 0.24);
                let sel_bot = blend(p.surface, p.accent, 0.14);
                fill_rrect(&mut pixels, sx0, y0, sx1, y1, sel_r, sel_top, sel_bot, 0.96, true);
                stroke_rrect(&mut pixels, sx0, y0, sx1, y1, sel_r, one, blend(p.border_strong, p.accent, 0.45), 0.75);
                // Crisp glowing accent bar on the left side of the selected row.
                let bar_w = px(3).max(2) as f32;
                let bar_pad = px(4) as f32;
                fill_rrect(&mut pixels, sx0 + px(2) as f32, y0 + bar_pad, sx0 + px(2) as f32 + bar_w, y1 - bar_pad, bar_w * 0.5, p.accent, p.accent, 1.0, true);
            }
            Band::Keffiyeh => {
                // Palestinian Sumud geometric band: obsidian field, crisp chalk keffiyeh diamond
                // weave across the span, bold crimson left chevron, and emerald bottom hairline.
                const OBSIDIAN: [u8; 3] = [0x0c, 0x0d, 0x10];
                const CHALK: [u8; 3] = [0xf2, 0xee, 0xe5];
                const CRIMSON: [u8; 3] = [0xce, 0x11, 0x26];
                const EMERALD: [u8; 3] = [0x00, 0x7a, 0x3d];
                let bx0 = (cx0 + px(look.margin) as f32).round() as u32;
                let bx1 = (cx1 - px(look.margin) as f32).round().min(width as f32) as u32;
                let by0 = (y0 + px(2) as f32).round() as u32;
                let by1 = (y1 - px(2) as f32).round().min(height as f32) as u32;
                let band_h = by1.saturating_sub(by0).max(1);
                let chevron_w = (band_h * 2).min(bx1.saturating_sub(bx0) / 4);
                let cell = px(6).max(4);
                let half = (cell / 2) as i32;
                for y_px in by0..by1 {
                    let row_off = (y_px * width) as usize;
                    let ly = y_px - by0;
                    let dy_mid = (ly as i32 - (band_h as i32 / 2)).abs() as u32;
                    let chev_edge = chevron_w.saturating_sub(dy_mid * 2);
                    let bottom_hair = ly + 1 >= band_h;
                    let top_hair = ly == 0;
                    for x_px in bx0..bx1 {
                        let lx = x_px - bx0;
                        let at = row_off + x_px as usize;
                        pixels[at] = over_pm(pixels[at], OBSIDIAN, 0.92);
                        if lx < chev_edge {
                            pixels[at] = over_pm(pixels[at], CRIMSON, 0.96);
                        } else if bottom_hair {
                            pixels[at] = over_pm(pixels[at], EMERALD, 0.90);
                        } else if top_hair {
                            pixels[at] = over_pm(pixels[at], CHALK, 0.35);
                        } else {
                            let gx = (lx % cell) as i32 - half;
                            let gy = (ly % cell) as i32 - half;
                            let dist = gx.abs() + gy.abs();
                            if dist == half {
                                pixels[at] = over_pm(pixels[at], CHALK, 0.78);
                            } else if dist == 0 {
                                pixels[at] = over_pm(pixels[at], EMERALD, 0.65);
                            }
                        }
                    }
                }
            }
            Band::Rule => {
                let lx0 = cx0 + px(look.margin) as f32;
                let lx1 = cx1 - px(look.margin) as f32;
                let ly = (cy0 + px(y + rh / 2) as f32).round() as u32;
                let fade = ((lx1 - lx0) * 0.12).max(1.0);
                for dy in 0..one.round().max(1.0) as u32 {
                    let py = ly + dy;
                    if py >= height {
                        break;
                    }
                    let row_off = (py * width) as usize;
                    for x in lx0 as u32..lx1 as u32 {
                        let fx = x as f32 + 0.5;
                        let edge = ((fx - lx0).min(lx1 - fx) / fade).clamp(0.0, 1.0);
                        let at = row_off + x as usize;
                        pixels[at] = over_pm(pixels[at], p.border_strong, 0.65 * edge);
                    }
                }
            }
            Band::Bars(bars) => {
                let bx0 = cx0 + px(look.margin) as f32;
                let bx1 = cx1 - px(look.margin) as f32;
                let by0 = y0 + px(2) as f32;
                let by1 = y1 - px(2) as f32;
                let gr = px(4) as f32;
                // Recessed rounded graph frame.
                fill_rrect(&mut pixels, bx0, by0, bx1, by1, gr, p.bg, p.surface, 0.75, true);
                stroke_rrect(&mut pixels, bx0, by0, bx1, by1, gr, one, p.border, 0.90);
                // Subtle horizontal reference guides at 1/3 and 2/3 height.
                let inner_x0 = bx0 + px(3) as f32;
                let inner_x1 = bx1 - px(3) as f32;
                let inner_h = (by1 - by0 - px(4) as f32).max(1.0);
                for frac in [0.33f32, 0.67f32] {
                    let gy = (by0 + px(2) as f32 + inner_h * frac).round() as u32;
                    if gy < height {
                        let row_off = (gy * width) as usize;
                        for x in inner_x0 as u32..inner_x1 as u32 {
                            if (x / 2) % 2 == 0 {
                                let at = row_off + x as usize;
                                pixels[at] = over_pm(pixels[at], p.border_strong, 0.45);
                            }
                        }
                    }
                }
                // Peak-lit frame-time bars standing on the inner floor.
                let pad = 3u32;
                let left = look.margin + pad;
                let right = cw.saturating_sub(look.margin + pad);
                let base = y + rh - 4;
                let max_bar = rh.saturating_sub(8).max(2);
                let shown = bars.len().min(((right.saturating_sub(left)) / 3) as usize);
                let mut x = right - shown as u32 * 3;
                for &(tall, tone_of) in &bars[bars.len() - shown..] {
                    let bar = (u32::from(tall) * max_bar / 255).max(u32::from(tall > 0));
                    let col = tone(tone_of);
                    let peak = blend(col, p.fg, 0.30);
                    let rx0 = cx0 + px(x) as f32;
                    let rx1 = cx0 + px(x + 2) as f32;
                    let ry0 = cy0 + px(base - bar) as f32;
                    let ry1 = cy0 + px(base) as f32;
                    let body_col = blend(col, p.bg, 0.25);
                    fill_rrect(&mut pixels, rx0, ry0, rx1, ry1, 0.0, col, body_col, 0.92, true);
                    // Highlight cap at the top of each bar.
                    fill_rrect(&mut pixels, rx0, ry0, rx1, (ry0 + one * 1.5).min(ry1), 0.0, peak, peak, 1.0, true);
                    x += 3;
                }
                y += rh;
                continue;
            }
            Band::Meter { parts, mark, thick } => {
                let mx0 = cx0 + px(look.margin) as f32;
                let mx1 = cx1 - px(look.margin) as f32;
                let m_thick = px(u32::from(*thick)).max(3) as f32;
                let my0 = (y0 + y1 - m_thick) * 0.5;
                let my1 = my0 + m_thick;
                let mr = m_thick * 0.5;
                // Recessed pill track.
                fill_rrect(&mut pixels, mx0, my0, mx1, my1, mr, p.surface, p.surface, 0.92, true);
                stroke_rrect(&mut pixels, mx0, my0, mx1, my1, mr, one, p.border, 0.70);
                // Segments clipped cleanly inside the pill track SDF.
                let track_w = (mx1 - mx0).max(1.0);
                let along = |at: u64| mx0 + (at as f32 * track_w / f32::from(u16::MAX));
                let mut at = 0u64;
                for &(len, colour) in parts {
                    let next = (at + u64::from(len)).min(u64::from(u16::MAX));
                    let sx0 = along(at);
                    let sx1 = along(next);
                    if sx1 > sx0 + 0.25 {
                        let ix0 = (sx0.floor() as i32).max(0) as u32;
                        let ix1 = (sx1.ceil() as i32).clamp(0, width as i32) as u32;
                        let iy0 = (my0.floor() as i32).max(0) as u32;
                        let iy1 = (my1.ceil() as i32).clamp(0, height as i32) as u32;
                        let top_c = blend(colour, p.fg, 0.14);
                        for py_i in iy0..iy1 {
                            let py = py_i as f32 + 0.5;
                            let gt = ((py - my0) / m_thick).clamp(0.0, 1.0);
                            let seg_c = blend(top_c, colour, gt);
                            let row_off = (py_i * width) as usize;
                            for px_i in ix0..ix1 {
                                let px_f = px_i as f32 + 0.5;
                                let pill_cov = (0.5 - rrect_sdf(px_f, py, mx0, my0, mx1, my1, mr)).clamp(0.0, 1.0);
                                let seg_cov = ((px_f - sx0 + 0.5).clamp(0.0, 1.0) * (sx1 - px_f + 0.5).clamp(0.0, 1.0)).clamp(0.0, 1.0);
                                let cov = pill_cov * seg_cov;
                                if cov > 0.0 {
                                    let idx = row_off + px_i as usize;
                                    pixels[idx] = over_pm(pixels[idx], seg_c, cov);
                                }
                            }
                        }
                    }
                    at = next;
                }
                if let Some(mark) = mark {
                    let mx = along(u64::from(*mark)).clamp(mx0, mx1 - one);
                    fill_rrect(&mut pixels, mx, my0 - one * 1.5, mx + one * 1.5, my1 + one * 1.5, one * 0.5, p.fg, p.fg, 0.95, true);
                }
                y += rh;
                continue;
            }
            Band::Plain => {}
        }
        // Glyphs sit centered in their row. In a head row the first span is 2x
        // size and the others stand on its baseline (14 of 18 rows down).
        let head = row.band == Band::Head;
        let title_row = row.band == Band::Title;
        let first = y + rh.saturating_sub(GLYPH_H * if head { 2 } else { 1 }) / 2;
        for (n, span) in row.spans.iter().enumerate() {
            let (big, at) = match (head, n) {
                (true, 0) => (2, first),
                (true, _) => (1, first + 14),
                (false, _) => (1, first),
            };
            let drop_shadow = !is_light && (head || title_row || span.tone == Tone::Heading);
            texts.push((u32::from(span.column), at, big, span.text.as_str(), tone(span.tone), drop_shadow));
        }
        y += rh;
    }

    // 3. Signature FEFP crimson | chalk-white | heritage-emerald top tri-stripe
    // clipped cleanly to the card's top curve + crisp outer hairline border.
    if look.border {
        let stripe_h = px(3).max(2) as f32;
        let span_w = (cx1 - cx0).max(1.0);
        let s1 = cx0 + span_w * 0.34;
        let s2 = cx0 + span_w * 0.67;
        fill_rrect(&mut pixels, cx0, cy0, s1, cy0 + stripe_h, 0.0, p.accent, p.accent, 0.98, true);
        fill_rrect(&mut pixels, s1, cy0, s2, cy0 + stripe_h, 0.0, p.fg, p.fg, 0.90, true);
        fill_rrect(&mut pixels, s2, cy0, cx1, cy0 + stripe_h, 0.0, p.ok, p.ok, 0.96, true);
        // Subtle top glass rim sheen on dark themes.
        if !is_light {
            stroke_rrect(&mut pixels, cx0 + one, cy0 + one, cx1 - one, cy1 - one, (radius - one).max(0.0), one, [255, 255, 255], 0.06);
        }
        stroke_rrect(&mut pixels, cx0, cy0, cx1, cy1, radius, one, p.border_strong, 0.85);
    }

    // 4. Crisp anti-aliased bitmap glyphs composited at full opacity.
    for (column, top_y, big, text, colour, drop_shadow) in texts {
        for (i, c) in text.chars().enumerate() {
            let column = column + i as u32 * big;
            if column + big > u32::from(panel.columns) {
                break;
            }
            if c == ' ' {
                continue;
            }
            let glyph = font::glyph(c);
            let left = look.margin + column * CELL_W + big;
            let k = look.scale * big as f32;
            let x0 = shadow + px(left);
            let y0 = shadow + px(top_y);
            let x1 = (shadow + px(left + glyph[0].len() as u32 * big)).min(width);
            let y1 = (shadow + px(top_y + GLYPH_H * big)).min(height);
            for py_i in y0..y1 {
                let (v0, v1) = ((py_i - y0) as f32 / k, (py_i + 1 - y0) as f32 / k);
                for px_i in x0..x1 {
                    let (u0, u1) = ((px_i - x0) as f32 / k, (px_i + 1 - x0) as f32 / k);
                    let mut cover = 0.0f32;
                    for gy in (v0 as usize)..glyph.len().min(v1.ceil() as usize) {
                        let tall = v1.min(gy as f32 + 1.0) - v0.max(gy as f32);
                        for gx in (u0 as usize)..glyph[gy].len().min(u1.ceil() as usize) {
                            if glyph[gy][gx] {
                                cover += tall * (u1.min(gx as f32 + 1.0) - u0.max(gx as f32));
                            }
                        }
                    }
                    let cover = (cover / ((u1 - u0) * (v1 - v0))).clamp(0.0, 1.0);
                    if cover > 0.0 {
                        if drop_shadow && py_i + 1 < height && px_i + 1 < width {
                            let sat = ((py_i + 1) * width + (px_i + 1)) as usize;
                            pixels[sat] = over_pm(pixels[sat], [0, 0, 0], cover * 0.35);
                        }
                        let at = (py_i * width + px_i) as usize;
                        pixels[at] = over_pm(pixels[at], colour, cover);
                    }
                }
            }
        }
    }

    Picture { width, height, shadow, pixels }
}

/// Copies premultiplied RGBA8 `picture` rows into `to`, rows `pitch` bytes apart.
///
/// # Safety
/// `to` must be writable for `pitch * picture.height` bytes, and `pitch`
/// at least `picture.width * 4`.
unsafe fn encode_rgba8(picture: &Picture, to: *mut u8, pitch: usize) {
    let row_bytes = picture.width as usize * 4;
    for y in 0..picture.height as usize {
        let row = &picture.pixels[y * picture.width as usize..(y + 1) * picture.width as usize];
        // SAFETY: caller guarantees `pitch * height` writable bytes and `row_bytes <= pitch`.
        unsafe {
            std::ptr::copy_nonoverlapping(row.as_ptr().cast::<u8>(), to.add(y * pitch), row_bytes);
        }
    }
}

/// Rasterizes `panel` centered on an opaque 960×540 Palestinian Sumud fullscreen
/// canvas (obsidian atmospheric field, full-bleed top & bottom keffiyeh diamond
/// weave with bold crimson left chevrons and heritage emerald trim) that stretches
/// cleanly across the entire backbuffer during shader compilation.
fn raster_fullscreen_splash(panel: &Panel) -> Picture {
    const W: u32 = 960;
    const H: u32 = 540;
    const BAND_H: u32 = 28;
    const OBSIDIAN: [u8; 3] = [0x07, 0x09, 0x0b];
    const CRIMSON: [u8; 3] = [0xce, 0x11, 0x26];
    const EMERALD: [u8; 3] = [0x00, 0x7a, 0x3d];
    const CHALK: [u8; 3] = [0xf2, 0xee, 0xe5];

    let mut pixels = vec![[OBSIDIAN[0], OBSIDIAN[1], OBSIDIAN[2], 255]; (W * H) as usize];

    // 1. Subtle radial Sumud atmospheric glow (crimson upper-left, emerald lower-right)
    //    plus a very soft diagonal keffiyeh lattice watermark across the obsidian field.
    for y in 0..H {
        let row = (y * W) as usize;
        let ny = y as f32 / H as f32;
        for x in 0..W {
            let nx = x as f32 / W as f32;
            let d_crim = ((nx - 0.12).hypot((ny - 0.14) * 0.72) / 0.75).clamp(0.0, 1.0);
            let d_emer = ((nx - 0.88).hypot((ny - 0.86) * 0.72) / 0.78).clamp(0.0, 1.0);
            let g_crim = (1.0 - d_crim) * (1.0 - d_crim) * 0.17;
            let g_emer = (1.0 - d_emer) * (1.0 - d_emer) * 0.15;
            let mut px = pixels[row + x as usize];
            if g_crim > 0.002 {
                px = over_pm(px, CRIMSON, g_crim);
            }
            if g_emer > 0.002 {
                px = over_pm(px, EMERALD, g_emer);
            }
            // Subtle architectural diamond lattice across the backdrop.
            let gx = (x % 24) as i32 - 12;
            let gy = (y % 24) as i32 - 12;
            if (gx.abs() + gy.abs()) == 12 {
                px = over_pm(px, CHALK, 0.035);
            }
            pixels[row + x as usize] = px;
        }
    }

    // 2. Full-bleed top and bottom Palestinian Keffiyeh + Crimson Chevron bands.
    let draw_keffiyeh_banner = |pixels: &mut [[u8; 4]], by0: u32, by1: u32| {
        let band_h = by1.saturating_sub(by0).max(1);
        let chevron_w = (band_h * 3).min(W / 4);
        let cell = 10u32;
        let half = (cell / 2) as i32;
        for y in by0..by1 {
            let row = (y * W) as usize;
            let ly = y - by0;
            let dy_mid = (ly as i32 - (band_h as i32 / 2)).abs() as u32;
            let chev_edge = chevron_w.saturating_sub(dy_mid * 3);
            let is_top = ly == 0 || ly == 1;
            let is_bot = ly + 2 >= band_h;
            for x in 0..W {
                let at = row + x as usize;
                pixels[at] = over_pm(pixels[at], [0x0c, 0x0e, 0x11], 0.94);
                if x < chev_edge {
                    pixels[at] = over_pm(pixels[at], CRIMSON, 0.98);
                } else if is_bot {
                    pixels[at] = over_pm(pixels[at], EMERALD, 0.95);
                } else if is_top {
                    pixels[at] = over_pm(pixels[at], CHALK, 0.40);
                } else {
                    let gx = (x % cell) as i32 - half;
                    let gy = (ly % cell) as i32 - half;
                    let dist = gx.abs() + gy.abs();
                    if dist == half {
                        pixels[at] = over_pm(pixels[at], CHALK, 0.78);
                    } else if dist == 0 {
                        pixels[at] = over_pm(pixels[at], EMERALD, 0.70);
                    }
                }
            }
        }
    };
    draw_keffiyeh_banner(&mut pixels, 0, BAND_H);
    draw_keffiyeh_banner(&mut pixels, H - BAND_H, H);

    // 3. Composite the centered Sumud telemetry & progress card cleanly onto the canvas.
    let card = raster(panel, Look::menu(1));
    let ox = W.saturating_sub(card.width) / 2;
    let oy = H.saturating_sub(card.height) / 2;
    for cy in 0..card.height.min(H.saturating_sub(oy)) {
        let dst_row = ((oy + cy) * W + ox) as usize;
        let src_row = (cy * card.width) as usize;
        for cx in 0..card.width.min(W.saturating_sub(ox)) {
            let src = card.pixels[src_row + cx as usize];
            if src[3] == 0 {
                continue;
            }
            let dst = pixels[dst_row + cx as usize];
            let inv = 255u32.saturating_sub(u32::from(src[3]));
            let blend_ch = |s: u8, d: u8| ((u32::from(s) * 255 + u32::from(d) * inv + 127) / 255).min(255) as u8;
            pixels[dst_row + cx as usize] = [
                blend_ch(src[0], dst[0]),
                blend_ch(src[1], dst[1]),
                blend_ch(src[2], dst[2]),
                255,
            ];
        }
    }

    Picture { width: W, height: H, shadow: 0, pixels }
}

/// The panel to draw at `place`: its number, its picture and the look it
/// was drawn with (`look_of` gives it, or none if the panel does not fit),
/// unless it is the one numbered `drawn`. Drawn outside the place's lock,
/// which [`show`] takes.
fn picture(place: Place, drawn: u64, look_of: impl FnOnce(&Panel) -> Option<Look>) -> Option<(u64, Picture, Look)> {
    let (number, panel) = {
        let panel = SLOTS[place as usize].panel.lock().unwrap_or_else(|e| e.into_inner());
        let (number, panel) = panel.as_ref()?;
        if *number == drawn {
            return None;
        }
        (*number, panel.clone())
    };
    if place == Place::Splash {
        return Some((number, raster_fullscreen_splash(&panel), Look::menu(1)));
    }
    let look = look_of(&panel)?;
    Some((number, raster(&panel, look), look))
}

pub(crate) use copy::record;
use copy::{CornerOutput, Prepared, prepare_corner};

/// GPU-blended translucent overlay panels (D3D12): each changed panel is
/// rasterized once on CPU into a premultiplied RGBA8 staging buffer, copied
/// once into a default-heap texture on first draw, and blended over the
/// back buffer via `crate::planes::record_rect`.
mod copy {
    use std::sync::{Arc, Mutex};

    use windows::Win32::Graphics::Direct3D12::*;
    use windows::Win32::Graphics::Dxgi::Common::*;

    use super::{Look, PLACES, Panel, Picture, Place, SLOTS, encode_rgba8, perf, picture, raster, scale, size};

    struct Drawn {
        output: (u32, u32, i32),
        panel: Option<Prepared>,
        number: u64,
    }

    pub(super) type CornerOutput = (u32, u32, DXGI_FORMAT);

    struct PreparedInner {
        texture: ID3D12Resource,
        /// Tracks whether `texture` has already been transitioned to `PIXEL_SHADER_RESOURCE`.
        in_psr: Arc<std::sync::atomic::AtomicBool>,
        /// Staged upload buffer + footprint, consumed on the first draw of this redraw.
        upload: Mutex<Option<(ID3D12Resource, D3D12_PLACED_SUBRESOURCE_FOOTPRINT)>>,
        width: u32,
        height: u32,
        inset: u32,
        shadow: u32,
    }

    // SAFETY: D3D12 resources are free-threaded.
    unsafe impl Send for PreparedInner {}
    // SAFETY: as above.
    unsafe impl Sync for PreparedInner {}

    /// 2-slot reusable GPU texture ring per overlay place so 4 Hz HUD redraws
    /// reuse two persistent textures instead of allocating thousands of
    /// default-heap resources in vkd3d-proton over a session.
    struct TexRing {
        slots: [Option<(ID3D12Resource, Arc<std::sync::atomic::AtomicBool>, u32, u32)>; 2],
        next: usize,
    }

    // SAFETY: D3D12 resources are free-threaded.
    unsafe impl Send for TexRing {}

    static TEX_RINGS: [Mutex<TexRing>; 4] = [const {
        Mutex::new(TexRing { slots: [None, None], next: 0 })
    }; 4];

    #[derive(Clone)]
    pub(super) struct Prepared(Arc<PreparedInner>);

    /// Between the corner card's visible edge and the output's edges, before scaling.
    const CORNER_INSET: u32 = 16;

    fn corner_scale(back_height: u32) -> f32 {
        const AT_96_DPI: f32 = 0.75;
        let (dpi, client_height) = crate::host::shown_dpi().unwrap_or((96, back_height));
        let stretch = if client_height > 0 { back_height as f32 / client_height as f32 } else { 1.0 };
        ((dpi as f32 / 96.0 * AT_96_DPI * stretch * 8.0).round() / 8.0).clamp(0.5, 4.0)
    }

    static DRAWN: [Mutex<Option<Drawn>>; 4] = [const { Mutex::new(None) }; 4];

    fn supported_format(format: DXGI_FORMAT) -> bool {
        matches!(
            format,
            DXGI_FORMAT_R8G8B8A8_UNORM
                | DXGI_FORMAT_B8G8R8A8_UNORM
                | DXGI_FORMAT_R10G10B10A2_UNORM
                | DXGI_FORMAT_R16G16B16A16_FLOAT
        )
    }

    fn corner_look(panel: &Panel, width: u32, height: u32) -> Option<Look> {
        let look = Look::corner(corner_scale(height));
        let (w, h) = size(panel, &look);
        (look.px(w + 2 * CORNER_INSET) <= width && look.px(h + 2 * CORNER_INSET) <= height).then_some(look)
    }

    fn acquire_texture(
        host: &crate::host::Host,
        place: Place,
        width: u32,
        height: u32,
    ) -> Option<(ID3D12Resource, Arc<std::sync::atomic::AtomicBool>)> {
        let mut ring = TEX_RINGS[place as usize].lock().unwrap_or_else(|e| e.into_inner());
        let idx = ring.next;
        ring.next ^= 1;
        if let Some((tex, in_psr, w, h)) = &ring.slots[idx]
            && *w == width
            && *h == height
        {
            return Some((tex.clone(), Arc::clone(in_psr)));
        }
        let heap = D3D12_HEAP_PROPERTIES {
            Type: D3D12_HEAP_TYPE_DEFAULT,
            ..Default::default()
        };
        let desc = D3D12_RESOURCE_DESC {
            Dimension: D3D12_RESOURCE_DIMENSION_TEXTURE2D,
            Width: u64::from(width),
            Height: height,
            DepthOrArraySize: 1,
            MipLevels: 1,
            Format: DXGI_FORMAT_R8G8B8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Layout: D3D12_TEXTURE_LAYOUT_UNKNOWN,
            Flags: D3D12_RESOURCE_FLAG_NONE,
            ..Default::default()
        };
        let mut texture: Option<ID3D12Resource> = None;
        // SAFETY: plain default-heap 2D texture creation.
        let ok = unsafe {
            host.device.CreateCommittedResource(
                &heap,
                D3D12_HEAP_FLAG_NONE,
                &desc,
                D3D12_RESOURCE_STATE_COPY_DEST,
                None,
                &mut texture,
            )
        };
        let texture = ok.ok().and(texture)?;
        let in_psr = Arc::new(std::sync::atomic::AtomicBool::new(false));
        ring.slots[idx] = Some((texture.clone(), Arc::clone(&in_psr), width, height));
        Some((texture, in_psr))
    }

    fn prepare(host: &crate::host::Host, place: Place, picture: &Picture, inset: u32) -> Option<Prepared> {
        let pitch = (u64::from(picture.width) * 4).next_multiple_of(u64::from(D3D12_TEXTURE_DATA_PITCH_ALIGNMENT));
        let (buffer, data) = host.upload_buffer(crate::hostmem::Pool::Upload, pitch * u64::from(picture.height))?;
        let footprint = D3D12_PLACED_SUBRESOURCE_FOOTPRINT {
            Offset: 0,
            Footprint: D3D12_SUBRESOURCE_FOOTPRINT {
                Format: DXGI_FORMAT_R8G8B8A8_UNORM,
                Width: picture.width,
                Height: picture.height,
                Depth: 1,
                RowPitch: pitch as u32,
            },
        };
        // SAFETY: the mapped upload buffer holds `pitch * height` writable bytes.
        unsafe { encode_rgba8(picture, data, pitch as usize) };
        let (texture, in_psr) = acquire_texture(host, place, picture.width, picture.height)?;
        Some(Prepared(Arc::new(PreparedInner {
            texture,
            in_psr,
            upload: Mutex::new(Some((buffer, footprint))),
            width: picture.width,
            height: picture.height,
            inset,
            shadow: picture.shadow,
        })))
    }

    pub(super) fn prepare_corner(panel: &Panel, (width, height, format): CornerOutput) -> Option<Prepared> {
        if !supported_format(format) {
            return None;
        }
        let host = crate::host::host()?;
        let look = corner_look(panel, width, height)?;
        let picture = raster(panel, look);
        prepare(host, Place::Corner, &picture, look.px(CORNER_INSET))
    }

    /// Records into `list` the alpha-blended draws of the panels shown over
    /// `back` (in `RENDER_TARGET` state, `width` x `height` of `format`),
    /// drawing a panel first if it changed. Returns the resources kept alive
    /// until the list finishes; `None` if nothing was recorded.
    pub(crate) fn record(
        host: &crate::host::Host,
        list: &ID3D12GraphicsCommandList,
        back: &ID3D12Resource,
        format: DXGI_FORMAT,
        width: u32,
        height: u32,
    ) -> Option<Vec<ID3D12Resource>> {
        if !supported_format(format) {
            return None;
        }
        let mut kept = Vec::new();
        for &place in &PLACES {
            if SLOTS[place as usize].shown.load(std::sync::atomic::Ordering::Acquire) {
                record_one(host, list, back, format, width, height, place, &mut kept);
            }
        }
        (!kept.is_empty()).then_some(kept)
    }

    #[allow(clippy::too_many_arguments)]
    fn record_one(
        host: &crate::host::Host,
        list: &ID3D12GraphicsCommandList,
        back: &ID3D12Resource,
        format: DXGI_FORMAT,
        width: u32,
        height: u32,
        place: Place,
        kept: &mut Vec<ID3D12Resource>,
    ) {
        if place == Place::Corner && perf::off_present() {
            if let Some(ready) = perf::drawn((width, height, format)) {
                record_prepared(host, list, back, format, width, height, place, &ready, kept);
            }
            return;
        }
        let mut drawn = DRAWN[place as usize].lock().unwrap_or_else(|e| e.into_inner());
        let output = (width, height, format.0);
        if drawn.as_ref().is_some_and(|d| d.output != output) {
            *drawn = None;
        }
        let d = drawn.get_or_insert_with(|| Drawn { output, panel: None, number: 0 });
        let look_of = |panel: &Panel| match place {
            Place::Middle | Place::Splash => {
                let s = scale(panel, width, height);
                (s > 0).then(|| Look::menu(s))
            }
            Place::Corner | Place::Top => corner_look(panel, width, height),
        };
        if let Some((number, picture, look)) = picture(place, d.number, look_of) {
            let inset = if matches!(place, Place::Middle | Place::Splash) { 0 } else { look.px(CORNER_INSET) };
            d.panel = prepare(host, place, &picture, inset);
            if d.panel.is_some() {
                d.number = number;
            }
        }
        if let Some(panel) = d.panel.as_ref() {
            record_prepared(host, list, back, format, width, height, place, panel, kept);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn record_prepared(
        host: &crate::host::Host,
        list: &ID3D12GraphicsCommandList,
        back: &ID3D12Resource,
        format: DXGI_FORMAT,
        width: u32,
        height: u32,
        place: Place,
        panel: &Prepared,
        kept: &mut Vec<ID3D12Resource>,
    ) {
        let inner = &panel.0;
        if place != Place::Splash && (inner.width > width || inner.height > height) {
            return;
        }
        // Upload once on the first frame after rasterization, then transition to SRV.
        let staged = inner.upload.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some((buffer, footprint)) = staged {
            let was_psr = inner.in_psr.load(std::sync::atomic::Ordering::Acquire);
            let make_barrier = |before, after| D3D12_RESOURCE_BARRIER {
                Type: D3D12_RESOURCE_BARRIER_TYPE_TRANSITION,
                Flags: D3D12_RESOURCE_BARRIER_FLAG_NONE,
                Anonymous: D3D12_RESOURCE_BARRIER_0 {
                    Transition: std::mem::ManuallyDrop::new(D3D12_RESOURCE_TRANSITION_BARRIER {
                        // SAFETY: borrowed pointer live through ResourceBarrier.
                        pResource: unsafe { std::mem::transmute_copy(&inner.texture) },
                        Subresource: D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,
                        StateBefore: before,
                        StateAfter: after,
                    }),
                },
            };
            let from = D3D12_TEXTURE_COPY_LOCATION {
                // SAFETY: borrowed pointer kept alive by `kept` until the list runs.
                pResource: unsafe { std::mem::transmute_copy(&buffer) },
                Type: D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 { PlacedFootprint: footprint },
            };
            let to = D3D12_TEXTURE_COPY_LOCATION {
                // SAFETY: borrowed pointer kept alive by `kept` until the list runs.
                pResource: unsafe { std::mem::transmute_copy(&inner.texture) },
                Type: D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 { SubresourceIndex: 0 },
            };
            // SAFETY: open command list; reused textures transition PSR -> COPY_DEST -> PSR.
            unsafe {
                if was_psr {
                    list.ResourceBarrier(&[make_barrier(
                        D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
                        D3D12_RESOURCE_STATE_COPY_DEST,
                    )]);
                }
                list.CopyTextureRegion(&to, 0, 0, 0, &from, None);
                list.ResourceBarrier(&[make_barrier(
                    D3D12_RESOURCE_STATE_COPY_DEST,
                    D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
                )]);
            }
            inner.in_psr.store(true, std::sync::atomic::Ordering::Release);
            kept.push(buffer);
        }
        let rect = if place == Place::Splash {
            [0.0, 0.0, width as f32, height as f32]
        } else {
            let (x, y) = match place {
                Place::Middle | Place::Splash => ((width - inner.width) / 2, (height - inner.height) / 2),
                Place::Corner => {
                    let near = inner.inset.saturating_sub(inner.shadow);
                    let far_x = width.saturating_sub(inner.width + near);
                    let far_y = height.saturating_sub(inner.height + near);
                    match super::corner() {
                        1 => (far_x, near),
                        2 => (near, far_y),
                        3 => (far_x, far_y),
                        _ => (near, near),
                    }
                }
                Place::Top => ((width - inner.width) / 2, inner.inset.saturating_sub(inner.shadow)),
            };
            [x as f32, y as f32, inner.width as f32, inner.height as f32]
        };
        if crate::planes::record_rect(
            host,
            list,
            back,
            [width, height],
            format,
            &inner.texture,
            DXGI_FORMAT_R8G8B8A8_UNORM,
            true,
            rect,
        ) {
            kept.push(inner.texture.clone());
        }
    }
}

#[cfg(test)]
mod theme_tests {
    use super::*;

    #[test]
    fn overlay_palette_parses_presets_and_token_overrides() {
        assert_eq!(OverlayPalette::parse("sumud"), OverlayPalette::SUMUD);
        assert_eq!(OverlayPalette::parse("fefp"), OverlayPalette::SUMUD);
        assert_eq!(OverlayPalette::parse("ember"), OverlayPalette::EMBER);
        assert_eq!(OverlayPalette::parse("paper"), OverlayPalette::PAPER);
        assert_eq!(OverlayPalette::parse("ink"), OverlayPalette::INK);
        assert_eq!(OverlayPalette::parse("unknown"), OverlayPalette::SUMUD);

        let custom = OverlayPalette::parse("obsidian;accent=#ff5500;bg=#101010;ok=#00ff88");
        assert_eq!(custom.bg, [0x10, 0x10, 0x10]);
        assert_eq!(custom.accent, [0xff, 0x55, 0x00]);
        assert_eq!(custom.ok, [0x00, 0xff, 0x88]);
        assert_eq!(custom.fg, OverlayPalette::OBSIDIAN.fg);
    }

    #[test]
    fn raster_draws_rounded_translucent_card_with_premultiplied_rgba() {
        let panel = Panel {
            columns: 20,
            rows: vec![
                Row {
                    band: Band::Head,
                    spans: vec![
                        Span { column: 0, text: "60".into(), tone: Tone::Heading },
                        Span { column: 5, text: "fps".into(), tone: Tone::Dim },
                    ],
                },
                Row { band: Band::Rule, spans: Vec::new() },
                Row {
                    band: Band::Plain,
                    spans: vec![Span { column: 0, text: "Latency".into(), tone: Tone::Text }],
                },
            ],
        };
        let pic = raster(&panel, Look::corner(1.0));
        assert!(pic.shadow > 0);
        // Outer top-left pixel outside the shadow/card must be fully transparent.
        assert_eq!(pic.pixels[0][3], 0);
        // Center of card should have translucent alpha (~0.85 * 255 = 217) or opaque text.
        let center = pic.pixels[(pic.height / 2 * pic.width + pic.width / 2) as usize];
        assert!(center[3] >= 200, "expected translucent card interior, got alpha {}", center[3]);
        // Every pixel must satisfy premultiplied alpha invariant (r, g, b <= a).
        for &[r, g, b, a] in &pic.pixels {
            assert!(r <= a && g <= a && b <= a, "non-premultiplied pixel [{r}, {g}, {b}, {a}]");
        }
    }

    #[test]
    fn keffiyeh_band_preserves_premultiplied_alpha() {
        let panel = Panel {
            columns: 44,
            rows: vec![
                Row { band: Band::Keffiyeh, spans: Vec::new() },
                Row {
                    band: Band::Head,
                    spans: vec![Span { column: 0, text: "FEFP".into(), tone: Tone::Heading }],
                },
                Row { band: Band::Keffiyeh, spans: Vec::new() },
            ],
        };
        let pic = raster(&panel, Look::menu(1));
        assert!(pic.width > 100 && pic.height > 40);
        for &[r, g, b, a] in &pic.pixels {
            assert!(r <= a && g <= a && b <= a, "non-premultiplied pixel [{r}, {g}, {b}, {a}]");
        }
    }

    #[test]
    fn fullscreen_splash_covers_opaque_canvas_and_keeps_premultiplied_alpha() {
        let panel = Panel {
            columns: 56,
            rows: vec![
                Row { band: Band::Keffiyeh, spans: Vec::new() },
                Row {
                    band: Band::Head,
                    spans: vec![Span { column: 0, text: "FEFP".into(), tone: Tone::Heading }],
                },
                Row { band: Band::Keffiyeh, spans: Vec::new() },
            ],
        };
        let pic = raster_fullscreen_splash(&panel);
        assert_eq!((pic.width, pic.height, pic.shadow), (960, 540, 0));
        for &[r, g, b, a] in &pic.pixels {
            assert_eq!(a, 255, "fullscreen splash must be fully opaque");
            assert!(r <= a && g <= a && b <= a);
        }
    }
}
