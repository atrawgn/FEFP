import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open } from '@tauri-apps/plugin-dialog'
import {
  advancedEngineFields,
  allowsNative,
  renderDimensions,
  advancedGroup,
  advancedGroups,
  advancedOverrideFields,
  autoCenterOptions,
  friendlyDescriptions,
  gameTabLaunchFields,
  dualsenseFields,
  gameTabPathKeys,
  graphicsTabFields,
  icons,
  isBinarySwitchDef,
  keybindGroups,
  launchFields,
  linuxLaunchFields,
  pathFields,
  postfxFields,
  worldFields,
  promptStyleOptions,
  runtimeHighlights,
  segmentedTitleControls,
  settingsTabs,
  sprintModeOptions,
  upscalingTabFields,
  type LaunchFieldMeta,
  type SegmentedOption,
} from './controls'
import { getLanguage, LAUNCHER_LANGUAGES, setLanguage, t } from './i18n'
import {
  applyThemeToDocument,
  buildThemeForPreset,
  contrastInkForHex,
  CORE_TOKEN_KEYS,
  detectActivePreset,
  formatCssTokensSnippet,
  getPreset,
  hasCustomTokenOverrides,
  isValidHex,
  normalizeHex,
  PALETTE_PRESETS,
  resolveEffectiveTokens,
  THEME_TOKENS,
} from './palette'
import type {
  AutoCenterMode,
  Bindings,
  BindingsPayload,
  Bootstrap,
  Config,
  Definition,
  Hardware,
  LaunchOptions,
  LiveTelemetry,
  LogFilter,
  LogLine,
  Package,
  PathCheckState,
  Paths,
  PresetId,
  ProcessKind,
  ProcessStatus,
  PromptStyle,
  ProtonInstall,
  RuntimeLog,
  RuntimeProgress,
  SaveSource,
  SetupCheck,
  SettingsTab,
  ShaderStats,
  SprintMode,
  StoredLogLine,
  Tab,
  UpdateInfo,
  UpdateProgress,
  Values,
} from './types'
import { backendText } from './backend-text'
import fefpIconUrl from './assets/fefp-icon.png'
import './theme.css'
import './style.css'
import './shell.css'
import './fefp-reborn.css'

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'Play', label: 'Play', icon: icons.play },
  { id: 'Setup', label: 'PC Setup', icon: icons.setup },
  { id: 'Settings', label: 'Settings', icon: icons.settings },
  { id: 'Runtimes', label: 'Runtimes', icon: icons.runtimes },
  { id: 'Console', label: 'Console', icon: icons.console },
]

const TITLE_CASE: Values = {
  default: 'Auto',
  borderless: 'Borderless',
  windowed: 'Windowed',
  dlss: 'DLSS',
  fsr: 'FSR',
  xess: 'XeSS',
  rcas: 'RCAS',
  cas: 'CAS',
  off: 'Off',
  on: 'On',
  boost: 'Boost',
  hardware: 'Hardware',
  native: 'Native / DLAA',
  quality: 'Quality',
  balanced: 'Balanced',
  performance: 'Performance',
  'ultra quality': 'Ultra Quality',
  'ultra performance': 'Ultra Performance',
  '2x': '2×',
  '3x': '3×',
  '4x': '4×',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra',
  full: 'Full',
  'top-left': 'Top-Left',
  'top-right': 'Top-Right',
  'bottom-left': 'Bottom-Left',
  'bottom-right': 'Bottom-Right',
}

const MAX_LOG_LINES = 8000
const app = document.querySelector<HTMLDivElement>('#app')!

/* Application State */
let boot: Bootstrap
let config: Config
let tab: Tab = 'Play'
let hardware: Hardware | undefined
let protons: ProtonInstall[] = []
let values: Values = {}
let definitions = new Map<string, Definition>()
let process: ProcessStatus | undefined
let starting = false
let stopping = false
let runtimeBusy = false
let runtimeLoading = false
let runtimeProgress: RuntimeProgress | undefined
let runtimeLogs: { ts: string; id: string; text: string }[] = []
const MAX_RUNTIME_LOGS = 2000
let updateInfo: UpdateInfo | undefined
let updateChecking = false
let updateInstalling = false
let updateProgress: UpdateProgress | undefined
let updateDismissed = false
let packages: Package[] = []
let runtimesChecked = false
let runtimeRequest = 0
let settingsRequest = 0
let configQueue: Promise<void> = Promise.resolve()
let settingsQueue: Promise<void> = Promise.resolve()
let pendingSettingWrites: Values = {}
let settingFlushTimer: number | undefined
let savingCount = 0
let saveFlashText = ''
let saveFlashTimer: number | undefined
let ready = false
let pathStates: Record<keyof Paths, PathCheckState> = {
  gameDir: { state: 'missing', detail: 'Checking…' },
  larpExe: { state: 'missing', detail: 'Checking…' },
  dataDir: { state: 'missing', detail: 'Checking…' },
  cacheDir: { state: 'missing', detail: 'Checking…' },
  bindings: { state: 'optional', detail: 'Optional' },
  shaderReplace: { state: 'optional', detail: 'Auto' },
  protonPath: { state: 'optional', detail: 'Auto' },
  winePrefix: { state: 'optional', detail: 'Auto' },
}
type NoticeAction = { label: string; action: string; primary?: boolean }
let notice: { text: string; error: boolean; actions?: NoticeAction[] } | undefined
let logLines: StoredLogLine[] = []
let logFilter: LogFilter = 'all'
let autoScroll = true
let search = ''
let settingsTab: SettingsTab = 'graphics'
let untestedOpen = false
let paletteOpen = false
let tokensOpen = false
let colorSaveTimer: number | undefined
let copyFeedbackTimer: number | undefined
let bindingsState: Bindings | undefined
let bindingsPath = ''
let bindingsExists = false
let bindingsLoading = false
let bindingsError: string | undefined
let bindingsSaveTimer: number | undefined
let capturingBind: { action: string; index: number | null } | null = null
let lookKeysOpen = false

let telemetry: LiveTelemetry = { startedAt: null, fps: null, frameMs: null }
let shaderStats: ShaderStats = { translated: null, total: null, cached: null, pipelines: null }
let shaderPipelineSum = 0

/* ============================================================================
 * Utilities
 * ============================================================================ */

function el<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null
}

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]!)
}

function tx(source: string, ...args: (string | number)[]): string {
  return esc(t(source, ...args))
}

function baseName(path: string): string {
  const clean = path.replace(/[\\/]+$/, '')
  return clean.split(/[\\/]/).pop() || clean
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return t('{0} GiB', (bytes / 1024 ** 3).toFixed(1).replace(/\.0$/, ''))
  if (bytes >= 1024 ** 2) return t('{0} MiB', (bytes / 1024 ** 2).toFixed(1).replace(/\.0$/, ''))
  if (bytes >= 1024) return t('{0} KiB', Math.round(bytes / 1024))
  return t('{0} B', bytes)
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
}

function formatTimestamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function compactGpuName(gpu: string | null | undefined): string {
  if (!gpu) return hardware ? t('No GPU reported') : t('Detecting…')
  return gpu
    .replace(/\bNVIDIA\s+GeForce\s+/i, '')
    .replace(/\bAMD\s+Radeon\s+/i, 'Radeon ')
    .replace(/\bIntel\(R\)\s+/i, 'Intel ')
    .replace(/\(TM\)|\(R\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function isNvidiaGpu(): boolean {
  return Boolean(hardware?.gpu && /nvidia|geforce|rtx|gtx/i.test(hardware.gpu))
}

function isAmdGpu(): boolean {
  return Boolean(hardware?.gpu && /amd|radeon|rx\s?\d|gfx1[012]/i.test(hardware.gpu))
}

function isIntelGpu(): boolean {
  return Boolean(hardware?.gpu && /\bintel\b|\barc\b/i.test(hardware.gpu))
}

function isLinuxHost(): boolean {
  return (
    hardware?.platform === 'linux' ||
    Boolean(hardware?.os && /linux|cachyos|arch|ubuntu|fedora|steamos|bazzite|nobara/i.test(hardware.os))
  )
}

function pathSep(): string {
  return isLinuxHost() ? '/' : '\\'
}

const NVIDIA_ONLY_FIELDS = new Set([
  'dlssPreset',
  'ray_reconstruction',
  'dlssInt8',
  'upscaler_sharpener',
  'useMfgUnlocker',
  'reflex',
  'mfgUnlocker',
])

const AMD_ONLY_FIELDS = new Set(['anti_lag', 'd4rLinearLighting'])

const D4R_OPTION_LABEL = 'D4R (DLSS)'

function upscalerOptions(): SegmentedOption[] {
  if (isAmdGpu()) {
    const base = segmentedTitleControls.upscaler.filter(o => o.value !== 'dlss')
    return isLinuxHost() ? [...base, { value: 'd4r', label: D4R_OPTION_LABEL }] : base
  }
  return segmentedTitleControls.upscaler
}

function frameGeneratorOptions(): SegmentedOption[] {
  if (isAmdGpu()) {
    if (isLinuxHost()) {
      return segmentedTitleControls.frame_generator.map(o =>
        o.value === 'dlss' ? { ...o, label: D4R_OPTION_LABEL } : o,
      )
    }
    return segmentedTitleControls.frame_generator.filter(o => o.value !== 'dlss')
  }
  return segmentedTitleControls.frame_generator
}

function frameGenerationOptions(): SegmentedOption[] {
  const gen = settingValue('frame_generator')
  const d4rInstalled = packages.some(p => p.id === 'd4r' && p.status !== 'Missing')
  const fsrOnly2x = gen === 'fsr' || (gen === 'default' && isAmdGpu() && !(isLinuxHost() && d4rInstalled))
  if (!fsrOnly2x) return segmentedTitleControls.frame_generation
  const reason = 'FSR Frame Generation supports 2× only.'
  return segmentedTitleControls.frame_generation.map(opt =>
    opt.value === '3x' || opt.value === '4x' ? { ...opt, disabled: true, title: reason } : opt,
  )
}

function larpRootDir(): string {
  return config.paths.larpExe.replace(/[\\/][^\\/]+$/, '')
}

function isBusyProcess(): boolean {
  return starting || !!process?.active
}

function settingValue(key: string): string {
  return pendingSettingWrites[key] ?? values[key] ?? 'default'
}

function isTitleModified(key: string): boolean {
  return settingValue(key) !== 'default'
}

function isLaunchModified(key: keyof LaunchOptions): boolean {
  return config.launch[key] !== boot.defaultLaunch[key]
}

function isFieldModified(key: string): boolean {
  if (key === 'resolution') return config.launch.resolution !== boot.defaultLaunch.resolution
  const def = definitions.get(key)
  if (def && !def.launchOnly) return isTitleModified(key)
  return isLaunchModified(key as keyof LaunchOptions)
}

function dlssFgStackState(): {
  checked: boolean
  dlssReady: boolean
  streamlineReady: boolean
  mfgReady: boolean
  missingIds: string[]
} {
  if (!runtimesChecked || packages.length === 0) {
    return { checked: false, dlssReady: false, streamlineReady: false, mfgReady: false, missingIds: [] }
  }
  const ok = (id: string) => {
    const p = packages.find(pkg => pkg.id === id)
    return !!p && p.status !== 'Missing'
  }
  const dlssReady = ok('dlss')
  const streamlineReady = ok('streamline')
  const mfgReady = ok('mfg')
  const missingIds: string[] = []
  if (!dlssReady) missingIds.push('dlss')
  if (!streamlineReady) missingIds.push('streamline')
  if (!mfgReady) missingIds.push('mfg')
  return { checked: true, dlssReady, streamlineReady, mfgReady, missingIds }
}

/** Contextual dimming rules inspired by Downhill Revived (`when` + `offHint`). */
function getFieldDimState(key: string): { disabled: boolean; offHint?: string } {
  const up = settingValue('upscaler')
  const fg = settingValue('frame_generation')
  const fgOff = fg === 'default' || fg === 'off'
  const gen = settingValue('frame_generator')

  if (key === 'upscaler_mode' || key === 'upscaler_sharpening') {
    if (up === 'off') return { disabled: true, offHint: t('Choose DLSS, FSR or XeSS to adjust this.') }
  }
  if (key === 'dlss_preset' || key === 'dlssPreset' || key === 'ray_reconstruction' || key === 'dlssInt8') {
    if (up === 'off' || up === 'fsr' || up === 'xess') {
      return { disabled: true, offHint: t('Only when Upscaler is set to DLSS or Auto.') }
    }
  }
  if (key === 'd4rLinearLighting') {
    if (up !== 'd4r') {
      return { disabled: true, offHint: t('Only when Upscaler is set to D4R (DLSS).') }
    }
  }
  if (key === 'upscaler_sharpener') {
    if (up === 'off' || up === 'fsr' || up === 'xess') {
      return { disabled: true, offHint: t('Only when Upscaler is set to DLSS or Auto (FSR/XeSS handle sharpening).') }
    }
    const sharp = settingValue('upscaler_sharpening')
    if (sharp === 'off') {
      return { disabled: true, offHint: t('Only when Upscaler Sharpening is on.') }
    }
  }
  if (key === 'frame_generator') {
    if (fgOff) return { disabled: true, offHint: t('Turn on Frame Generation above to choose DLSS, FSR, or XeSS.') }
  }
  if (key === 'useMfgUnlocker') {
    if (fgOff) return { disabled: true, offHint: t('Turn on Frame Generation above to use MFG-Unlocker.') }
    if (gen === 'fsr' || gen === 'xess') return { disabled: true, offHint: t('Only used with DLSS Frame Generation.') }
  }
  return { disabled: false }
}

/* ============================================================================
 * Notices & Instant Auto-Save Persistence
 * ============================================================================ */

function setNotice(text?: unknown, error = false, actions?: NoticeAction[]): void {
  notice = text === undefined || text === '' ? undefined : { text: String(text), error, actions }
  renderNotice()
}

function refineFailureNotice(raw: string): { text: string; actions: NoticeAction[] } {
  // Refine the backend's diagnosis, never a code embedded in a panic or quoted game output.
  // In particular, 0xC0000409 alone says nothing about VRAM (#216).
  const isPagefileOom = /^Windows ran out of virtual memory \/ pagefile/i.test(raw)
  const gpuCode = /^GPU (?:failure|Driver Reset \/ Device Removed) \(0x(887a000[567])\)/i.exec(raw)?.[1]
  const isVramOom = /^Out of VRAM\b/i.test(raw)
  if (/internal (?:VODKA|FEFP) error|0xc0000409/i.test(raw) && !isVramOom) {
    return { text: raw, actions: [{ label: 'Open Logs Folder', action: 'open-logs' }] }
  }
  const missingFixes = setupChecks.filter(isBulkSetupFix)
  const warnings = setupChecks.filter(c => (c.status === 'bad' || c.status === 'warn') && !c.fix)

  const actions: NoticeAction[] = []
  if (missingFixes.length > 0) {
    actions.push({ label: t('Apply missing fixes ({0})', missingFixes.length), action: 'setup-apply-all', primary: true })
    actions.push({ label: t('Open PC Setup'), action: 'notice-open-setup' })
  }

  if (isPagefileOom) {
    if (isLinuxHost()) {
      return {
        text: `Out of virtual memory (os error 1455 / OOM): Increase Linux swap/zram or vm.max_map_count and close heavy background apps.`,
        actions: [
          { label: 'Open PC Setup', action: 'notice-open-setup' },
          { label: 'Open Logs Folder', action: 'open-logs' },
        ],
      }
    }
    const pf = setupChecks.find(c => c.id === 'pagefile')
    if (pf?.fix) {
      return {
        text: t('Windows ran out of virtual memory (os error 1455). {0} Click below to set your pagefile to System Managed, then restart Windows.', backendText(pf.detail)),
        actions: [
          { label: 'Set Pagefile to System Managed', action: 'setup-pagefile', primary: true },
          { label: 'Open PC Setup', action: 'notice-open-setup' },
          { label: 'Open Logs Folder', action: 'open-logs' },
        ],
      }
    }
    const detail = pf?.status === 'warn'
      ? backendText(pf.detail)
      : t('Free up 20+ GB on your Windows drive (or add a pagefile on another SSD) and close browsers/heavy apps.')
    return {
      text: t('Windows ran out of virtual memory (os error 1455). Commit limit was exhausted. {0}', detail),
      actions: [
        { label: 'Open PC Setup', action: 'notice-open-setup' },
        { label: 'Open Logs Folder', action: 'open-logs' },
      ],
    }
  }

  if (gpuCode || isVramOom) {
    const prefix = gpuCode ? t('GPU failure (0x{0})', gpuCode.toUpperCase()) : t('Out of video memory')

    if (missingFixes.length > 0) {
      const names = missingFixes.map(c => t(c.title)).join(', ')
      return {
        text: t('{0}. Review these items in PC Setup and try again: {1}.', prefix, names),
        actions: [...actions, { label: t('Open Logs Folder'), action: 'open-logs' }],
      }
    }

    // All PC Setup fixes are already applied — only suggest settings not yet lowered.
    const tips: string[] = []
    const tex = String(settingValue('texture_detail') ?? 'default').toLowerCase()
    if (tex === 'default' || tex === 'full' || tex === '0') tips.push(t('lower Texture Detail (-1 or -2)'))
    const fg = String(settingValue('frame_generation') ?? 'off').toLowerCase()
    if (fg !== 'off' && fg !== 'default' && fg !== '0') tips.push(t('try Frame Generation Off'))
    const mode = String(settingValue('upscaler_mode') ?? '').toLowerCase()
    if (mode === 'native' || mode === 'ultra quality' || mode === 'quality') {
      tips.push(t('lower Upscaler Mode to Balanced or Performance'))
    }
    if (config.launch.console === 'series-x') {
      tips.push(t('try Series S profile to cut VRAM usage'))
    }
    if (warnings.length > 0) {
      tips.push(t('check {0} in PC Setup', warnings.map(w => t(w.title)).join(', ')))
    }
    tips.push(t('close browsers and overlays (Discord, GeForce Experience, RivaTuner)'))

    const nextStep = tips.length > 0 ? t('To reduce GPU memory pressure: {0}.', tips.join('; ')) : ''
    return {
      text: t('{0}. {1} If this continues, share your logs.', prefix, nextStep),
      actions: [
        { label: t('Open Graphics Settings'), action: 'notice-open-graphics', primary: true },
        { label: t('Open Logs Folder'), action: 'open-logs' },
      ],
    }
  }

  actions.push({ label: t('Open Logs Folder'), action: 'open-logs' })
  return { text: raw, actions }
}

function renderNotice(): void {
  const host = el('notice')
  if (!host) return
  if (!notice) {
    host.hidden = true
    return
  }
  host.hidden = false
  host.classList.toggle('error', notice.error)
  const actionsHtml = notice.actions?.length
    ? `<div class="notice-actions">${notice.actions
        .map(a => `<button type="button" class="btn sm${a.primary ? ' primary' : ''}" data-action="${esc(a.action)}"><span>${tx(a.label)}</span></button>`)
        .join('')}</div>`
    : ''
  host.innerHTML = `<div class="notice-body"><span>${esc(backendText(notice.text))}</span>${actionsHtml}</div>
    <button type="button" class="notice-close" data-action="dismiss-notice" aria-label="${tx('Dismiss notice')}">${icons.close}</button>`
}

function flashSaved(label: string): void {
  saveFlashText = label
  window.clearTimeout(saveFlashTimer)
  updateSyncPill()
  saveFlashTimer = window.setTimeout(() => {
    saveFlashText = ''
    updateSyncPill()
  }, 2400)
}

function updateSyncPill(): void {
  const pill = el('settings-sync-pill')
  if (!pill) return
  if (savingCount > 0) {
    pill.classList.add('is-busy')
    pill.innerHTML = `<span class="dot live"></span><span>${tx('Saving…')}</span>`
  } else if (saveFlashText) {
    pill.classList.remove('is-busy')
    pill.innerHTML = `<span class="dot ok"></span><span>${esc(saveFlashText)}</span>`
  } else {
    pill.classList.remove('is-busy')
    pill.innerHTML = `<span class="dot ok"></span><span>${tx('Auto-saved')}</span>`
  }
  pill.classList.toggle('is-flash', savingCount === 0 && !!saveFlashText)
  pill.title = t('Changes save automatically')
}

function saveConfig(flashLabel?: string): Promise<void> {
  const snapshot = structuredClone(config)
  savingCount++
  updateSyncPill()
  const write = configQueue.then(() => invoke<void>('save_config', { config: snapshot }))
  configQueue = write
    .then(() => {
      if (flashLabel) flashSaved(t('Saved · {0}', t(flashLabel)))
    })
    .catch(error => setNotice(error, true))
    .finally(() => {
      savingCount = Math.max(0, savingCount - 1)
      updateSyncPill()
    })
  return write
}

function flushSettingWrites(flashLabel?: string): Promise<void> {
  window.clearTimeout(settingFlushTimer)
  settingFlushTimer = undefined
  const batch = { ...pendingSettingWrites }
  const keys = Object.keys(batch)
  if (!keys.length) return settingsQueue
  pendingSettingWrites = {}

  if (!config.paths.dataDir) {
    setNotice(t('Configure Data Directory in Settings → Game & Paths to save settings.ini.'), true)
    return Promise.resolve()
  }

  savingCount++
  settingsRequest++
  updateSyncPill()
  const dataDir = config.paths.dataDir
  const write = settingsQueue.then(() => invoke<Values>('save_settings', { dataDir, changes: batch }))
  let failed = false
  settingsQueue = write
    .then(result => {
      values = result
      if (flashLabel) flashSaved(t('Saved · {0}', t(flashLabel)))
    })
    .catch(error => {
      failed = true
      setNotice(error, true)
    })
    .finally(() => {
      savingCount = Math.max(0, savingCount - 1)
      updateSyncPill()
      if (failed) void refreshSettings()
    })
  return settingsQueue
}

function saveTitleSetting(key: string, nextValue: string, label?: string, debounceMs = 0): void {
  if (nextValue === 'default') delete values[key]
  else values[key] = nextValue
  pendingSettingWrites[key] = nextValue

  // Clamp 3x/4x down to 2x when switching to FSR (2x-only).
  if (key === 'frame_generator' && nextValue === 'fsr') {
    const fg = settingValue('frame_generation')
    if (fg === '3x' || fg === '4x') {
      values.frame_generation = '2x'
      pendingSettingWrites.frame_generation = '2x'
    }
  }

  const readable = label ?? definitions.get(key)?.label ?? key
  const valLabel = key === 'upscaler' && nextValue === 'off' ? t('Game Default (TAAU)')
    : nextValue === 'default' ? t('Auto') : formatChoiceLabel(nextValue)
  const flashMsg = `${t(readable)}: ${t(valLabel)}`

  if (debounceMs > 0) {
    window.clearTimeout(settingFlushTimer)
    settingFlushTimer = window.setTimeout(() => {
      void flushSettingWrites(flashMsg)
    }, debounceMs)
  } else {
    void flushSettingWrites(flashMsg)
  }
}

function scheduleColorSave(): void {
  window.clearTimeout(colorSaveTimer)
  colorSaveTimer = window.setTimeout(() => {
    void saveConfig().catch(() => undefined)
  }, 220)
}

/* ============================================================================
 * Live Process Log Parsing (FPS & Shader Prep Counters)
 * ============================================================================ */

function resetLiveMetrics(kind: ProcessKind): void {
  telemetry = { startedAt: Date.now(), fps: null, frameMs: null }
  if (kind === 'shaders') {
    shaderStats = { translated: null, total: null, cached: null, pipelines: null }
    shaderPipelineSum = 0
  }
}

function ingestLogMetrics(line: LogLine): void {
  const text = line.text
  if (process?.active && process.kind === 'play') {
    const fpsMatch = text.match(/\b(\d+(?:\.\d+)?)\s*fps(?:,\s*(\d+(?:\.\d+)?)\s*ms\/frame)?/i)
    if (fpsMatch) {
      const fps = Number.parseFloat(fpsMatch[1])
      if (Number.isFinite(fps)) telemetry.fps = fps
      if (fpsMatch[2]) {
        const ms = Number.parseFloat(fpsMatch[2])
        if (Number.isFinite(ms)) telemetry.frameMs = ms
      }
      updateHeroLiveReadout()
      updateTopbarLiveChip()
    }
  }

  if (process?.active && process.kind === 'shaders') {
    let changed = false
    const prog = text.match(/PROGRESS\s+(\d+)\/(\d+)/i)
    if (prog) {
      shaderStats.translated = Number.parseInt(prog[1], 10)
      shaderStats.total = Number.parseInt(prog[2], 10)
      changed = true
    }
    const progs = text.match(/programs\s+(\d+)\s+translated\s+of\s+(\d+)/i)
    if (progs) {
      shaderStats.translated = Number.parseInt(progs[1], 10)
      shaderStats.total = Number.parseInt(progs[2], 10)
      changed = true
    }
    const cachedKv = text.match(/(?:cached|cache\s*hits?)[=:\s]+(\d+)/i)
    if (cachedKv) {
      shaderStats.cached = Number.parseInt(cachedKv[1], 10)
      changed = true
    } else {
      const dups = text.match(/containers\s+\d+\s+\((\d+)\s+duplicates?\s+skipped\)/i)
      if (dups) {
        shaderStats.cached = Number.parseInt(dups[1], 10)
        changed = true
      }
    }
    const pipeKv = text.match(/pipelines[=:\s]+(\d+)/i)
    if (pipeKv) {
      shaderStats.pipelines = Number.parseInt(pipeKv[1], 10)
      changed = true
    } else {
      const dxilPipe = text.match(/(\d+)\s+pipelines\b/i)
      if (dxilPipe) {
        shaderPipelineSum += Number.parseInt(dxilPipe[1], 10)
        shaderStats.pipelines = shaderPipelineSum
        changed = true
      }
    }
    if (changed) updateShaderDrawer()
  }
}

/* ============================================================================
 * Chrome, Navigation & Live Indicator Updates
 * ============================================================================ */

function getPageTitleHtml(): string {
  if (tab === 'Setup') return esc(t('PC Setup'))
  if (tab !== 'Play') return esc(t(tab))
  if (process?.active && process.kind === 'play') return tx('Playing')
  if (process?.active && process.kind === 'shaders') return esc(t('Prepare Shaders'))
  if (!ready) return tx('Set up FEFP')
  return esc(t('Ready to play'))
}

function getTopbarSubtitle(): string {
  switch (tab) {
    case 'Play':
      return ready
        ? (isLinuxHost()
            ? `FEFP v${boot?.appVersion ?? ''} · Linux / AMD · ${t('Changes save automatically')}`
            : t('Changes save automatically'))
        : t('Select the game folder and fefp.exe.')
    case 'Setup':
      return t('Check your PC for common problems.')
    case 'Settings':
      return t('Saves automatically. Restart the game to apply changes.')
    case 'Runtimes': {
      const verified = packages.filter(p => p.status === 'Verified').length
      return runtimesChecked
        ? t('{0} / {1} verified · SHA-256', verified, packages.length)
        : isNvidiaGpu()
          ? t('Signed runtimes & MFG-Unlocker')
          : 'AMD FidelityFX & SDL3'
    }
    case 'Console':
      return t('{0} lines captured', logLines.length.toLocaleString(getLanguage()))
  }
}

function updateTopbarLiveChip(): void {
  const chip = el('topbar-live-chip')
  if (!chip) return
  if (process?.active) {
    chip.hidden = false
    const label = el('topbar-live-label')
    if (label) {
      if (process.kind === 'play') {
        const elapsed = telemetry.startedAt ? formatDuration(Date.now() - telemetry.startedAt) : '00:00'
        const fpsPart = telemetry.fps != null ? ` · ${telemetry.fps.toFixed(0)} FPS` : ''
        label.textContent = t('Running {0}{1}', elapsed, fpsPart)
      } else if (process.kind === 'shaders') {
        const pct =
          process.done != null && process.total != null && process.total > 0
            ? ` ${Math.round((Math.min(process.done, process.total) / process.total) * 100)}%`
            : ''
        label.textContent = t('Shaders{0}', pct)
      } else {
        label.textContent = t('NV Profile…')
      }
    }
  } else if (runtimeBusy) {
    chip.hidden = false
    const label = el('topbar-live-label')
    if (label) label.textContent = runtimeProgress?.message ? t('Installing · {0}', backendText(runtimeProgress.message)) : t('Installing runtimes…')
  } else {
    chip.hidden = true
  }
}

function updatePaletteTrigger(): void {
  const active = detectActivePreset(config.theme)
  const custom = hasCustomTokenOverrides(config.theme)
  const preset = getPreset(active)
  const resolved = resolveEffectiveTokens(config.theme)
  const nameEl = el('palette-trigger-name')
  const swatchesEl = el('palette-trigger-swatches')
  if (nameEl) nameEl.textContent = custom ? t('{0} (Custom)', t(preset.name)) : t(preset.name)
  if (swatchesEl) {
    swatchesEl.innerHTML = [resolved.bg, resolved.surface, resolved.accent]
      .map(c => `<span class="swatch-dot" style="background:${c}"></span>`)
      .join('')
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('.theme-chip[data-preset]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.preset === active && !custom))
  }
}

function updateChrome(): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
    const selected = btn.dataset.tab === tab
    btn.setAttribute('aria-selected', String(selected))
    btn.tabIndex = selected ? 0 : -1
  }

  const runtimesBadge = el('nav-badge-runtimes')
  if (runtimesBadge) {
    const missing = packages.filter(p => p.status !== 'Verified').length
    if (!runtimesChecked || packages.length === 0 || missing === 0) {
      runtimesBadge.hidden = true
    } else {
      runtimesBadge.hidden = false
      runtimesBadge.textContent = String(missing)
    }
  }

  const consoleDot = el('nav-dot-console')
  if (consoleDot) consoleDot.hidden = !process?.active

  const statusDot = el('rail-status-dot')
  const statusText = el('rail-status-text')
  if (statusDot && statusText) {
    statusDot.className = 'dot'
    if (stopping) {
      statusDot.classList.add('warn')
      statusText.textContent = t('Stopping…')
    } else if (process?.active) {
      statusDot.classList.add('live')
      if (process.kind === 'play') {
        const elapsed = telemetry.startedAt ? formatDuration(Date.now() - telemetry.startedAt) : '00:00'
        statusText.textContent = t('Running · {0}', elapsed)
      } else if (process.kind === 'shaders') {
        const pct =
          process.done != null && process.total != null && process.total > 0
            ? ` · ${Math.round((Math.min(process.done, process.total) / process.total) * 100)}%`
            : ''
        statusText.textContent = t('Shaders{0}', pct)
      } else {
        statusText.textContent = t('NV Profile…')
      }
    } else if (starting) {
      statusDot.classList.add('live')
      statusText.textContent = t('Starting…')
    } else if (updateInstalling) {
      statusDot.classList.add('live')
      statusText.textContent = t('Updating…')
    } else if (runtimeBusy) {
      statusDot.classList.add('live')
      statusText.textContent = t('Installing…')
    } else if (process?.failed) {
      statusDot.classList.add('danger')
      statusText.textContent = t('Last run failed')
    } else if (ready) {
      statusDot.classList.add('ok')
      statusText.textContent = t('Ready to play')
    } else {
      statusDot.classList.add('warn')
      statusText.textContent = t('Setup required')
    }
  }

  const titleEl = el('topbar-title')
  const metaEl = el('topbar-meta')
  const pageHead = document.querySelector<HTMLElement>('.page-head')
  if (pageHead) pageHead.classList.toggle('is-hero-hidden', tab === 'Play' && ready)
  if (titleEl) titleEl.innerHTML = getPageTitleHtml()
  if (metaEl) metaEl.textContent = getTopbarSubtitle()
  updateFefpHeroDeck()
  updateTopbarLiveChip()
  updatePaletteTrigger()

  const isRunning = !!process?.active
  const launchLabel = isRunning
    ? stopping
      ? process?.kind === 'play' ? t('Stopping…') : t('Canceling…')
      : process?.kind === 'play' ? t('Stop') : t('Cancel')
    : starting
      ? t('Starting…')
      : t('Play')
  const launchDisabled = stopping || starting || runtimeBusy || updateInstalling || (!isRunning && !ready)
  const launchTitle = !isRunning && !ready ? t('Finish setup on the Play page first') : ''

  const quickLaunch = el<HTMLButtonElement>('topbar-launch')
  if (quickLaunch) {
    quickLaunch.hidden = tab === 'Play' && ready
    quickLaunch.innerHTML = `${isRunning ? icons.stop : icons.play}<span>${esc(launchLabel)}</span>`
    quickLaunch.classList.toggle('is-running', isRunning)
    quickLaunch.disabled = launchDisabled
    quickLaunch.title = launchTitle
  }

  const heroLaunch = el<HTMLButtonElement>('hero-launch-btn')
  if (heroLaunch) {
    heroLaunch.innerHTML = `${isRunning ? icons.stop : icons.play}<span>${esc(launchLabel)}</span>`
    heroLaunch.classList.toggle('is-running', isRunning)
    heroLaunch.disabled = launchDisabled
    heroLaunch.title = launchTitle
  }

  updateHeroButtons()
  updateShaderDrawer()
  updateSyncPill()
  drawUpdateUi()

  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-process]')) {
    btn.disabled = isBusyProcess() || runtimeBusy || updateInstalling || !config.paths.larpExe
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-runtime]')) {
    btn.disabled = isBusyProcess() || runtimeBusy || updateInstalling || btn.dataset.unavailable === 'true'
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-action="install-dlss-fg"]')) {
    btn.disabled = isBusyProcess() || runtimeBusy || updateInstalling || !config.paths.larpExe
  }
}

/* ============================================================================
 * Shared Control Renderers (Clean Flat Hairline Rows)
 * ============================================================================ */

function formatChoiceLabel(value: string): string {
  if (TITLE_CASE[value]) return t(TITLE_CASE[value])
  if (/^\d+x\d+$/.test(value)) return value.replace('x', '×')
  return t(value.charAt(0).toUpperCase() + value.slice(1))
}

function renderSegmentedHtml(
  kind: 'setting' | 'option',
  key: string,
  current: string,
  options: SegmentedOption[],
  disabled = false,
): string {
  const label = kind === 'setting' ? definitions.get(key)?.label : launchFields.find(f => f.key === key)?.label
  return `<div class="segmented" role="radiogroup" aria-label="${tx(label ?? key)}">${options
    .map(opt => {
      const pressed = opt.matches ? opt.matches.includes(current) : current === opt.value
      const isDisabled = disabled || Boolean(opt.disabled)
      const titleAttr = opt.title ? ` title="${tx(opt.title)}"` : ''
      return `<button type="button" class="seg-btn" data-seg-kind="${kind}" data-seg-key="${esc(key)}" data-seg-value="${esc(opt.value)}" aria-pressed="${pressed}"${titleAttr}${isDisabled ? ' disabled' : ''}>${esc(t(opt.label))}</button>`
    })
    .join('')}</div>`
}

function formatSliderReadout(
  key: string,
  val: string,
): { text: string; isDefault: boolean; index: number; min: number; max: number; pct: number } {
  if (key === 'upscaler_sharpening') {
    const steps = ['off', '0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8', '0.9', '1']
    if (val === 'default') return { text: t('Auto (0.2)'), isDefault: true, index: 2, min: 0, max: 10, pct: 20 }
    if (val === 'off') return { text: t('Off'), isDefault: false, index: 0, min: 0, max: 10, pct: 0 }
    const idx = Math.max(0, steps.indexOf(val))
    const numeric = Number.parseFloat(val)
    return {
      text: Number.isFinite(numeric) ? numeric.toFixed(1) : val,
      isDefault: false,
      index: idx,
      min: 0,
      max: 10,
      pct: (idx / 10) * 100,
    }
  }
  if (val === 'default') {
    return { text: t('Auto (2.40)'), isDefault: true, index: 15, min: 0, max: 30, pct: 50 }
  }
  const num = Number.parseInt(val, 10)
  const clamped = Number.isFinite(num) ? Math.min(30, Math.max(0, num)) : 15
  const gammaVal = (clamped * 0.0533 + 1.6).toFixed(2)
  return {
    text: `${clamped} · ${gammaVal}γ`,
    isDefault: false,
    index: clamped,
    min: 0,
    max: 30,
    pct: (clamped / 30) * 100,
  }
}

function defaultResolutionLabel(): string {
  return isSeriesS()
    ? t('Default ({0} · {1})', '1920×1080', 'Series S')
    : t('Default ({0} · {1})', '3840×2160', 'Series X')
}

function renderResolutionSelectHtml(id: string): string {
  const resDef = definitions.get('resolution')
  const choices = resDef?.choices ?? ['1280x720', '1600x900', '1920x1080', '2560x1440', '3840x2160']
  const current = config.launch.resolution
  const opts: [string, string][] = [
    ['default', defaultResolutionLabel()],
    ...choices.map(c => [c, formatChoiceLabel(c)] as [string, string]),
  ]
  return `
    <div class="select-wrap">
      <select id="${id}" class="select-native" data-option="resolution">
        ${opts.map(([v, l]) => `<option value="${esc(v)}"${current === v ? ' selected' : ''}>${tx(l)}</option>`).join('')}
      </select>
      <span class="select-chevron">${icons.chevron}</span>
    </div>`
}

function isSeriesS(): boolean {
  return config.launch.console === 'series-s'
}

function nativeAvailable(): boolean {
  return allowsNative(config.launch.console, config.launch.resolution, settingValue('upscaler'), isNvidiaGpu())
}

// Keep a saved Native preference when changing profile or resolution. Display
// the effective fallback without silently overwriting the player's INI.
function displayChoice(key: string): string {
  const value = settingValue(key)
  return key === 'upscaler_mode' && value === 'native' && !nativeAvailable() ? 'quality' : value
}

function choicesFor(key: string, choices: string[]): string[] {
  return key === 'upscaler_mode' && !nativeAvailable() ? choices.filter(c => c !== 'native') : choices
}

function renderUpscalerModeSelectHtml(id: string, disabled = false): string {
  const def = definitions.get('upscaler_mode')
  const choices = choicesFor('upscaler_mode', def?.choices ?? ['native', 'ultra quality', 'quality', 'balanced', 'performance', 'ultra performance'])
  const current = displayChoice('upscaler_mode')
  const { console: profile, resolution } = config.launch
  const backend = settingValue('upscaler')
  const opts = ['default', ...choices].map(mode => {
    const label = mode === 'default' ? t('Auto') : formatChoiceLabel(mode)
    const size = renderDimensions(profile, resolution, mode, backend, isNvidiaGpu())
    return [mode, size ? `${label} · \u2066${size}\u2069` : label]
  })
  return `
    <div class="select-wrap">
      <select id="${id}" class="select-native" data-setting="upscaler_mode"${disabled ? ' disabled' : ''}>
        ${opts.map(([v, l]) => `<option value="${esc(v)}"${current === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}
      </select>
      <span class="select-chevron">${icons.chevron}</span>
    </div>`
}

/* ============================================================================
 * PLAY VIEW (First-Run 2-Step Setup OR Ready Quick-Launch + Quick Graphics)
 * ============================================================================ */

// The Play/Stop button lives in the footer (updateChrome); the Play page only shows live stats.
function updateHeroButtons(): void {
  updateHeroLiveReadout()
}

function updateHeroLiveReadout(): void {
  const box = el('hero-telemetry')
  if (!box) return
  const show = !!process?.active && process.kind === 'play'
  box.hidden = !show
  if (!show) return

  const elapsedEl = el('telemetry-elapsed')
  const fpsEl = el('telemetry-fps')
  const msEl = el('telemetry-ms')
  if (elapsedEl) {
    elapsedEl.textContent = telemetry.startedAt ? formatDuration(Date.now() - telemetry.startedAt) : '00:00'
  }
  if (fpsEl) {
    fpsEl.innerHTML = telemetry.fps != null ? `${telemetry.fps.toFixed(1)}<small>FPS</small>` : '—'
  }
  if (msEl) {
    msEl.innerHTML = telemetry.frameMs != null ? `${telemetry.frameMs.toFixed(1)}<small>${tx('ms')}</small>` : '—'
  }
}

function updateShaderDrawer(): void {
  const drawer = el('shader-drawer')
  if (!drawer) return
  const show = !!process?.active && process.kind === 'shaders'
  drawer.hidden = !show
  if (!show || !process) return

  const msgEl = el('shader-msg')
  const pctEl = el('shader-pct')
  const track = el('shader-track')
  const fill = el('shader-fill')
  const cTrans = el('shader-c-translated')
  const cCached = el('shader-c-cached')
  const cPipes = el('shader-c-pipelines')
  const cElapsed = el('shader-c-elapsed')
  const cancelBtn = el<HTMLButtonElement>('shader-cancel')

  const done = process.done ?? shaderStats.translated
  const total = process.total ?? shaderStats.total
  const hasDeterminate = done != null && total != null && total > 0
  const pct = hasDeterminate ? Math.min(100, Math.round((Math.min(done, total) / total) * 100)) : null

  if (msgEl) {
    if (hasDeterminate) {
      msgEl.textContent = t('Translating shaders · {0} / {1}', done.toLocaleString(getLanguage()), total.toLocaleString(getLanguage()))
    } else if (!process.message || /^preparing shaders$/i.test(process.message.trim()) || /^starting/i.test(process.message.trim())) {
      msgEl.textContent = t('Scanning game shader archives (~1–2 min on first pass)…')
    } else {
      msgEl.textContent = backendText(process.message)
    }
  }
  if (cancelBtn) cancelBtn.disabled = stopping

  if (pctEl) pctEl.textContent = pct != null ? `${pct}%` : '…'
  if (track && fill) {
    track.classList.toggle('indeterminate', !hasDeterminate)
    fill.style.width = pct != null ? `${pct}%` : '34%'
  }

  if (cTrans) {
    cTrans.textContent =
      done != null && total != null ? `${done.toLocaleString(getLanguage())} / ${total.toLocaleString(getLanguage())}` : done != null ? done.toLocaleString(getLanguage()) : '—'
  }
  if (cCached) cCached.textContent = shaderStats.cached != null ? shaderStats.cached.toLocaleString(getLanguage()) : '—'
  if (cPipes) cPipes.textContent = shaderStats.pipelines != null ? shaderStats.pipelines.toLocaleString(getLanguage()) : '—'
  if (cElapsed) {
    cElapsed.textContent = telemetry.startedAt ? formatDuration(Date.now() - telemetry.startedAt) : '00:00'
  }
}

function renderFirstRunSetup(): string {
  const step1Done = pathStates.gameDir.state === 'ok'
  const step2Done = pathStates.larpExe.state === 'ok'
  const extraIssue =
    pathStates.dataDir.state !== 'ok'
      ? t('Data directory: {0}', backendText(pathStates.dataDir.detail))
      : pathStates.cacheDir.state !== 'ok'
        ? t('Cache directory: {0}', backendText(pathStates.cacheDir.detail))
        : ''

  return `
    <section class="onboarding-card" aria-label="${tx('First-time setup')}">
      <ol class="setup-steps">
        <li class="setup-step ${step1Done ? 'done' : 'now'}">
          <span class="step-num">${step1Done ? icons.check : '1'}</span>
          <div class="step-copy">
            <strong>${tx('Choose your game folder')}</strong>
            <small class="${pathStates.gameDir.state === 'error' ? 'bad' : ''}">${esc(
              step1Done ? config.paths.gameDir : pathStates.gameDir.state === 'error' ? backendText(pathStates.gameDir.detail) : t('Folder containing game_scarlett_master.exe'),
            )}</small>
          </div>
          <button type="button" class="btn ${step1Done ? 'sm' : 'primary sm'}" data-pick="gameDir">
            ${icons.folder}<span>${step1Done ? t('Change') : t('Choose Folder')}</span>
          </button>
        </li>
        <li class="setup-step ${step2Done ? 'done' : step1Done ? 'now' : ''}">
          <span class="step-num">${step2Done ? icons.check : '2'}</span>
          <div class="step-copy">
            <strong>${tx('Locate fefp.exe')}</strong>
            <small class="${pathStates.larpExe.state === 'error' ? 'bad' : ''}">${esc(
              step2Done ? config.paths.larpExe : pathStates.larpExe.state === 'error' ? backendText(pathStates.larpExe.detail) : t('Found automatically when placed beside the launcher'),
            )}</small>
          </div>
          <button type="button" class="btn ${step2Done ? 'sm' : step1Done ? 'primary sm' : 'sm'}" data-pick="larpExe">
            ${icons.folder}<span>${step2Done ? t('Change') : t('Browse')}</span>
          </button>
        </li>
      </ol>
      ${
        extraIssue
          ? `<div class="setup-extra-issue">
              <span class="dot warn"></span>
              <span>${esc(extraIssue)}</span>
              <button type="button" class="link-btn" data-jump-settings="game">${tx('Fix in Game & Paths')}</button>
            </div>`
          : ''
      }
    </section>`
}

function renderMfgBannerOnPlay(): string {
  if (!isNvidiaGpu()) return ''
  const stack = dlssFgStackState()
  const fgVal = settingValue('frame_generation')
  const fgActive = fgVal !== 'default' && fgVal !== 'off'
  const genVal = settingValue('frame_generator')
  const usingDlssFg = fgActive && genVal !== 'fsr' && genVal !== 'xess'

  if (!stack.checked) return ''

  if (stack.streamlineReady && stack.mfgReady) {
    const enabled = config.launch.useMfgUnlocker
    return `
      <div class="mfg-inline-bar">
        <div class="mfg-inline-info">
          <span class="dot ${enabled ? 'ok' : 'hollow'}"></span>
          <span>
            <strong>MFG-Unlocker v1.7.3</strong>
            <span class="mfg-inline-sub">${
              enabled
                ? usingDlssFg
                  ? t('Active · DLSS Frame Gen unlocked for RTX 20/30/40')
                  : t('Ready · unlocks DLSS Frame Gen (2×–4×) on RTX 20/30/40')
                : t('Installed but turned off')
            }</span>
          </span>
        </div>
        <div class="mfg-inline-actions">
          ${
            !usingDlssFg
              ? `<button type="button" class="btn sm" data-action="apply-best-preset">${tx('Enable DLSS FG 2×')}</button>`
              : ''
          }
          <label class="switch" title="${tx('Toggle built-in MFG-Unlocker')}">
            <input type="checkbox" data-option="useMfgUnlocker"${enabled ? ' checked' : ''}>
            <span class="switch-track"></span>
          </label>
        </div>
      </div>`
  }

  return `
    <div class="mfg-inline-bar is-missing">
      <div class="mfg-inline-info">
        <span class="dot warn"></span>
        <span>
          <strong>${tx('Unlock Native DLSS Frame Generation')}</strong>
          <span class="mfg-inline-sub">${tx('Install Streamline + built-in MFG-Unlocker (RTX 20/30/40) — much cleaner than FSR FG.')}</span>
        </span>
      </div>
      <div class="mfg-inline-actions">
        <button type="button" class="btn sm primary" data-action="install-dlss-fg">
          ${icons.download}<span>${tx('Install & Unlock')}</span>
        </button>
      </div>
    </div>`
}

function renderFsrBannerOnPlay(): string {
  if (!isAmdGpu() || !runtimesChecked) return ''
  const fsrPkg = packages.find(pkg => pkg.id === 'fsr')
  const fsrReady = Boolean(fsrPkg && fsrPkg.status !== 'Missing')
  const upVal = settingValue('upscaler')
  const fgVal = settingValue('frame_generation')
  const fgActive = fgVal !== 'default' && fgVal !== 'off'
  const usingFsr = (upVal === 'fsr' || upVal === 'default') && fgActive
  const unavailable = !config.paths.larpExe
  const disabled = unavailable || runtimeBusy || isBusyProcess() || updateInstalling

  if (fsrReady) {
    const fsr4 = config.launch.fsr4Upgrade
    return `
      <div class="mfg-inline-bar">
        <div class="mfg-inline-info">
          <span class="dot ${fsr4 ? 'ok' : 'hollow'}"></span>
          <span>
            <strong>AMD FidelityFX FSR 4 + RADV</strong>
            <span class="mfg-inline-sub">${
              isLinuxHost()
                ? fsr4
                  ? usingFsr
                    ? 'PROTON_FSR4_UPGRADE active · FSR 4 + 2× Frame Gen ready'
                    : 'PROTON_FSR4_UPGRADE enabled · RDNA 4 native Wave32 & FSR 4 ready'
                  : 'FSR 3.1 active (toggle right to enable PROTON_FSR4_UPGRADE)'
                : 'Verified AMD FidelityFX DLLs ready'
            }</span>
          </span>
        </div>
        <div class="mfg-inline-actions">
          ${
            !usingFsr
              ? `<button type="button" class="btn sm" data-action="apply-best-preset">Enable FSR 4 + 2× FG</button>`
              : ''
          }
          ${
            isLinuxHost()
              ? `<label class="switch" title="Toggle PROTON_FSR4_UPGRADE=1">
                  <input type="checkbox" data-option="fsr4Upgrade"${fsr4 ? ' checked' : ''}>
                  <span class="switch-track"></span>
                </label>`
              : ''
          }
        </div>
      </div>`
  }

  return `
    <div class="mfg-inline-bar is-missing">
      <div class="mfg-inline-info">
        <span class="dot warn"></span>
        <span>
          <strong>AMD FidelityFX FSR 4 Runtime</strong>
          <span class="mfg-inline-sub">Install verified AMD FidelityFX DX12 DLLs for FSR 4 upscaling and 2× Frame Generation.</span>
        </span>
      </div>
      <div class="mfg-inline-actions">
        <button type="button" class="btn sm primary" data-runtime="fsr" data-unavailable="${unavailable}"${disabled ? ' disabled' : ''}>
          ${icons.download}<span>Install FSR</span>
        </button>
      </div>
    </div>`
}

function renderXessBannerOnPlay(): string {
  if (!runtimesChecked) return ''
  const up = settingValue('upscaler')
  const fg = settingValue('frame_generation')
  const fgActive = fg !== 'default' && fg !== 'off'
  const gen = settingValue('frame_generator')
  const wantsXess = up === 'xess' || (fgActive && gen === 'xess')
  if (!wantsXess) return ''
  const missing = packages.some(pkg => pkg.id === 'xess' && pkg.status === 'Missing')
  if (!missing) return ''
  const unavailable = !config.paths.larpExe
  const disabled = unavailable || runtimeBusy || isBusyProcess() || updateInstalling
  return `
    <div class="mfg-inline-bar is-missing">
      <div class="mfg-inline-info">
        <span class="dot warn"></span>
        <span>
          <strong>${tx('Intel XeSS 3.0.2 Runtime Required')}</strong>
          <span class="mfg-inline-sub">${tx('Download verified Intel XeSS SR + Frame Gen + XeLL DLLs in one click.')}</span>
        </span>
      </div>
      <div class="mfg-inline-actions">
        <button type="button" class="btn sm primary" data-runtime="xess" data-unavailable="${unavailable}"${disabled ? ' disabled' : ''}>
          ${icons.download}<span>${tx('Install XeSS')}</span>
        </button>
      </div>
    </div>`
}

function renderDlssPresetSelectHtml(id: string, disabled = false): string {
  const def = definitions.get('dlss_preset')
  const choices = def?.choices ?? ['auto', 'K', 'M', 'L', 'J', 'E', 'D', 'C', 'B', 'A']
  const current = settingValue('dlss_preset')
  const opts: [string, string][] = [
    ['default', t('Auto ({0})', 'K')],
    ...choices.map(c => [c, c === 'auto' ? t('Auto') : c] as [string, string]),
  ]
  return `
    <div class="select-wrap">
      <select id="${id}" class="select-native" data-setting="dlss_preset"${disabled ? ' disabled' : ''}>
        ${opts.map(([v, l]) => `<option value="${esc(v)}"${current === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}
      </select>
      <span class="select-chevron">${icons.chevron}</span>
    </div>`
}

function renderD4rBannerOnPlay(): string {
  if (!runtimesChecked || !isLinuxHost()) return ''
  const fg = settingValue('frame_generation')
  const fgActive = fg !== 'default' && fg !== 'off'
  const wantsD4r = settingValue('upscaler') === 'd4r' || (fgActive && settingValue('frame_generator') === 'dlss')
  if (!wantsD4r) return ''
  const missing = packages.some(pkg => pkg.id === 'd4r' && pkg.status === 'Missing')
  if (!missing) return ''
  const unavailable = !config.paths.larpExe
  const disabled = unavailable || runtimeBusy || isBusyProcess() || updateInstalling
  return `
    <div class="mfg-inline-bar is-missing">
      <div class="mfg-inline-info">
        <span class="dot warn"></span>
        <span>
          <strong>D4R (DLSS 4 / 4.5 on AMD) Required</strong>
          <span class="mfg-inline-sub">Downloads countervolts/d4r (~310 MB) and compiles local GPU kernels for DLSS upscaling &amp; Frame Gen.</span>
        </span>
      </div>
      <div class="mfg-inline-actions">
        <button type="button" class="btn sm primary" data-runtime="d4r" data-unavailable="${unavailable}"${disabled ? ' disabled' : ''}>
          ${icons.download}<span>Install D4R</span>
        </button>
      </div>
    </div>`
}

function renderQuickGraphicsInner(): string {
  const up = settingValue('upscaler')
  const fg = settingValue('frame_generation')
  const fgOff = fg === 'default' || fg === 'off'
  const gen = settingValue('frame_generator')

  const tile = (tag: string, title: string, hint: string, controls: string): string => `
    <article class="fefp-tile">
      <div class="fefp-tile-head">
        <div>
          <span class="fefp-tile-tag">${tag}</span>
          <h3 class="fefp-tile-title">${title}</h3>
        </div>
        <small class="fefp-tile-hint">${hint}</small>
      </div>
      <div class="fefp-tile-controls">${controls}</div>
    </article>`

  return `
    <div class="fefp-tile-stack">
      ${tile(
        'DISPLAY',
        `${t('Console profile')} &amp; ${t('Resolution')}`,
        t('Series S uses less video memory. Series X shows more detail.'),
        renderSegmentedHtml('option', 'console', config.launch.console, [
          { value: 'series-s', label: 'Series S' },
          { value: 'series-x', label: 'Series X' },
        ]) + renderResolutionSelectHtml('quick-resolution'),
      )}
      ${tile(
        'UPSCALING',
        t('Upscaler'),
        displayChoice('upscaler_mode') !== settingValue('upscaler_mode') && up !== 'off'
          ? t('DLAA is unavailable with these settings. Using Quality.')
          : t('Boosts FPS by rendering fewer pixels.'),
        renderSegmentedHtml('setting', 'upscaler', up, upscalerOptions()) +
          `<div class="fefp-tile-subrow">${renderUpscalerModeSelectHtml('quick-upscaler-mode', up === 'off')}${
            up === 'dlss' || up === 'd4r' ? renderDlssPresetSelectHtml('quick-dlss-preset') : ''
          }</div>`,
      )}
      ${tile(
        'FRAME GEN',
        t('Frame generation'),
        !fgOff && gen === 'xess'
          ? 'Intel XeSS inserts 1–3 generated frames (2×–4×) via XeFG.'
          : !fgOff && gen === 'dlss' && isAmdGpu() && isLinuxHost()
            ? 'D4R (DLSS-G) inserts 1–3 generated frames (2×–4×) on RDNA3/RDNA4.'
            : !fgOff && (gen === 'fsr' || (gen === 'default' && isAmdGpu()))
              ? t('AMD FSR inserts 1 generated frame (2×) on any GPU.')
              : t('Adds extra frames for smoother motion.'),
        `<div class="fefp-tile-subrow">${renderSegmentedHtml('setting', 'frame_generation', fg, frameGenerationOptions())}${renderSegmentedHtml('setting', 'frame_generator', gen, frameGeneratorOptions(), fgOff)}</div>`,
      )}
      ${tile(
        'PACING & HUD',
        `${t('FPS cap')} &amp; ${t('F9 HUD corner')}`,
        t('Highest frame rate the game runs at.'),
        `<div class="fefp-tile-subrow">${renderSegmentedHtml('setting', 'frame_rate', settingValue('frame_rate'), segmentedTitleControls.frame_rate)}</div>` +
          `<div class="fefp-tile-subrow">${renderSegmentedHtml('setting', 'hud_corner', settingValue('hud_corner'), segmentedTitleControls.hud_corner)}</div>`,
      )}
    </div>
    ${renderFsrBannerOnPlay()}
    ${renderD4rBannerOnPlay()}
    ${renderXessBannerOnPlay()}
    ${renderMfgBannerOnPlay()}`
}

function updateQuickGraphics(): void {
  const host = el('quick-graphics-body')
  if (host) host.innerHTML = renderQuickGraphicsInner()
  updateFefpHeroDeck()
  updateFactsBar()
  updateChrome()
}

type PlayProfileId = '4k60' | 'competitive' | 'balanced' | 'fidelity' | 'city-smooth'
type ProfileEngine = 'fsr' | 'dlss'
let chosenProfileEngine: ProfileEngine | null = null

const FOUR_K_60_GPU_KEYS = [
  'rt_directional_shadows',
  'rt_local_shadows',
  'rt_dynamic_shadows',
  'bvh_quality',
  'reflection_quality',
  'ssro_sample_count',
  'volumetrics_quality',
  'volumetrics_raymarch_resolution_unclamped',
  'water_reflection_res_x',
  'water_reflection_res_y',
] as const

function resolveProfileEngine(): ProfileEngine {
  if (chosenProfileEngine) return chosenProfileEngine
  const up = settingValue('upscaler')
  if (up === 'd4r' || up === 'dlss') return 'dlss'
  if (up === 'fsr') return 'fsr'
  return isNvidiaGpu() ? 'dlss' : 'fsr'
}

function detectActivePlayProfile(engine: ProfileEngine): PlayProfileId | null {
  const up = settingValue('upscaler')
  const matchesEngine = engine === 'dlss' ? (up === 'dlss' || up === 'd4r') : (up === 'fsr' || (up === 'default' && !isNvidiaGpu()))
  if (!matchesEngine) return null
  const fg = settingValue('frame_generation')
  const fgOff = fg === 'default' || fg === 'off'
  const mode = settingValue('upscaler_mode')
  const fps = settingValue('frame_rate')
  const city = settingValue('city_smoothness')
  if (
    fgOff &&
    mode === 'performance' &&
    fps === '60' &&
    settingValue('rt_directional_shadows') === 'low' &&
    settingValue('bvh_quality') === 'low'
  ) {
    return '4k60'
  }
  if (city !== 'default' && city !== 'off' && !fgOff && mode === 'balanced') return 'city-smooth'
  if (fgOff && (mode === 'performance' || mode === 'balanced')) return 'competitive'
  if (
    config.launch.console === 'series-x' &&
    !fgOff &&
    (mode === 'quality' || mode === 'native' || mode === 'ultra quality')
  ) {
    return 'fidelity'
  }
  if (!fgOff && mode === 'balanced' && (fps === '60' || fps === 'default')) return 'balanced'
  return null
}

function renderProtonDeckCard(): string {
  if (!isLinuxHost()) return ''
  const selectedPath = config.paths.protonPath || protons[0]?.path || ''
  const active = protons.find(p => p.path === selectedPath)
  const activeName = active?.name ?? (selectedPath ? baseName(selectedPath) : 'Auto-detect')
  const badgeHtml = active
    ? active.fsr4Capable
      ? `<span class="fefp-proton-badge is-fsr4">FSR 4 Ready${active.recommended ? ' · Recommended' : ''}</span>`
      : `<span class="fefp-proton-badge is-warn">Legacy Proton (No FSR 4)</span>`
    : `<span class="fefp-proton-badge">${esc(activeName)}</span>`
  const optionsHtml = protons.length
    ? [
        ...protons.map(
          p =>
            `<option value="${esc(p.path)}"${selectedPath === p.path ? ' selected' : ''}>${esc(
              p.name + (p.fsr4Capable ? ' · FSR 4' : '') + (p.recommended ? ' ★' : ''),
            )}</option>`,
        ),
        ...(selectedPath && !active
          ? [`<option value="${esc(selectedPath)}" selected>${esc(baseName(selectedPath))} (Custom)</option>`]
          : []),
      ].join('')
    : `<option value="${esc(selectedPath)}">${esc(selectedPath ? baseName(selectedPath) : 'No Proton found — click Browse')}</option>`

  return `
    <div class="fefp-proton-card" aria-label="Proton runner selector">
      <div class="fefp-proton-head">
        <span class="fefp-proton-title">Proton Runner ${badgeHtml}</span>
        <div class="fefp-utils-actions">
          <button type="button" class="btn sm ghost" data-action="rescan-protons" title="Rescan installed Proton versions">${icons.refresh}<span>Rescan</span></button>
          <button type="button" class="btn sm" data-pick="protonPath" title="Choose custom Proton folder">${icons.folder}<span>Browse</span></button>
        </div>
      </div>
      <div class="fefp-proton-row">
        <div class="select-wrap">
          <select id="hero-proton-select" class="select-native" data-path="protonPath">
            ${optionsHtml}
          </select>
          <span class="select-chevron">${icons.chevron}</span>
        </div>
      </div>
      ${active?.warning ? `<p class="fefp-proton-warn">${esc(active.warning)}</p>` : ''}
    </div>`
}

function renderQuickUtilsCard(): string {
  const ids = isLinuxHost() ? ['sdl', 'fsr', 'd4r', 'xess'] : ['sdl', 'fsr', 'dlss', 'xess']
  const rtDots = ids
    .map(id => {
      const pkg = packages.find(p => p.id === id)
      const ok = pkg?.status === 'Verified'
      const label = id === 'sdl' ? 'SDL3' : id.toUpperCase()
      return `<button type="button" class="fefp-rt-chip${ok ? ' is-ok' : ''}" data-tab="Runtimes" title="${esc(pkg?.status ?? 'Check runtimes')}">
        <span class="dot ${ok ? 'ok' : 'hollow'}"></span><span>${label}</span>
      </button>`
    })
    .join('')
  return `
    <div class="fefp-utils-card" aria-label="FEFP Quick Utilities">
      <div class="fefp-rt-dots">${rtDots}</div>
      <div class="fefp-utils-actions">
        <button type="button" class="btn sm" data-action="clear-shader-cache" title="Clear compiled shader cache (useful after Mesa updates)">${icons.refresh}<span>Clear Cache</span></button>
        <button type="button" class="btn sm" data-action="open-logs" title="Open FEFP logs folder">${icons.folder}<span>Logs</span></button>
      </div>
    </div>`
}

function renderFefpHeroInner(): string {
  const gpuShort = compactGpuName(hardware?.gpu)
  const vram = hardware?.vramBytes != null ? formatBytes(hardware.vramBytes) : ''
  const up = settingValue('upscaler')
  const upMode = displayChoice('upscaler_mode')
  const upName =
    up === 'd4r'
      ? 'D4R · DLSS'
      : up === 'default'
        ? isNvidiaGpu()
          ? 'DLSS'
          : isAmdGpu() && config.launch.fsr4Upgrade
            ? 'FSR 4'
            : 'FSR'
        : up === 'fsr' && isAmdGpu() && isLinuxHost() && config.launch.fsr4Upgrade
          ? 'FSR 4'
          : up === 'off'
            ? 'TAAU'
            : up.toUpperCase()
  const upPill = `${upName} · ${formatChoiceLabel(upMode)}`
  const fg = settingValue('frame_generation')
  const fgGen = settingValue('frame_generator')
  const fgActive = fg !== 'default' && fg !== 'off'
  const fgPill = fgActive
    ? `${fgGen === 'dlss' && isAmdGpu() ? 'D4R' : fgGen === 'default' ? 'Auto' : fgGen.toUpperCase()} FG ${formatChoiceLabel(fg)}`
    : 'FG Off'
  const lowLatPill = isAmdGpu()
    ? settingValue('anti_lag') === 'off'
      ? 'Anti-Lag 2 Off'
      : 'Anti-Lag 2 Ready'
    : settingValue('reflex') === 'off'
      ? 'Reflex Off'
      : `Reflex ${formatChoiceLabel(settingValue('reflex'))}`
  const profileEngine = resolveProfileEngine()
  const activeProfile = detectActivePlayProfile(profileEngine)
  const fsrEngineLabel = isAmdGpu() && isLinuxHost() ? 'FSR 4' : 'FSR'
  const dlssEngineLabel = isAmdGpu() && isLinuxHost() ? 'DLSS (D4R)' : 'DLSS'
  const showDlssChoice = isNvidiaGpu() || (isAmdGpu() && isLinuxHost())
  const compSub = profileEngine === 'dlss'
    ? `${isAmdGpu() ? 'D4R' : 'DLSS'} Perf (K) · FG Off`
    : `${fsrEngineLabel} Perf · FG Off`
  const balSub = profileEngine === 'dlss'
    ? `${isAmdGpu() ? 'D4R' : 'DLSS'} Bal (K) · 2× FG`
    : `${fsrEngineLabel} Balanced · 2× FG`
  const fidSub = profileEngine === 'dlss'
    ? `Series X · ${isAmdGpu() ? 'D4R' : 'DLSS'} Qual (K) · 2× FG`
    : `Series X · ${fsrEngineLabel} Qual · 2× FG`
  const isPlaying = Boolean(process?.active && process.kind === 'play')
  const isRunning = Boolean(process?.active)
  const statusLabel = isPlaying ? t('Playing') : t('Ready to play')
  const eyebrowStatus = isPlaying ? 'LIVE SESSION' : isLinuxHost() ? 'LINUX · RADV' : 'WINDOWS · D3D12'
  const launchLabel = isRunning
    ? stopping
      ? process?.kind === 'play' ? t('Stopping…') : t('Canceling…')
      : process?.kind === 'play' ? t('Stop') : t('Cancel')
    : starting
      ? t('Starting…')
      : t('Play')
  const launchDisabled = stopping || starting || runtimeBusy || updateInstalling || (!isRunning && !ready)

  return `
    <div class="fefp-stage-card">
      <div class="fefp-stage-top">
        <div class="fefp-stage-emblem-wrap">
          <img class="fefp-stage-emblem" src="${fefpIconUrl}" alt="FEFP" width="64" height="64">
        </div>
        <div class="fefp-stage-identity">
          <div class="fefp-hero-eyebrow">
            <span>FEFP v${esc(boot?.appVersion ?? '1.0.8')}</span>
            <span class="fefp-badge-live">${esc(eyebrowStatus)}</span>
          </div>
          <h1 class="fefp-hero-title">${esc(statusLabel)}</h1>
          <p class="fefp-hero-sub">${esc(gpuShort)}${vram ? ` · ${esc(vram)}` : ''}${hardware?.logicalCores ? ` · ${hardware.logicalCores}T CPU` : ''}</p>
        </div>
      </div>

      <div class="fefp-stack-pills">
        <span class="fefp-pill is-accent">${esc(upPill)}</span>
        <span class="fefp-pill">${esc(fgPill)}</span>
        <span class="fefp-pill is-ok">${esc(lowLatPill)}</span>
        <span class="fefp-pill">${esc(config.launch.console === 'series-x' ? 'Series X' : 'Series S')}</span>
      </div>

      <div class="fefp-stage-actions">
        <button type="button" class="btn primary fefp-launch-cta${isRunning ? ' is-running' : ''}" id="hero-launch-btn" data-action="hero-play"${launchDisabled ? ' disabled' : ''}>
          ${isRunning ? icons.stop : icons.play}<span>${esc(launchLabel)}</span>
        </button>
        <button type="button" class="btn fefp-shaders-btn" data-process="shaders" title="${tx('Translate and cache the game\'s shaders ahead of play')}">
          ${icons.shaders}<span>${tx('Prepare Shaders')}</span>
        </button>
      </div>
    </div>

    ${renderProtonDeckCard()}

    <div class="fefp-profiles-card">
      <div class="fefp-profiles-head">
        <span class="fefp-profiles-label">One-Click Profiles</span>
        <div class="fefp-profiles-tools">
          ${
            showDlssChoice
              ? `<div class="fefp-engine-switch" role="group" aria-label="Profile upscaler engine">
                  <button type="button" class="fefp-engine-btn" data-profile-engine="fsr" aria-pressed="${profileEngine === 'fsr'}">${fsrEngineLabel}</button>
                  <button type="button" class="fefp-engine-btn" data-profile-engine="dlss" aria-pressed="${profileEngine === 'dlss'}">${dlssEngineLabel}</button>
                </div>`
              : ''
          }
          <button type="button" class="link-btn" data-jump-settings="graphics">
            <span>${tx('All settings')}</span>${icons.arrowRight}
          </button>
        </div>
      </div>
      <div class="fefp-profile-grid">
        <button type="button" class="fefp-profile-btn is-wide" data-play-profile="4k60" aria-pressed="${activeProfile === '4k60'}">
          <span class="fefp-profile-dot is-cyan"></span>
          <strong>4K60 Base</strong>
          <small>${esc(profileEngine === 'dlss' ? dlssEngineLabel : fsrEngineLabel)} Perf · RT Low · Volumetrics Med · Half Water Refl · 60 Cap · FG Off</small>
        </button>
        <button type="button" class="fefp-profile-btn" data-play-profile="competitive" aria-pressed="${activeProfile === 'competitive'}">
          <span class="fefp-profile-dot is-crimson"></span>
          <strong>Competitive</strong>
          <small>${esc(compSub)}</small>
        </button>
        <button type="button" class="fefp-profile-btn" data-play-profile="balanced" aria-pressed="${activeProfile === 'balanced'}">
          <span class="fefp-profile-dot is-emerald"></span>
          <strong>Balanced</strong>
          <small>${esc(balSub)}</small>
        </button>
        <button type="button" class="fefp-profile-btn" data-play-profile="fidelity" aria-pressed="${activeProfile === 'fidelity'}">
          <span class="fefp-profile-dot is-pearl"></span>
          <strong>Max Fidelity</strong>
          <small>${esc(fidSub)}</small>
        </button>
        <button type="button" class="fefp-profile-btn" data-play-profile="city-smooth" aria-pressed="${activeProfile === 'city-smooth'}">
          <span class="fefp-profile-dot is-gold"></span>
          <strong>City 60 Smooth</strong>
          <small>6-Core Guard · 45fps Auto Crowd</small>
        </button>
      </div>
    </div>`
}

function updateFefpHeroDeck(): void {
  const hero = el('fefp-hero')
  if (hero) hero.innerHTML = renderFefpHeroInner()
}

function applyPlayProfile(profile: PlayProfileId): void {
  const nvidia = isNvidiaGpu()
  const amdLinux = isAmdGpu() && isLinuxHost()
  const engine = resolveProfileEngine()
  const useDlss = engine === 'dlss' && (nvidia || amdLinux)
  const targetUp = useDlss ? (nvidia ? 'dlss' : 'd4r') : 'fsr'
  const targetGen = useDlss ? 'dlss' : 'fsr'
  const engineTag = useDlss ? (nvidia ? 'DLSS' : 'D4R') : amdLinux ? 'FSR 4' : 'FSR'

  let launchDirty = false
  if (amdLinux && !useDlss && !config.launch.fsr4Upgrade) {
    config.launch.fsr4Upgrade = true
    launchDirty = true
  }

  pendingSettingWrites.upscaler = targetUp
  if (useDlss) {
    // Preset K is fast and sharp on both RTX and RDNA4 D4R without Model M's 4K overhead.
    pendingSettingWrites.dlss_preset = 'K'
  }

  if (profile === '4k60') {
    pendingSettingWrites.upscaler_mode = 'performance'
    pendingSettingWrites.frame_generation = 'off'
    pendingSettingWrites.frame_rate = '60'
    pendingSettingWrites.city_smoothness = 'off'
    pendingSettingWrites.rt_directional_shadows = 'low'
    pendingSettingWrites.rt_local_shadows = 'low'
    pendingSettingWrites.rt_dynamic_shadows = 'off'
    pendingSettingWrites.bvh_quality = 'low'
    pendingSettingWrites.reflection_quality = 'low'
    pendingSettingWrites.ssro_sample_count = '2'
    pendingSettingWrites.volumetrics_quality = 'medium'
    pendingSettingWrites.volumetrics_raymarch_resolution_unclamped = 'off'
    pendingSettingWrites.water_reflection_res_x = '512'
    pendingSettingWrites.water_reflection_res_y = '256'
    if (isAmdGpu()) pendingSettingWrites.anti_lag = 'on'
    else pendingSettingWrites.reflex = 'on'
    Object.assign(values, pendingSettingWrites)
    if (launchDirty) void saveConfig().catch(() => undefined)
    void flushSettingWrites(`4K60 Base (${engineTag})`)
  } else {
    for (const key of FOUR_K_60_GPU_KEYS) {
      if (settingValue(key) !== 'default') pendingSettingWrites[key] = 'default'
    }
    if (profile === 'competitive') {
      pendingSettingWrites.upscaler_mode = 'performance'
      pendingSettingWrites.frame_generation = 'off'
      pendingSettingWrites.frame_rate = 'default'
      if (isAmdGpu()) pendingSettingWrites.anti_lag = 'on'
      else pendingSettingWrites.reflex = 'boost'
      Object.assign(values, pendingSettingWrites)
      if (launchDirty) void saveConfig().catch(() => undefined)
      void flushSettingWrites(`Competitive (${engineTag})`)
    } else if (profile === 'balanced') {
      // Balanced scale (1264p -> 4K / 846p -> 1440p) keeps base FPS high and
      // VRAM safely under budget in dense cities on both FSR 4 and D4R.
      pendingSettingWrites.upscaler_mode = 'balanced'
      pendingSettingWrites.frame_generation = '2x'
      pendingSettingWrites.frame_generator = targetGen
      pendingSettingWrites.frame_rate = '60'
      pendingSettingWrites.city_smoothness = 'off'
      if (isAmdGpu()) pendingSettingWrites.anti_lag = 'on'
      else pendingSettingWrites.reflex = 'on'
      Object.assign(values, pendingSettingWrites)
      if (launchDirty) void saveConfig().catch(() => undefined)
      void flushSettingWrites(`Balanced (${engineTag})`)
    } else if (profile === 'city-smooth') {
      pendingSettingWrites.upscaler_mode = 'balanced'
      pendingSettingWrites.frame_generation = '2x'
      pendingSettingWrites.frame_generator = targetGen
      pendingSettingWrites.frame_rate = '60'
      pendingSettingWrites.city_smoothness = '45fps'
      if (isAmdGpu()) pendingSettingWrites.anti_lag = 'on'
      else pendingSettingWrites.reflex = 'on'
      Object.assign(values, pendingSettingWrites)
      if (launchDirty) void saveConfig().catch(() => undefined)
      void flushSettingWrites(`City 60 Smooth (${engineTag})`)
    } else {
      if (config.launch.console !== 'series-x') {
        config.launch.console = 'series-x'
        launchDirty = true
      }
      pendingSettingWrites.upscaler_mode = 'quality'
      pendingSettingWrites.frame_generation = '2x'
      pendingSettingWrites.frame_generator = targetGen
      pendingSettingWrites.frame_rate = '60'
      pendingSettingWrites.city_smoothness = 'off'
      pendingSettingWrites.texture_detail = 'default'
      if (isAmdGpu()) pendingSettingWrites.anti_lag = 'on'
      else pendingSettingWrites.reflex = 'on'
      Object.assign(values, pendingSettingWrites)
      if (launchDirty) void saveConfig('Series X').catch(() => undefined)
      void flushSettingWrites(`Max Fidelity (${engineTag})`)
    }
  }

  refreshSettingsViewPreservingFocus()
}

function renderFactsBarInner(): string {
  const gpuShort = compactGpuName(hardware?.gpu)
  const vram = hardware?.vramBytes != null ? formatBytes(hardware.vramBytes) : ''
  const gpuLine = vram ? `${gpuShort} · ${vram}` : gpuShort
  const gameName = config.paths.gameDir ? baseName(config.paths.gameDir) : t('Not set')
  const fgVal = settingValue('frame_generation')
  const wantsD4rPkg =
    settingValue('upscaler') === 'd4r' ||
    (fgVal !== 'default' && fgVal !== 'off' && settingValue('frame_generator') === 'dlss')
  const requiredPackages = packages.filter(p => p.id !== 'd4r' || wantsD4rPkg)
  const verifiedCount = requiredPackages.filter(p => p.status === 'Verified').length
  const totalCount = requiredPackages.length || (isLinuxHost() ? 3 : 9)
  const rtOk = runtimesChecked && verifiedCount === totalCount
  const rtLabel = !runtimesChecked
    ? t('Checking runtimes…')
    : rtOk
      ? t('{0}/{1} runtimes verified', verifiedCount, totalCount)
      : t('Missing runtimes: {0}', totalCount - verifiedCount)

  return `
    <span class="fact-item" title="${esc(hardware?.gpu ?? '')}">
      <span class="dot ok"></span>
      <span>${esc(gpuLine)}</span>
    </span>
    <button type="button" class="fact-item clickable" data-jump-settings="game" title="${esc(config.paths.gameDir)}">
      ${icons.folder}
      <span>${esc(gameName)}</span>
    </button>
    <button type="button" class="fact-item clickable" data-tab="Runtimes">
      <span class="dot ${!runtimesChecked ? 'hollow' : rtOk ? 'ok' : 'warn'}"></span>
      <span>${esc(rtLabel)}</span>
    </button>`
}

function updateFactsBar(): void {
  const bar = el('play-facts')
  if (bar) bar.innerHTML = renderFactsBarInner()
  const utils = el('fefp-utils-wrap')
  if (utils) utils.innerHTML = renderQuickUtilsCard()
}

function renderPlay(): string {
  if (!ready) {
    return `
      <div class="play-stack">
        ${renderFirstRunSetup()}
        <footer class="facts-bar" id="play-facts">${renderFactsBarInner()}</footer>
      </div>`
  }

  return `
    <div class="fefp-bento">
      <div class="fefp-bento-left">
        <section class="fefp-stage-col" id="fefp-hero" aria-label="FEFP Command Deck">${renderFefpHeroInner()}</section>
        <section class="live-panel" id="hero-telemetry" aria-label="${tx('Live game stats')}" hidden>
          <div class="live-stat">
            <span class="live-stat-label">${tx('Frame rate')}</span>
            <span class="live-stat-val" id="telemetry-fps">—</span>
          </div>
          <div class="live-stat">
            <span class="live-stat-label">${tx('Frame time')}</span>
            <span class="live-stat-val" id="telemetry-ms">—</span>
          </div>
          <div class="live-stat">
            <span class="live-stat-label">${tx('Session')}</span>
            <span class="live-stat-val" id="telemetry-elapsed">00:00</span>
          </div>
        </section>
        <div class="shader-drawer" id="shader-drawer" aria-label="${tx('Shader preparation')}" hidden>
          <div class="shader-drawer-top">
            <div class="shader-drawer-title">
              <span class="dot live"></span>
              <span>${tx('Preparing Shaders')}</span>
              <span class="shader-drawer-msg" id="shader-msg">${tx('Starting…')}</span>
            </div>
            <div class="shader-drawer-right">
              <span class="shader-pct" id="shader-pct">…</span>
              <button type="button" class="btn sm" id="shader-cancel" data-action="stop-process">${tx('Cancel')}</button>
            </div>
          </div>
          <div class="progress-track indeterminate" id="shader-track" role="progressbar" aria-label="${tx('Shader preparation progress')}">
            <div class="progress-fill" id="shader-fill"></div>
          </div>
          <dl class="shader-counters">
            <div class="shader-counter"><dt>${tx('Translated')}</dt><dd id="shader-c-translated">—</dd></div>
            <div class="shader-counter"><dt>${tx('Cached')}</dt><dd id="shader-c-cached">—</dd></div>
            <div class="shader-counter"><dt>${tx('Pipelines')}</dt><dd id="shader-c-pipelines">—</dd></div>
            <div class="shader-counter"><dt>${tx('Elapsed')}</dt><dd id="shader-c-elapsed">00:00</dd></div>
          </dl>
        </div>
        <footer class="facts-bar fefp-facts-card" id="play-facts">${renderFactsBarInner()}</footer>
      </div>

      <section class="fefp-bento-right" aria-label="${tx('Quick graphics settings')}">
        <div id="quick-graphics-body">${renderQuickGraphicsInner()}</div>
        <div id="fefp-utils-wrap" style="margin-top:14px;">${renderQuickUtilsCard()}</div>
      </section>
    </div>`
}

/* ============================================================================
 * SETTINGS VIEW (Downhill Revived Style: Clean Tabs, Flat Rows, Auto-Save)
 * ============================================================================ */

function renderTitleSettingRow(def: Definition): string {
  const isRes = def.launchOnly && def.key === 'resolution'
  const current = isRes ? config.launch.resolution : displayChoice(def.key)
  const modified = isRes ? isLaunchModified('resolution') : isTitleModified(def.key)
  const dim = getFieldDimState(def.key)
  const id = 'setting-' + def.key
  const desc = dim.disabled && dim.offHint ? dim.offHint
    : def.key === 'upscaler_mode' && isSeriesS() && !nativeAvailable()
      ? 'Series S DLAA requires DLSS and a resolution up to 2560×1440.'
      : friendlyDescriptions[def.key] ?? def.description

  let controlHtml = ''
  let cellClass = 'setting-control-cell'

  if (!isRes && (def.key === 'upscaler_sharpening' || def.key === 'gamma')) {
    const sl = formatSliderReadout(def.key, current)
    controlHtml = `
      <div class="slider-control">
        <input type="range" id="${id}" class="slider-input ${sl.isDefault ? 'is-default' : ''}"
          data-slider="${esc(def.key)}" min="${sl.min}" max="${sl.max}" step="1" value="${sl.index}"
          style="--fill:${sl.pct}%" aria-label="${tx(def.label)}"${dim.disabled ? ' disabled' : ''}>
        <span class="slider-readout ${sl.isDefault ? 'is-default' : ''}" id="slider-readout-${esc(def.key)}">${esc(sl.text)}</span>
      </div>`
  } else if (def.key === 'upscaler_mode') {
    cellClass += ' wide'
    controlHtml = renderUpscalerModeSelectHtml(id, dim.disabled)
  } else if (!isRes && segmentedTitleControls[def.key]) {
    const segOptions =
      def.key === 'frame_generation'
        ? frameGenerationOptions()
        : def.key === 'upscaler'
          ? upscalerOptions()
          : def.key === 'frame_generator'
            ? frameGeneratorOptions()
            : segmentedTitleControls[def.key]
    controlHtml = renderSegmentedHtml('setting', def.key, current, segOptions, dim.disabled)
  } else if (!isRes && isBinarySwitchDef(def)) {
    controlHtml = renderSegmentedHtml(
      'setting',
      def.key,
      current,
      [
        { value: 'default', label: t('Auto') },
        { value: 'off', label: t('Off') },
        { value: 'on', label: t('On') },
      ],
      dim.disabled,
    )
  } else {
    cellClass += ' wide'
    const defaultLabel = isRes
      ? defaultResolutionLabel()
      : def.defaultDetail
        ? t('Auto ({0})', formatChoiceLabel(def.defaultDetail))
        : t('Auto')
    const opts: [string, string][] = [
      ['default', defaultLabel],
      ...def.choices.map(choice => [choice, formatChoiceLabel(choice)] as [string, string]),
    ]
    const attr = isRes ? 'data-option="resolution"' : `data-setting="${esc(def.key)}"`
    controlHtml = `
      <div class="select-wrap">
        <select id="${id}" class="select-native" ${attr}${dim.disabled ? ' disabled' : ''}>
          ${opts.map(([v, l]) => `<option value="${esc(v)}"${current === v ? ' selected' : ''}>${tx(l)}</option>`).join('')}
        </select>
        <span class="select-chevron">${icons.chevron}</span>
      </div>`
  }

  return `
    <div class="setting-row ${modified ? 'is-modified' : ''} ${dim.disabled ? 'is-dimmed' : ''}" data-row-key="${esc(def.key)}">
      <div class="setting-info">
        <div class="setting-label-row">
          <label class="setting-label" for="${id}">${esc(t(def.label))}</label>
          <span class="mod-dot" title="${esc(t('Modified from default'))}"></span>
        </div>
        ${def.advanced ? '' : '<p class="setting-desc">' + tx(desc) + '</p>'}
      </div>
      <div class="${cellClass}">
        <button type="button" class="btn sm icon-only ghost revert-btn"
          data-revert-kind="${isRes ? 'option' : 'setting'}" data-revert-key="${esc(def.key)}"
          title="${tx('Reset {0}', t(def.label))}" aria-label="${tx('Reset {0}', t(def.label))}"${dim.disabled ? ' disabled' : ''}>${icons.revert}</button>
        ${controlHtml}
      </div>
    </div>`
}

function renderLaunchFieldRow(field: LaunchFieldMeta): string {
  const id = field.control === 'dll' ? 'path-mfgUnlocker' : 'option-' + field.key
  const val = config.launch[field.key]
  const modified = isLaunchModified(field.key)
  const dim = getFieldDimState(field.key)

  let desc = dim.disabled && dim.offHint ? dim.offHint : field.description
  let extraAction = ''

  if (field.key === 'useMfgUnlocker' && !dim.disabled) {
    const stack = dlssFgStackState()
    if (stack.checked) {
      if (!stack.streamlineReady || !stack.mfgReady) {
        desc = t('Requires Streamline and the frame generation unlocker.')
        extraAction = `<button type="button" class="btn sm primary" data-action="install-dlss-fg">${icons.download}<span>${tx('Install')}</span></button>`
      }
    }
  }

  if (field.control === 'dll') {
    const strVal = String(val ?? '')
    return `
      <div class="setting-row is-path-row ${modified ? 'is-modified' : ''}" data-row-key="${esc(field.key)}">
        <div class="setting-path-head">
          <div class="setting-info">
            <div class="setting-label-row">
              <label class="setting-label" for="${id}">${tx(field.label)}</label>
              <span class="mod-dot" title="${tx('Modified from default')}"></span>
            </div>
            <p class="setting-desc">${tx(desc)}</p>
          </div>
          <button type="button" class="btn sm icon-only ghost revert-btn"
            data-revert-kind="option" data-revert-key="${esc(field.key)}"
            title="${tx('Clear {0}', t(field.label))}" aria-label="${tx('Clear {0}', t(field.label))}">${icons.revert}</button>
        </div>
        <div class="path-input-group">
          <input class="input" id="${id}" data-path="mfgUnlocker" spellcheck="false"
            value="${esc(strVal)}" placeholder="${tx('Auto · uses built-in mfg/MFGUnlocker.dll')}" title="${esc(strVal)}">
          ${strVal ? `<button type="button" class="btn sm icon-only ghost" data-clear-path="mfgUnlocker" title="${tx('Clear override')}" aria-label="${tx('Clear override')}">${icons.close}</button>` : ''}
          <button type="button" class="btn sm" data-pick="mfgUnlocker">${icons.folder}<span>${tx('Browse')}</span></button>
        </div>
      </div>`
  }

  let controlHtml = ''
  let cellClass = 'setting-control-cell'

  if (field.control === 'segmented' && field.choices) {
    controlHtml = renderSegmentedHtml(
      'option',
      field.key,
      String(val),
      field.choices.map(([v, l]) => ({ value: v, label: l })),
      dim.disabled,
    )
  } else if (field.control === 'select' && field.choices) {
    cellClass += ' wide'
    controlHtml = `
      <div class="select-wrap">
        <select id="${id}" class="select-native" data-option="${esc(field.key)}"${dim.disabled ? ' disabled' : ''}>
          ${field.choices.map(([v, l]) => `<option value="${esc(v)}"${String(val) === v ? ' selected' : ''}>${esc(t(l))}</option>`).join('')}
        </select>
        <span class="select-chevron">${icons.chevron}</span>
      </div>`
  } else if (field.control === 'toggle') {
    controlHtml = `
      ${extraAction}
      <label class="switch">
        <input id="${id}" type="checkbox" data-option="${esc(field.key)}"${val ? ' checked' : ''}${dim.disabled ? ' disabled' : ''}>
        <span class="switch-track"></span>
      </label>`
  } else if (field.control === 'text') {
    cellClass += ' wide'
    controlHtml = `
      <input id="${id}" class="input" type="text" data-option="${esc(field.key)}" spellcheck="false"
        value="${esc(val ?? '')}" placeholder="${esc(field.placeholder ?? '')}"${dim.disabled ? ' disabled' : ''}>`
  } else {
    cellClass += ' num-cell'
    controlHtml = `
      <div class="num-wrap ${field.unit ? 'has-unit' : ''}">
        <input id="${id}" class="input" type="number" data-option="${esc(field.key)}"
          value="${val == null ? '' : esc(val)}"
          ${field.min != null ? `min="${field.min}"` : ''}
          ${field.max != null ? `max="${field.max}"` : ''}
          step="${field.control === 'integer' ? '1' : 'any'}"
          placeholder="${esc(t(field.placeholder ?? ''))}"${dim.disabled ? ' disabled' : ''}>
        ${field.unit ? `<span class="num-unit">${esc(field.unit)}</span>` : ''}
      </div>`
  }

  return `
    <div class="setting-row ${modified ? 'is-modified' : ''} ${dim.disabled ? 'is-dimmed' : ''}" data-row-key="${esc(field.key)}">
      <div class="setting-info">
        <div class="setting-label-row">
          <label class="setting-label" for="${id}">${esc(t(field.label))}</label>
          <span class="mod-dot" title="${esc(t('Modified from default'))}"></span>
        </div>
        <p class="setting-desc">${esc(t(desc))}</p>
      </div>
      <div class="${cellClass}">
        <button type="button" class="btn sm icon-only ghost revert-btn"
          data-revert-kind="option" data-revert-key="${esc(field.key)}"
          title="${tx('Reset {0}', t(field.label))}" aria-label="${tx('Reset {0}', t(field.label))}"${dim.disabled ? ' disabled' : ''}>${icons.revert}</button>
        ${controlHtml}
      </div>
    </div>`
}

function renderPathSettingRow(key: keyof Paths): string {
  const field = pathFields.find(f => f.key === key)!
  const val = config.paths[key]
  const st = pathStates[key]
  const dotCls = st.state === 'ok' ? 'ok' : st.state === 'optional' ? 'hollow' : 'warn'
  const stateCls = st.state === 'ok' ? 'ok' : st.state === 'optional' ? '' : 'warn'
  const clearBtn =
    field.optional && val
      ? `<button type="button" class="btn sm icon-only ghost" data-clear-path="${field.key}" title="${tx('Clear {0}', t(field.label))}" aria-label="${tx('Clear {0}', t(field.label))}">${icons.close}</button>`
      : ''

  return `
    <div class="setting-row is-path-row" data-path-row="${field.key}">
      <div class="setting-path-head">
        <div class="setting-info">
          <div class="setting-label-row">
            <span class="dot ${dotCls}" id="path-dot-${field.key}"></span>
            <label class="setting-label" for="path-${field.key}">${tx(field.label)}</label>
            <span class="path-state-inline ${stateCls}" id="path-state-${field.key}">${esc(backendText(st.detail))}</span>
          </div>
          <p class="setting-desc">${tx(field.help)}</p>
        </div>
      </div>
      <div class="path-input-group">
        <input class="input" id="path-${field.key}" data-path="${field.key}" spellcheck="false"
          value="${esc(val)}" placeholder="${tx(field.help)}" title="${esc(val)}">
        ${clearBtn}
        <button type="button" class="btn sm" data-pick="${field.key}">${icons.folder}<span>${tx('Browse')}</span></button>
      </div>
    </div>`
}

function renderFieldByKey(key: string): string {
  const def = definitions.get(key)
  if (def) return renderTitleSettingRow(def)
  const lf = launchFields.find(f => f.key === key)
  if (lf) return renderLaunchFieldRow(lf)
  return ''
}

function renderUpscalingCallout(): string {
  const nvidia = isNvidiaGpu()
  const stack = dlssFgStackState()

  if (!nvidia) {
    const heading = isAmdGpu() && isLinuxHost()
      ? 'Recommended Setup (AMD RDNA 4 / RADV):'
      : 'Recommended Setup:'
    const body = isAmdGpu() && isLinuxHost()
      ? 'Enable <strong>FSR Quality</strong> (upgraded to native FP8 <strong>FSR 4</strong> via GE-Proton) and <strong>FSR 2× Frame Generation</strong> for full Series X texture quality at 60+ FPS.'
      : 'Enable <strong>FSR Quality</strong> and <strong>FSR 2× Frame Generation</strong> for smooth 60+ FPS on AMD and Intel GPUs.'
    return `
      <div class="callout" role="note">
        <div class="callout-body">
          <span class="callout-icon">${icons.spark}</span>
          <p class="callout-text">
            ${
              isAmdGpu() && isLinuxHost()
                ? `<strong>${heading}</strong> ${body}`
                : t('Try FSR Quality with 2× frame generation on AMD or Intel.')
            }
          </p>
        </div>
        <div class="callout-actions">
          <button type="button" class="btn sm primary" data-action="apply-best-preset">${isAmdGpu() && isLinuxHost() ? 'Apply FSR 4 + 2× Setup' : tx('Apply FSR 2× Setup')}</button>
        </div>
      </div>`
  }

  const needsInstall = stack.checked && (!stack.streamlineReady || !stack.mfgReady)
  return `
    <div class="callout" role="note">
      <div class="callout-body">
        <span class="callout-icon">${icons.spark}</span>
        <p class="callout-text">
          ${t('Use DLSS frame generation for smoother motion on RTX cards.')}
        </p>
      </div>
      <div class="callout-actions">
        ${
          needsInstall
            ? `<button type="button" class="btn sm primary" data-action="install-dlss-fg">${icons.download}<span>${tx('Install DLSS FG + MFG')}</span></button>`
            : ''
        }
        <button type="button" class="btn sm ${needsInstall ? '' : 'primary'}" data-action="apply-best-preset">${tx('Apply RTX preset')}</button>
      </div>
    </div>`
}

function renderDlssRuntimeCallouts(): string {
  if (!runtimesChecked) return ''
  const dlssAvailable = isNvidiaGpu() && !getFieldDimState('dlssInt8').disabled
  const fg = settingValue('frame_generation')
  const fgActive = fg !== 'default' && fg !== 'off'
  const wantsXess = settingValue('upscaler') === 'xess' || (fgActive && settingValue('frame_generator') === 'xess')
  const wantsFsr = isAmdGpu() && (settingValue('upscaler') === 'fsr' || settingValue('upscaler') === 'default' || (fgActive && settingValue('frame_generator') !== 'xess'))
  const features = [
    { enabled: wantsFsr, id: 'fsr', label: 'AMD FidelityFX FSR 4' },
    { enabled: wantsXess, id: 'xess', label: 'Intel XeSS 3.0.2' },
    { enabled: dlssAvailable && settingValue('ray_reconstruction') === 'on', id: 'dlss-rr', label: t('DLSS Ray Reconstruction') },
    { enabled: dlssAvailable && config.launch.dlssInt8 !== 'off', id: 'dlss-int8', label: t('DLSS INT8 Accelerator') },
  ]
  const unavailable = !config.paths.larpExe
  const disabled = unavailable || runtimeBusy || isBusyProcess() || updateInstalling
  return features
    .filter(({ enabled, id }) => enabled && packages.some(pkg => pkg.id === id && pkg.status === 'Missing'))
    .map(({ id, label }) => `
      <div class="callout" role="note">
        <div class="callout-body">
          <span class="callout-icon">${icons.info}</span>
          <p class="callout-text">${tx('Install {0} to use this option.', label)}</p>
        </div>
        <div class="callout-actions">
          <button type="button" class="btn sm primary" data-runtime="${esc(id)}" data-unavailable="${unavailable}"${disabled ? ' disabled' : ''}>
            ${icons.download}<span>${tx('Install {0}', label)}</span>
          </button>
        </div>
      </div>`)
    .join('')
}

function formatKeyLabel(token: string): string {
  const map: Record<string, string> = {
    Mouse1: t('LMB'),
    Mouse2: t('RMB'),
    Mouse3: t('MMB'),
    Mouse4: t('MB4'),
    Mouse5: t('MB5'),
    WheelUp: t('Wheel ↑'),
    WheelDown: t('Wheel ↓'),
    CapsLock: 'Caps',
    Backspace: 'Bksp',
    Left: '←',
    Up: '↑',
    Right: '→',
    Down: '↓',
  }
  if (map[token]) return map[token]
  if (/^0x[0-9a-f]{2}$/i.test(token)) {
    const code = Number.parseInt(token.slice(2), 16)
    if (code >= 0x70 && code <= 0x7b) return `F${code - 0x6f}`
    if (code >= 0x60 && code <= 0x69) return `Num${code - 0x60}`
    const vkNames: Record<number, string> = {
      0x14: 'Caps',
      0x21: 'PgUp',
      0x22: 'PgDn',
      0x23: 'End',
      0x24: 'Home',
      0x2d: 'Ins',
      0x2e: 'Del',
      0xa0: 'LShift',
      0xa1: 'RShift',
      0xa2: 'LCtrl',
      0xa3: 'RCtrl',
      0xa4: 'LAlt',
      0xa5: 'RAlt',
      0xba: ';',
      0xbb: '=',
      0xbc: ',',
      0xbd: '-',
      0xbe: '.',
      0xbf: '/',
      0xc0: '`',
      0xdb: '[',
      0xdc: '\\',
      0xdd: ']',
      0xde: "'",
    }
    if (vkNames[code]) return vkNames[code]
  }
  return token
}

function domKeyToToken(event: KeyboardEvent): string | null {
  const { code, key } = event
  if (/^Key([A-Z])$/.test(code)) return code.slice(3)
  if (/^Digit([0-9])$/.test(code)) return code.slice(5)
  if (key.length === 1 && /^[a-z0-9]$/i.test(key)) return key.toUpperCase()
  const named: Record<string, string> = {
    Backspace: 'Backspace',
    Tab: 'Tab',
    Enter: 'Enter',
    NumpadEnter: 'Enter',
    ShiftLeft: 'Shift',
    ShiftRight: 'Shift',
    ControlLeft: 'Ctrl',
    ControlRight: 'Ctrl',
    AltLeft: 'Alt',
    AltRight: 'Alt',
    CapsLock: 'CapsLock',
    Space: 'Space',
    ArrowLeft: 'Left',
    ArrowUp: 'Up',
    ArrowRight: 'Right',
    ArrowDown: 'Down',
  }
  if (named[code]) return named[code]
  if (/^F([1-9]|1[0-2])$/.test(code)) {
    return code
  }
  if (/^Numpad([0-9])$/.test(code)) {
    return 'Num' + code.slice(6)
  }
  const extraVk: Record<string, number> = {
    CapsLock: 0x14,
    PageUp: 0x21,
    PageDown: 0x22,
    End: 0x23,
    Home: 0x24,
    Insert: 0x2d,
    Delete: 0x2e,
    Semicolon: 0xba,
    Equal: 0xbb,
    Comma: 0xbc,
    Minus: 0xbd,
    Period: 0xbe,
    Slash: 0xbf,
    Backquote: 0xc0,
    BracketLeft: 0xdb,
    Backslash: 0xdc,
    BracketRight: 0xdd,
    Quote: 0xde,
  }
  if (extraVk[code] != null) {
    return '0x' + extraVk[code].toString(16).toUpperCase().padStart(2, '0')
  }
  return null
}

function mouseButtonToToken(button: number): string | null {
  switch (button) {
    case 0:
      return 'Mouse1'
    case 2:
      return 'Mouse2'
    case 1:
      return 'Mouse3'
    case 3:
      return 'Mouse4'
    case 4:
      return 'Mouse5'
    default:
      return null
  }
}

async function refreshBindings(notify = false): Promise<void> {
  bindingsLoading = true
  bindingsError = undefined
  try {
    const payload = await invoke<BindingsPayload>('load_bindings', {
      bindingsPath: config.paths.bindings,
      gameDir: config.paths.gameDir,
    })
    bindingsState = payload.bindings
    bindingsPath = payload.path
    bindingsExists = payload.exists
    if (notify) setNotice(t('Reloaded bindings.ini from disk.'))
  } catch (error) {
    bindingsError = error instanceof Error ? error.message : String(error)
    if (notify) setNotice(error, true)
  } finally {
    bindingsLoading = false
    if (tab === 'Settings' && settingsTab === 'keybinds') drawSettingsTabContent()
  }
}

async function persistBindings(label = t('Saved')): Promise<void> {
  if (!bindingsState) return
  savingCount++
  updateSyncPill()
  try {
    const payload = await invoke<BindingsPayload>('save_bindings', {
      bindingsPath: config.paths.bindings,
      gameDir: config.paths.gameDir,
      bindings: bindingsState,
    })
    bindingsState = payload.bindings
    bindingsPath = payload.path
    bindingsExists = payload.exists
    bindingsError = undefined
    if (!config.paths.bindings && payload.path) {
      config.paths.bindings = payload.path
      await invoke<void>('save_config', { config })
    }
    flashSaved(label)
  } catch (error) {
    setNotice(error, true)
  } finally {
    savingCount = Math.max(0, savingCount - 1)
    updateSyncPill()
  }
}

function scheduleBindingsSave(label = t('Saved'), delay = 180): void {
  window.clearTimeout(bindingsSaveTimer)
  bindingsSaveTimer = window.setTimeout(() => {
    void persistBindings(label)
  }, delay)
}

function commitCapturedKey(token: string): void {
  if (!capturingBind || !bindingsState) return
  const { action, index } = capturingBind
  capturingBind = null
  const current = [...(bindingsState.keys[action] ?? [])]
  const existingIdx = current.findIndex(k => k.toLowerCase() === token.toLowerCase())
  if (index === null) {
    if (existingIdx === -1) current.push(token)
  } else {
    if (existingIdx !== -1 && existingIdx !== index) {
      current.splice(existingIdx, 1)
    }
    const targetIdx = Math.min(index, current.length)
    if (targetIdx < current.length) current[targetIdx] = token
    else current.push(token)
  }
  bindingsState.keys[action] = current
  drawSettingsTabContent()
  void persistBindings(t('Keybind saved'))
}

function renderAppearanceSection(): string {
  const active = detectActivePreset(config.theme)
  const custom = hasCustomTokenOverrides(config.theme)
  const preset = getPreset(active)
  const resolved = resolveEffectiveTokens(config.theme)
  const chips = PALETTE_PRESETS.map(p => {
    const pressed = p.id === active && !custom
    return `<button type="button" class="theme-chip" data-preset="${p.id}" aria-pressed="${pressed}" title="${tx(p.tagline)}">
      <span class="theme-chip-dots" aria-hidden="true">
        <span style="background:${p.tokens.bg}"></span>
        <span style="background:${p.tokens.surface}"></span>
        <span style="background:${p.tokens.accent}"></span>
      </span>
      <span>${tx(p.name)}</span>
    </button>`
  }).join('')

  const currentLang = config.language
  const langSelectHtml = `
    <div class="select-wrap">
      <select id="launcher-language" class="select-native" data-launcher-language="1">
        ${LAUNCHER_LANGUAGES.map(([code, label]) => `<option value="${esc(code)}"${currentLang === code ? ' selected' : ''}>${esc(code === 'auto' ? t(label) : label)}</option>`).join('')}
      </select>
      <span class="select-chevron">${icons.chevron}</span>
    </div>`

  return `
    <div class="adv-section">
      <h3 class="adv-section-title">${esc(t('Appearance & Language'))}</h3>
      <div class="flat-rows">
        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row">
              <label class="setting-label" for="launcher-language">${esc(t('Launcher Language'))}</label>
            </div>
            <p class="setting-desc">${esc(t('System Default follows Windows.'))}</p>
          </div>
          <div class="setting-control-cell wide">${langSelectHtml}</div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row">
              <span class="setting-label">${esc(t('Interface size'))}</span>
            </div>
            <p class="setting-desc">${esc(t('Auto scales text and controls to fit the window.'))}</p>
          </div>
          <div class="setting-control-cell">${renderUiScaleControl()}</div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row">
              <span class="setting-label">${esc(t('Color Theme'))}</span>
            </div>
            <p class="setting-desc">${esc(t('Changes colors in the launcher and game overlays.'))}</p>
          </div>
          <div class="setting-control-cell">
            <div class="theme-presets-inline">${chips}</div>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row">
              <span class="setting-label">${esc(t('Palette Studio'))}</span>
            </div>
            <p class="setting-desc">${esc(t('Customize individual colors.'))}</p>
          </div>
          <div class="setting-control-cell">
            <button type="button" class="palette-trigger" id="palette-trigger"
              data-action="open-palette" aria-haspopup="dialog" aria-expanded="${paletteOpen}" aria-controls="palette-drawer">
              <span class="swatch-trio" id="palette-trigger-swatches" aria-hidden="true">
                ${[resolved.bg, resolved.surface, resolved.accent].map(c => `<span class="swatch-dot" style="background:${c}"></span>`).join('')}
              </span>
              <span id="palette-trigger-name">${esc(custom ? t('{0} (Custom)', t(preset.name)) : t(preset.name))}</span>
            </button>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row">
              <span class="setting-label">FEFP Updates</span>
            </div>
            <p class="setting-desc">Installed v${esc(boot?.appVersion || '1.0.8')} · GitHub Releases (atrawgn/FEFP) with SHA-256 verification.</p>
          </div>
          <div class="setting-control-cell">
            <button type="button" class="btn sm${updateInfo?.updateAvailable ? ' primary' : ''}" data-action="${updateInfo?.updateAvailable ? 'install-update' : 'check-update'}"${updateChecking || updateInstalling ? ' disabled' : ''}>
              ${icons.refresh}<span>${updateInstalling ? tx('Updating…') : updateChecking ? tx('Checking…') : updateInfo?.updateAvailable ? tx('Update & Restart') : tx('Check updates')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>`
}

function renderKeybindsTab(): string {
  if (bindingsLoading && !bindingsState) {
    return `<div class="empty-state">${tx('Loading bindings.ini…')}</div>`
  }
  if (!bindingsState) {
    return `<div class="empty-state">${esc(bindingsError ? backendText(bindingsError) : t('Could not load bindings.ini.'))}
      <div style="margin-top:10px"><button type="button" class="btn sm" data-action="reload-bindings">${icons.refresh}<span>${tx('Retry')}</span></button></div>
    </div>`
  }
  const b = bindingsState
  const aimSliderPct = Math.max(0, Math.min(100, ((b.aimSensitivity - 0.0001) / (0.01 - 0.0001)) * 100))
  const stickSliderPct = Math.max(0, Math.min(100, ((b.sensitivity - 0.01) / (0.5 - 0.01)) * 100))

  const groupsHtml = keybindGroups
    .map(group => {
      const rowsHtml = group.actions
        .map(action => {
          const bound = b.keys[action.key] ?? []
          const isCapturingHere = capturingBind?.action === action.key
          const pillsHtml = bound
            .map((token, idx) => {
              if (isCapturingHere && capturingBind?.index === idx) {
                return `<span class="kb-capture-box">
                  <span class="kb-capture-prompt">${tx('Press key / mouse…')}</span>
                  <button type="button" class="btn sm ghost" data-kb-bind-esc="1" title="${tx('Bind Escape key')}">Esc</button>
                  <button type="button" class="btn sm ghost" data-kb-cancel="1">${tx('Cancel')}</button>
                </span>`
              }
              return `<span class="kb-pill">
                <button type="button" class="kb-pill-key" data-kb-capture="${esc(action.key)}" data-kb-index="${idx}" title="${tx('Click to rebind ({0})', token)}">${esc(formatKeyLabel(token))}</button>
                <button type="button" class="kb-pill-remove" data-kb-remove="${esc(action.key)}" data-kb-index="${idx}" aria-label="${tx('Remove {0} from {1}', token, t(action.label))}">${icons.close}</button>
              </span>`
            })
            .join('')

          const addCaptureHtml =
            isCapturingHere && capturingBind?.index === null
              ? `<span class="kb-capture-box">
                  <span class="kb-capture-prompt">${tx('Press key / mouse…')}</span>
                  <button type="button" class="btn sm ghost" data-kb-bind-esc="1" title="${tx('Bind Escape key')}">Esc</button>
                  <button type="button" class="btn sm ghost" data-kb-cancel="1">${tx('Cancel')}</button>
                </span>`
              : `<button type="button" class="kb-add-btn" data-kb-capture="${esc(action.key)}">${bound.length ? t('+ Add') : t('+ Bind')}</button>`

          return `
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label-row">
                  <span class="setting-label">${tx(action.label)}</span>
                  <span class="kb-pad-tag">${tx(action.pad)}</span>
                </div>
                <p class="setting-desc">${tx(action.description)}</p>
              </div>
              <div class="setting-control-cell">
                <div class="kb-pills">${pillsHtml}${addCaptureHtml}</div>
              </div>
            </div>`
        })
        .join('')

      if (group.collapsible) {
        return `
          <details class="card adv-disclosure" id="kb-look-disclosure"${lookKeysOpen ? ' open' : ''}>
            <summary>
              <span class="card-head-left">
                <span class="card-title">${tx(group.title)}</span>
                <span class="card-subtitle">${tx('Hold Alt + mouse or use I/J/K/L for 360° minigames (hotwiring, lockpicking, fishing)')}</span>
              </span>
              <span class="chevron">${icons.chevron}</span>
            </summary>
            <div class="flat-rows inset">${rowsHtml}</div>
          </details>`
      }

      return `
        <div class="adv-section">
          <h3 class="adv-section-title">${tx(group.title)}</h3>
          <div class="flat-rows">${rowsHtml}</div>
        </div>`
    })
    .join('')

  return `
    <div class="kb-toolbar">
      <div class="kb-toolbar-meta">
        <span class="kb-toolbar-path" title="${esc(bindingsPath)}">${esc(bindingsPath || 'bindings.ini')}${bindingsExists ? '' : tx(' (will be created on edit)')}</span>
        <span class="kb-toolbar-hint">${tx('Click any binding to rebind with keyboard, mouse buttons (LMB–MB5), or scroll wheel. Esc cancels capture.')}</span>
      </div>
      <button type="button" class="btn sm ghost" data-action="reload-bindings" title="${tx('Reload bindings.ini from disk')}">
        ${icons.refresh}<span>${tx('Reload')}</span>
      </button>
    </div>

    <div class="callout">
      <div class="callout-body">
        <span class="callout-icon">${icons.info}</span>
        <span class="callout-text">${t('Choose Classic in the game’s controller settings to match these keys.')}</span>
      </div>
    </div>

    <div class="adv-section">
      <h3 class="adv-section-title">${tx('DualSense Controller')}</h3>
      <div class="flat-rows">${dualsenseFields.map(renderFieldByKey).join('')}</div>
    </div>

    <div class="adv-section">
      <h3 class="adv-section-title">${tx('Mouse, Aim & Sprint')}</h3>
      <div class="flat-rows">
        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Native 1:1 Mouse Aim')}</span></div>
            <p class="setting-desc">${tx('Hooks the game camera for raw 1:1 mouse input without stick acceleration.')}</p>
          </div>
          <div class="setting-control-cell">
            <label class="switch">
              <input type="checkbox" data-kb-bool="nativeAim"${b.nativeAim ? ' checked' : ''}>
              <span class="switch-track"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('1:1 Aim Sensitivity')}</span></div>
            <p class="setting-desc">${tx('Radians per mouse count when Native 1:1 Aim is enabled (default 0.0015).')}</p>
          </div>
          <div class="setting-control-cell">
            <div class="kb-sens-control">
              <input type="range" class="range" data-kb-range="aimSensitivity" min="0.0001" max="0.01" step="0.0001"
                value="${Math.min(0.01, Math.max(0.0001, b.aimSensitivity))}" style="--fill:${aimSliderPct}%">
              <input type="number" class="input num" data-kb-num="aimSensitivity" min="0.00005" max="0.05" step="0.0001"
                value="${b.aimSensitivity}">
            </div>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Stick Look Sensitivity')}</span></div>
            <p class="setting-desc">${tx('Fallback right-stick deflection per pixel when Native Aim is off or in weapon wheel (default 0.135).')}</p>
          </div>
          <div class="setting-control-cell">
            <div class="kb-sens-control">
              <input type="range" class="range" data-kb-range="sensitivity" min="0.01" max="0.5" step="0.005"
                value="${Math.min(0.5, Math.max(0.01, b.sensitivity))}" style="--fill:${stickSliderPct}%">
              <input type="number" class="input num" data-kb-num="sensitivity" min="0.005" max="5" step="0.005"
                value="${b.sensitivity}">
            </div>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Invert Y-Axis')}</span></div>
            <p class="setting-desc">${tx('Swaps vertical up and down look direction for 1:1 mouse aim.')}</p>
          </div>
          <div class="setting-control-cell">
            <label class="switch">
              <input type="checkbox" data-kb-bool="invertY"${b.invertY ? ' checked' : ''}>
              <span class="switch-track"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Menu & Map Mouse Cursor')}</span></div>
            <p class="setting-desc">${tx('Enables hover selection, left/right click, wheel scroll, and map dragging with the mouse.')}</p>
          </div>
          <div class="setting-control-cell">
            <label class="switch">
              <input type="checkbox" data-kb-bool="menuMouse"${b.menuMouse ? ' checked' : ''}>
              <span class="switch-track"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('On-Screen Button Prompts')}</span></div>
            <p class="setting-desc">${tx('Shows PC keyboard key caps matching your bindings.ini, PlayStation symbols, or Xbox icons (applies on next launch).')}</p>
          </div>
          <div class="setting-control-cell">
            <div class="segmented" role="radiogroup" aria-label="${tx('Button Prompts')}">${promptStyleOptions
              .map(
                opt =>
                  `<button type="button" class="seg-btn" data-kb-prompts="${esc(opt.value)}" aria-pressed="${b.prompts === opt.value}">${tx(opt.label)}</button>`,
              )
              .join('')}</div>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Native PC Actions')}</span></div>
            <p class="setting-desc">${tx('Use the game’s keyboard controls for driving and other actions.')}</p>
          </div>
          <div class="setting-control-cell">
            <label class="switch">
              <input type="checkbox" data-kb-bool="nativeActions"${b.nativeActions ? ' checked' : ''}>
              <span class="switch-track"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Scroll-Wheel Weapon Switch')}</span></div>
            <p class="setting-desc">${tx('Scroll wheel cycles weapons on foot and items inside the Weapon Wheel (Map zoom and Menus unaffected).')}</p>
          </div>
          <div class="setting-control-cell">
            <label class="switch">
              <input type="checkbox" data-kb-bool="wheelWeaponSwitch"${b.wheelWeaponSwitch ? ' checked' : ''}>
              <span class="switch-track"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Per-Seat Keyboard Driving & Aircraft')}</span></div>
            <p class="setting-desc">${tx('W/S gas & brake, Space handbrake (cars) / boat jump (boats) / Auto Drive (Cinematic), Q/E aircraft yaw. F5 toggles off live.')}</p>
          </div>
          <div class="setting-control-cell">
            <label class="switch">
              <input type="checkbox" data-kb-bool="keyboardDriving"${b.keyboardDriving ? ' checked' : ''}>
              <span class="switch-track"></span>
            </label>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Vehicle Camera Auto-Center')}</span></div>
            <p class="setting-desc">${tx('Auto holds the camera free for 1.5s after mouse motion (GTA V PC feel). F8 cycles live in-game.')}</p>
          </div>
          <div class="setting-control-cell">
            <div class="segmented" role="radiogroup" aria-label="${tx('Vehicle Camera Auto-Center')}">${autoCenterOptions
              .map(
                opt =>
                  `<button type="button" class="seg-btn" data-kb-autocenter="${esc(opt.value)}" aria-pressed="${b.vehicleAutoCenter === opt.value}">${tx(opt.label)}</button>`,
              )
              .join('')}</div>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-label-row"><span class="setting-label">${tx('Sprint Mode')}</span></div>
            <p class="setting-desc">${tx('Only used if you bind an extra Auto-Sprint key (Shift already sprints on Classic via A).')}</p>
          </div>
          <div class="setting-control-cell">
            <div class="segmented" role="radiogroup" aria-label="${tx('Sprint Mode')}">${sprintModeOptions
              .map(
                opt =>
                  `<button type="button" class="seg-btn" data-kb-sprint="${esc(opt.value)}" aria-pressed="${b.sprintMode === opt.value}">${tx(opt.label)}</button>`,
              )
              .join('')}</div>
          </div>
        </div>
      </div>
    </div>

    ${groupsHtml}`
}

function drawSettingsTabContent(): void {
  const host = el('settings-content')
  if (!host) return

  // Update underline tabs active state
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-settings-tab]')) {
    const active = btn.dataset.settingsTab === settingsTab
    btn.setAttribute('aria-selected', String(active))
  }

  // Update Reset Tab button label/visibility
  const resetBtn = el<HTMLButtonElement>('reset-tab-btn')
  if (resetBtn) {
    resetBtn.hidden = settingsTab === 'game' || Boolean(search.trim())
  }

  // Global search across all settings tabs when query is active
  const globalQuery = search.trim()
  const searchClear = el<HTMLButtonElement>('global-search-clear')
  if (searchClear) searchClear.hidden = !globalQuery
  const searchCountEl = el('global-search-count')
  if (globalQuery && settingsTab !== 'advanced') {
    const words = globalQuery.toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (...parts: string[]): boolean => {
      const hay = parts.map(part => `${part} ${t(part)}`).join(' ').toLowerCase()
      return words.every(w => hay.includes(w))
    }
    const allKeys = [
      ...graphicsTabFields,
      ...postfxFields,
      ...worldFields,
      ...upscalingTabFields,
      ...gameTabLaunchFields,
      ...(isLinuxHost() ? linuxLaunchFields : []),
      ...advancedEngineFields,
      ...advancedOverrideFields,
    ].filter((key, idx, arr) => {
      if (arr.indexOf(key) !== idx) return false
      if (isNvidiaGpu() && AMD_ONLY_FIELDS.has(key)) return false
      if (!isNvidiaGpu() && NVIDIA_ONLY_FIELDS.has(key)) return false
      return true
    })
    let matchCount = 0
    const matchedRows = allKeys
      .map(key => {
        const def = definitions.get(key)
        if (def && hit(key, def.label, def.description, friendlyDescriptions[key] ?? '', ...(segmentedTitleControls[key] ?? []).map(i => i.label), ...def.choices)) {
          matchCount++
          return renderTitleSettingRow(def)
        }
        const lf = launchFields.find(f => f.key === key)
        if (lf && hit(key, lf.label, lf.description, ...(lf.choices?.map(c => c[1]) ?? []))) {
          matchCount++
          return renderLaunchFieldRow(lf)
        }
        return ''
      })
      .join('')
    const expRows = [...definitions.values()]
      .filter(def => def.advanced && hit(def.key, def.label, def.description, ...def.choices))
      .map(def => {
        matchCount++
        return renderTitleSettingRow(def)
      })
      .join('')
    if (searchCountEl) searchCountEl.textContent = `${matchCount}`
    host.innerHTML = matchCount
      ? `
        ${matchedRows ? `<div class="flat-rows">${matchedRows}</div>` : ''}
        ${expRows ? `<div class="adv-section"><h3 class="adv-section-title">${tx('Experimental graphics')}</h3><div class="flat-rows">${expRows}</div></div>` : ''}`
      : `<div class="empty-state">${tx('No advanced settings match “{0}”.', globalQuery)}</div>`
    return
  }
  if (searchCountEl) searchCountEl.textContent = ''

  if (settingsTab === 'graphics') {
    host.innerHTML = `
      <div class="flat-rows">${graphicsTabFields.map(renderFieldByKey).join('')}</div>
      <div class="adv-section">
        <h3 class="adv-section-title">${esc(t('Post-Processing & Screen Effects'))}</h3>
        <div class="flat-rows">${postfxFields.map(renderFieldByKey).join('')}</div>
      </div>
      <div class="adv-section">
        <h3 class="adv-section-title">${esc(t('World & Performance'))}</h3>
        <div class="flat-rows">${worldFields.map(renderFieldByKey).join('')}</div>
      </div>`
    return
  }

  if (settingsTab === 'upscaling') {
    const visibleFields = isNvidiaGpu()
      ? upscalingTabFields.filter(key => !AMD_ONLY_FIELDS.has(key))
      : upscalingTabFields.filter(key => !NVIDIA_ONLY_FIELDS.has(key))
    host.innerHTML = `
      ${renderUpscalingCallout()}
      ${renderDlssRuntimeCallouts()}
      <div class="flat-rows">${visibleFields.map(renderFieldByKey).join('')}</div>`
    return
  }

  if (settingsTab === 'keybinds') {
    if (!bindingsState && !bindingsLoading && !bindingsError) {
      void refreshBindings()
    }
    host.innerHTML = renderKeybindsTab()
    return
  }

  if (settingsTab === 'game') {
    const protonSelectorHtml = isLinuxHost()
      ? `
      <div class="adv-section">
        <h3 class="adv-section-title">Linux · Proton &amp; RADV</h3>
        <div class="flat-rows">
          ${
            protons.length
              ? `<div class="setting-row">
                  <div class="setting-info">
                    <div class="setting-label-row">
                      <label class="setting-label" for="proton-select">Detected Proton</label>
                    </div>
                    <p class="setting-desc">Pick an installed Proton tool (GE-Proton11-16+ recommended for FSR 4 &amp; RADV).</p>
                  </div>
                  <div class="setting-control-cell wide">
                    <div class="select-wrap">
                      <select id="proton-select" class="select-native" data-path="protonPath">
                        ${protons
                          .map(
                            p =>
                              `<option value="${esc(p.path)}"${config.paths.protonPath === p.path ? ' selected' : ''}>${esc(
                                p.name + (p.fsr4Capable ? ' · FSR 4' : '') + (p.recommended ? ' (Recommended)' : ''),
                              )}</option>`,
                          )
                          .join('')}
                      </select>
                      <span class="select-chevron">${icons.chevron}</span>
                    </div>
                  </div>
                </div>`
              : ''
          }
          ${renderPathSettingRow('protonPath')}
          ${renderPathSettingRow('winePrefix')}
          ${linuxLaunchFields.map(renderFieldByKey).join('')}
        </div>
      </div>`
      : ''
    const nvProfileRow =
      isNvidiaGpu() && !isLinuxHost()
        ? `<div class="setting-row">
            <div class="setting-info">
              <div class="setting-label-row">
                <span class="setting-label">${tx('NVIDIA Driver Shader Profile')}</span>
              </div>
              <p class="setting-desc">${tx('Changes NVIDIA driver settings. May ask for administrator approval.')}</p>
            </div>
            <div class="setting-control-cell">
              <button type="button" class="btn sm" data-process="profile">${icons.spark}<span>${tx('Apply NV Profile')}</span></button>
            </div>
          </div>`
        : ''
    host.innerHTML = `
      <div class="flat-rows">
        ${gameTabLaunchFields.map(renderFieldByKey).join('')}
      </div>
      ${protonSelectorHtml}
      ${renderAppearanceSection()}
      <div class="adv-section">
        <h3 class="adv-section-title">${isLinuxHost() ? 'Game &amp; Cache Paths' : 'Paths &amp; Driver Profile'}</h3>
        <div class="flat-rows">
          ${gameTabPathKeys.map(renderPathSettingRow).join('')}
          ${nvProfileRow}
        </div>
      </div>`
    updateChrome()
    return
  }

  // Advanced tab: search bar + Engine Tuning + Overrides + Untested 65 engine fields
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = (...parts: string[]): boolean => {
    if (!words.length) return true
    const hay = parts.map(part => `${part} ${t(part)}`).join(' ').toLowerCase()
    return words.every(w => hay.includes(w))
  }

  const filterKeys = (keys: string[], groupLabel: string, searchAliases: string): string =>
    keys
      .map(key => {
        const def = definitions.get(key)
        if (def && matches(groupLabel, searchAliases, key, def.label, def.description, friendlyDescriptions[key] ?? '', ...(segmentedTitleControls[key] ?? []).map(item => item.label), ...def.choices, ...def.choices.map(formatChoiceLabel))) {
          return renderTitleSettingRow(def)
        }
        const lf = launchFields.find(f => f.key === key)
        const choices = lf?.choices?.map(c => c[1]) ?? []
        if (lf && matches(groupLabel, searchAliases, key, lf.label, lf.description, ...choices)) {
          return renderLaunchFieldRow(lf)
        }
        return ''
      })
      .join('')

  const engineHtml = filterKeys(advancedEngineFields, 'Engine & Performance Tuning', 'engine performance tuning')
  const visibleOverrides = isNvidiaGpu()
    ? advancedOverrideFields
    : advancedOverrideFields.filter(key => !NVIDIA_ONLY_FIELDS.has(key))
  const overridesHtml =
    filterKeys(visibleOverrides, 'Overrides & Entitlements', 'overrides entitlements mfg unlocker') +
    (matches('shader replacements folder override', 'shaderReplace', t('Shader Replacements Folder')) ? renderPathSettingRow('shaderReplace') : '')

  const advancedDefs = [...definitions.values()].filter(def => def.advanced)
  let untestedCount = 0
  const untestedGroupsHtml = advancedGroups
    .map(group => {
      const defs = advancedDefs.filter(
        def =>
          advancedGroup(def) === group &&
          matches('Untested Title Graphics', 'untested engine graphics', group, def.key, def.label, def.description, ...def.choices, ...def.choices.map(formatChoiceLabel)),
      )
      if (!defs.length) return ''
      untestedCount += defs.length
      return `<div class="adv-group-title">${tx(group)} · ${defs.length}</div>
        <div class="flat-rows inset">${defs.map(renderTitleSettingRow).join('')}</div>`
    })
    .join('')

  let sections = ''
  if (engineHtml) {
    sections += `
      <div class="adv-section">
        <h3 class="adv-section-title">${tx('DLSS and performance')}</h3>
        <div class="flat-rows">${engineHtml}</div>
      </div>`
  }
  if (overridesHtml) {
    sections += `
      <div class="adv-section">
        <h3 class="adv-section-title">${tx('Overrides & Entitlements')}</h3>
        <div class="flat-rows">${overridesHtml}</div>
      </div>`
  }
  if (untestedGroupsHtml) {
    const isOpen = words.length > 0 || untestedOpen
    sections += `
      <details class="card adv-disclosure" id="advanced-disclosure"${isOpen ? ' open' : ''}>
        <summary>
          <span class="card-head-left">
            <span class="card-title">${tx('Experimental graphics')}</span>
            <span class="card-subtitle">${tx('{0} raw engine settings · host effect untested', untestedCount)}</span>
          </span>
          <span class="chevron">${icons.chevron}</span>
        </summary>
        ${untestedGroupsHtml}
      </details>`
  }

  host.innerHTML = `
    <div class="adv-search-row">
      <div class="search-wrap">
        <span class="search-icon">${icons.search}</span>
        <input type="text" class="input" id="setting-search" value="${esc(search)}"
          placeholder="${tx('Filter advanced & engine settings…')}" autocomplete="off" spellcheck="false" aria-label="${tx('Filter advanced settings')}">
        <button type="button" class="search-clear" id="search-clear" data-action="clear-search" aria-label="${tx('Clear search')}"${search ? '' : ' hidden'}>${icons.close}</button>
      </div>
      <button type="button" class="btn sm ghost" data-action="reload-settings" title="${tx('Reload settings.ini from disk')}">
        ${icons.refresh}<span>${tx('Reload INI')}</span>
      </button>
    </div>
    ${sections || `<div class="empty-state">${tx('No advanced settings match “{0}”.', search.trim())}</div>`}`
}

function renderSettings(): string {
  return `
    <div class="settings-shell">
      <div class="fefp-settings-search">
        <div class="search-wrap">
          <span class="search-icon">${icons.search}</span>
          <input type="text" class="input" id="global-setting-search" value="${esc(search)}"
            placeholder="${tx('Filter advanced & engine settings…')}" autocomplete="off" spellcheck="false" aria-label="${tx('Filter advanced settings')}">
          <button type="button" class="search-clear" id="global-search-clear" data-action="clear-search" aria-label="${tx('Clear search')}"${search ? '' : ' hidden'}>${icons.close}</button>
        </div>
        <span class="fefp-search-count" id="global-search-count"></span>
        <button type="button" class="btn sm ghost" data-action="reload-settings" title="${tx('Reload settings.ini from disk')}">
          ${icons.refresh}<span>${tx('Reload INI')}</span>
        </button>
      </div>
      <div class="tabs-row">
        <div class="underline-tabs" role="tablist" aria-label="${tx('Settings categories')}">
          ${settingsTabs
            .map(
              item => `<button type="button" class="underline-tab" role="tab" data-settings-tab="${item.id}" aria-selected="${settingsTab === item.id}">${esc(t(item.label))}</button>`,
            )
            .join('')}
        </div>
        <div class="settings-header-right">
          <span class="sync-pill" id="settings-sync-pill"><span class="dot ok"></span><span>${esc(t('Auto-saved'))}</span></span>
          <button type="button" class="link-btn quiet" id="reset-tab-btn" data-action="reset-tab">
            ${icons.revert}<span>${esc(t('Reset tab'))}</span>
          </button>
        </div>
      </div>
      <div class="settings-content" id="settings-content"></div>
    </div>`
}

function syncSliderInPlace(key: string): void {
  const current = settingValue(key)
  const slider = document.querySelector<HTMLInputElement>(`input[data-slider="${CSS.escape(key)}"]`)
  if (!slider) return
  const sl = formatSliderReadout(key, current)
  slider.value = String(sl.index)
  slider.style.setProperty('--fill', `${sl.pct}%`)
  slider.classList.toggle('is-default', sl.isDefault)
  const readout = el('slider-readout-' + key)
  if (readout) {
    readout.textContent = sl.text
    readout.classList.toggle('is-default', sl.isDefault)
  }
  const row = slider.closest<HTMLElement>('.setting-row')
  if (row) row.classList.toggle('is-modified', isTitleModified(key))
}

function refreshSettingsViewPreservingFocus(): void {
  if (tab === 'Play') {
    updateQuickGraphics()
    return
  }
  if (tab !== 'Settings') return
  const activeEl = document.activeElement
  const activeKey =
    activeEl instanceof HTMLElement
      ? activeEl.id || activeEl.dataset.segKey || activeEl.dataset.option || activeEl.dataset.setting
      : undefined
  const activeSegVal = activeEl instanceof HTMLElement ? activeEl.dataset.segValue : undefined
  drawSettingsTabContent()
  if (activeKey) {
    const nextFocus = activeSegVal
      ? document.querySelector<HTMLElement>(
          `button[data-seg-key="${CSS.escape(activeKey)}"][data-seg-value="${CSS.escape(activeSegVal)}"]`,
        )
      : el(activeKey)
    nextFocus?.focus({ preventScroll: true })
  }
}

/* ============================================================================
 * RUNTIMES VIEW
 * ============================================================================ */

function runtimeFolderFor(pkg: Package): string {
  const root = larpRootDir()
  if (!root) return ''
  return pkg.folder ? `${root}${pathSep()}${pkg.folder}` : root
}

function renderRuntimeBadgeHtml(status: string): string {
  if (status === 'Verified') return `${icons.shieldCheck}<span>${tx('SHA-256 Verified')}</span>`
  if (status === 'Downloading') return `<span class="dot live"></span><span>${tx('Downloading')}</span>`
  if (status === 'Installed') return `<span class="dot warn"></span><span>${tx('Hash Mismatch')}</span>`
  return `<span class="dot hollow"></span><span>${tx('Missing')}</span>`
}

function renderRuntimes(): string {
  const root = larpRootDir()
  const missingCount = packages.filter(p => p.status === 'Missing').length
  const verifiedCount = packages.filter(p => p.status === 'Verified').length
  const canInstallAll = missingCount > 0 && !!config.paths.larpExe

  const listHtml = packages.length
    ? packages
        .map(pkg => {
          const isDownloading = runtimeBusy && runtimeProgress?.id === pkg.id
          const status = isDownloading ? 'Downloading' : pkg.status
          const installLabel = pkg.status === 'Installed' ? t('Repair') : t('Install')
          const highlight = runtimeHighlights[pkg.id]
          const folderDisp = pkg.folder ? `${pkg.folder}${pathSep()}` : `.${pathSep()}`
          const dotCls =
            status === 'Verified'
              ? 'ok'
              : status === 'Downloading'
                ? 'live'
                : status === 'Installed'
                  ? 'warn'
                  : 'hollow'
          const missingNote = pkg.missing.length ? t('Missing: {0}', pkg.missing.join(', ')) : ''
          const mismatchNote = pkg.mismatched.length ? t('SHA-256 differs: {0}', pkg.mismatched.join(', ')) : ''

          return `
            <article class="runtime-row">
              <div class="runtime-info">
                <div class="runtime-title-line">
                  <span class="dot ${dotCls}" id="rt-dot-${esc(pkg.id)}"></span>
                  <h2 class="runtime-title">${tx(pkg.title)}</h2>
                  ${highlight ? `<span class="runtime-tag">${tx(highlight)}</span>` : ''}
                  <span class="runtime-folder-tag">${esc(folderDisp)}</span>
                </div>
                <p class="runtime-detail">${tx(pkg.detail)}</p>
                ${missingNote ? `<p class="runtime-files-note">${esc(missingNote)}</p>` : ''}
                ${mismatchNote ? `<p class="runtime-files-note">${esc(mismatchNote)}</p>` : ''}
              </div>
              <div class="runtime-actions">
                <span class="verify-badge" id="badge-${esc(pkg.id)}" data-status="${esc(status)}">${renderRuntimeBadgeHtml(status)}</span>
                ${
                  pkg.status !== 'Verified'
                    ? `<button type="button" class="btn sm primary" data-runtime="${esc(pkg.id)}" data-unavailable="${!config.paths.larpExe}">${icons.download}<span>${installLabel}</span></button>`
                    : ''
                }
                <button type="button" class="btn sm" data-runtime="import" data-package="${esc(pkg.id)}" data-unavailable="${!config.paths.larpExe}" title="${tx('Import local verified files')}">
                  ${icons.upload}<span>${tx('Import')}</span>
                </button>
                <button type="button" class="btn sm ghost" data-open-runtime-folder="${esc(pkg.id)}" ${!root ? 'disabled' : ''} title="${tx('Open {0}', runtimeFolderFor(pkg) || t('runtime folder'))}">
                  ${icons.folder}<span>${tx('Folder')}</span>
                </button>
              </div>
              <div class="runtime-progress-slot" id="progress-${esc(pkg.id)}" hidden>
                <div class="runtime-progress-meta">
                  <span id="progress-label-${esc(pkg.id)}"></span>
                  <span id="progress-pct-${esc(pkg.id)}"></span>
                </div>
                <div class="progress-track indeterminate" id="progress-track-${esc(pkg.id)}">
                  <div class="progress-fill" id="progress-fill-${esc(pkg.id)}"></div>
                </div>
              </div>
            </article>`
        })
        .join('')
    : `<div class="empty-state">${runtimeLoading ? t('Verifying local runtime SHA-256 digests…') : t('Configure fefp.exe first to inspect runtimes.')}</div>`

  return `
    <div class="runtimes-stack">
      <section class="runtimes-header-bar">
        <div class="runtimes-summary">
          <div class="runtimes-summary-top">
            <span class="card-title">${isNvidiaGpu() ? tx('Verified Runtimes & MFG-Unlocker') : tx('Runtimes')}</span>
            <span class="readiness-pill">
              <span class="dot ${verifiedCount === packages.length && packages.length > 0 ? 'ok' : 'warn'}"></span>
              <span>${tx('{0}/{1} Verified', verifiedCount, packages.length || (isLinuxHost() ? 3 : 8))}</span>
            </span>
          </div>
          <div class="runtimes-dir">
            <span class="runtimes-dir-text" title="${esc(root || t('Not configured'))}">${esc(root || t('Configure fefp.exe to set runtime directory'))}</span>
            ${root ? `<button type="button" class="btn sm icon-only ghost" data-action="copy-runtime-dir" title="${tx('Copy runtime folder path')}" aria-label="${tx('Copy runtime folder path')}">${icons.copy}</button>` : ''}
          </div>
        </div>
        <div class="runtimes-top-actions">
          <button type="button" class="btn sm" data-action="refresh-runtimes"${runtimeLoading ? ' disabled' : ''}>
            ${icons.refresh}<span>${tx('Recheck')}</span>
          </button>
          <button type="button" class="btn sm" data-open-runtime-folder="" ${!root ? 'disabled' : ''}>
            ${icons.folder}<span>${tx('Open Folder')}</span>
          </button>
          <button type="button" class="btn primary" data-runtime="all" data-unavailable="${!canInstallAll}">
            ${icons.download}<span>${missingCount > 0 ? t('Install All Missing ({0})', missingCount) : t('All Runtimes Verified')}</span>
          </button>
        </div>
      </section>

      <section class="card" id="runtime-list" aria-label="${tx('Runtime packages')}">
        ${listHtml}
      </section>

      <section class="card runtime-console-card" id="runtime-console-card"${runtimeBusy || runtimeLogs.length > 0 ? '' : ' hidden'}>
        <div class="runtime-console-head">
          <div class="runtime-console-title">
            <span class="dot ${runtimeBusy ? 'live' : 'ok'}" id="runtime-console-dot"></span>
            <span>Install Console</span>
            <span class="runtime-console-count" id="runtime-console-count">${runtimeLogs.length}</span>
          </div>
          <button type="button" class="btn sm ghost" data-action="clear-runtime-log">Clear</button>
        </div>
        <div class="runtime-console-body" id="runtime-console-body" role="log" aria-live="polite">${runtimeLogs
          .map(
            entry =>
              `<div class="runtime-log-line"><span class="runtime-log-ts">${esc(entry.ts)}</span><span class="runtime-log-pkg">[${esc(entry.id)}]</span><span class="runtime-log-msg">${esc(entry.text)}</span></div>`,
          )
          .join('')}</div>
      </section>
    </div>`
}

function appendRuntimeLogLine(entry: { ts: string; id: string; text: string }): void {
  const card = el('runtime-console-card')
  const body = el('runtime-console-body')
  const count = el('runtime-console-count')
  const dot = el('runtime-console-dot')
  if (card) card.hidden = false
  if (count) count.textContent = String(runtimeLogs.length)
  if (dot) dot.className = `dot ${runtimeBusy ? 'live' : 'ok'}`
  if (!body) return
  const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40
  const row = document.createElement('div')
  row.className = 'runtime-log-line'
  row.innerHTML = `<span class="runtime-log-ts">${esc(entry.ts)}</span><span class="runtime-log-pkg">[${esc(entry.id)}]</span><span class="runtime-log-msg">${esc(entry.text)}</span>`
  body.appendChild(row)
  while (body.childElementCount > MAX_RUNTIME_LOGS) {
    body.firstElementChild?.remove()
  }
  if (nearBottom) body.scrollTop = body.scrollHeight
}

function drawRuntimeProgress(): void {
  for (const pkg of packages) {
    const slot = el('progress-' + pkg.id)
    const badge = el('badge-' + pkg.id)
    const dot = el('rt-dot-' + pkg.id)
    if (!slot || !badge) continue

    const update = runtimeProgress
    if (runtimeBusy && update?.id === pkg.id) {
      slot.hidden = false
      badge.dataset.status = 'Downloading'
      badge.innerHTML = renderRuntimeBadgeHtml('Downloading')
      if (dot) dot.className = 'dot live'

      const labelEl = el('progress-label-' + pkg.id)
      const pctEl = el('progress-pct-' + pkg.id)
      const track = el('progress-track-' + pkg.id)
      const fill = el('progress-fill-' + pkg.id)

      const sizeText = update.total
        ? `${formatBytes(update.bytes)} / ${formatBytes(update.total)}`
        : update.bytes > 0
          ? formatBytes(update.bytes)
          : ''
      const message = backendText(update.message)
      if (labelEl) labelEl.textContent = sizeText ? `${message} · ${sizeText}` : message

      const hasTotal = update.total != null && update.total > 0
      const pct = hasTotal ? Math.min(100, Math.round((Math.min(update.bytes, update.total!) / update.total!) * 100)) : null
      if (pctEl) pctEl.textContent = pct != null ? `${pct}%` : '…'
      if (track && fill) {
        track.classList.toggle('indeterminate', !hasTotal)
        fill.style.width = pct != null ? `${pct}%` : '34%'
      }
    } else {
      slot.hidden = true
      badge.dataset.status = pkg.status
      badge.innerHTML = renderRuntimeBadgeHtml(pkg.status)
      if (dot) {
        dot.className = 'dot ' + (pkg.status === 'Verified' ? 'ok' : pkg.status === 'Installed' ? 'warn' : 'hollow')
      }
    }
  }
}

/* ============================================================================
 * CONSOLE VIEW
 * ============================================================================ */

function filteredLogs(): StoredLogLine[] {
  if (logFilter === 'all') return logLines
  return logLines.filter(line => line.category === logFilter)
}

function logFilterCounts(): { all: number; game: number; shaders: number } {
  let game = 0
  let shaders = 0
  for (const line of logLines) {
    if (line.category === 'shaders') shaders++
    else game++
  }
  return { all: logLines.length, game, shaders }
}

function formatPlainLog(line: StoredLogLine): string {
  return `[${line.timestamp}] [${line.source}] ${line.text}\n`
}

function createLogRowElement(line: StoredLogLine): HTMLDivElement {
  const row = document.createElement('div')
  row.className = 'log-row'
  row.dataset.source = line.source

  const time = document.createElement('span')
  time.className = 'log-time'
  time.textContent = line.timestamp

  const src = document.createElement('span')
  src.className = 'log-src'
  src.textContent = line.source === 'stdout' ? 'OUT' : line.source === 'stderr' ? 'ERR' : 'SYS'

  const msg = document.createElement('span')
  msg.className = 'log-msg'
  msg.textContent = line.text

  row.append(time, src, msg)
  return row
}

function updateConsoleFilterCounts(): void {
  const counts = logFilterCounts()
  const cAll = el('log-count-all')
  const cGame = el('log-count-game')
  const cShaders = el('log-count-shaders')
  if (cAll) cAll.textContent = String(counts.all)
  if (cGame) cGame.textContent = String(counts.game)
  if (cShaders) cShaders.textContent = String(counts.shaders)
  if (tab === 'Console') {
    const meta = el('topbar-meta')
    if (meta) meta.textContent = getTopbarSubtitle()
  }
}

function renderConsole(): string {
  const counts = logFilterCounts()
  return `
    <div class="console-shell">
      <div class="console-toolbar">
        <div class="pill-bar" role="group" aria-label="${tx('Console output filter')}">
          <button type="button" class="filter-pill" data-log-filter="all" aria-pressed="${logFilter === 'all'}">
            <span>${tx('All')}</span><span class="filter-pill-count" id="log-count-all">${counts.all}</span>
          </button>
          <button type="button" class="filter-pill" data-log-filter="game" aria-pressed="${logFilter === 'game'}">
            <span>${tx('Game')}</span><span class="filter-pill-count" id="log-count-game">${counts.game}</span>
          </button>
          <button type="button" class="filter-pill" data-log-filter="shaders" aria-pressed="${logFilter === 'shaders'}">
            <span>${tx('Shaders')}</span><span class="filter-pill-count" id="log-count-shaders">${counts.shaders}</span>
          </button>
        </div>
        <div class="console-actions">
          <button type="button" class="filter-pill" id="toggle-autoscroll" data-action="toggle-autoscroll" aria-pressed="${autoScroll}">
            <span>${tx('Auto-scroll')}</span>
          </button>
          <button type="button" class="btn sm" id="copy-logs-btn" data-action="copy-logs">${icons.copy}<span>${tx('Copy')}</span></button>
          <button type="button" class="btn sm" data-action="clear-logs">${tx('Clear')}</button>
          <button type="button" class="btn sm" data-action="open-logs">${icons.folder}<span>${tx('Open Logs Folder')}</span></button>
        </div>
      </div>
      <div class="console-surface">
        <div class="console-output" id="log-console" role="log" aria-label="${tx('Process output')}" tabindex="0"></div>
        <button type="button" class="btn sm primary jump-latest" id="jump-latest" data-action="jump-latest" hidden>${tx('Jump to latest')}</button>
      </div>
    </div>`
}

function appendConsoleLines(lines: StoredLogLine[], reset = false): void {
  const output = el('log-console')
  if (!output) return

  const matching = logFilter === 'all' ? lines : lines.filter(l => l.category === logFilter)

  if (reset) {
    output.replaceChildren()
    if (!matching.length) {
      output.innerHTML = `<div class="console-empty">${tx('No logs yet. Start the game or prepare shaders.')}</div>`
      return
    }
  } else {
    if (!matching.length) return
    const empty = output.querySelector('.console-empty')
    if (empty) empty.remove()
  }

  const fragment = document.createDocumentFragment()
  for (const line of matching) fragment.append(createLogRowElement(line))
  output.append(fragment)

  while (output.childElementCount > MAX_LOG_LINES) {
    output.firstElementChild?.remove()
  }

  if (autoScroll) {
    output.scrollTop = output.scrollHeight
    const jump = el('jump-latest')
    if (jump) jump.hidden = true
  }
}

/* ============================================================================
 * PALETTE STUDIO (Slide-over Drawer)
 * ============================================================================ */

function setPaletteOpen(next: boolean): void {
  paletteOpen = next
  const drawer = el('palette-drawer')
  const backdrop = el('drawer-backdrop')
  const trigger = el('palette-trigger')
  if (drawer) {
    drawer.classList.toggle('open', next)
    drawer.setAttribute('aria-hidden', String(!next))
  }
  if (backdrop) backdrop.classList.toggle('open', next)
  if (trigger) trigger.setAttribute('aria-expanded', String(next))

  if (next) {
    drawPaletteDrawer()
    window.setTimeout(() => {
      drawer?.querySelector<HTMLElement>('button, input')?.focus()
    }, 50)
  } else {
    trigger?.focus()
  }
}

function drawPaletteDrawer(): void {
  const body = el('palette-drawer-body')
  const resetBtn = el<HTMLButtonElement>('palette-reset-btn')
  if (!body) return

  const activePreset = detectActivePreset(config.theme)
  const custom = hasCustomTokenOverrides(config.theme)
  const resolved = resolveEffectiveTokens(config.theme)

  const presetsHtml = PALETTE_PRESETS.map(preset => {
    const isPressed = preset.id === activePreset && !custom
    return `
      <button type="button" class="preset-card" data-preset="${preset.id}" aria-pressed="${isPressed}">
        <span class="preset-card-left">
          <span class="preset-chip" aria-hidden="true">
            <span style="background:${preset.tokens.bg}"></span>
            <span style="background:${preset.tokens.surface}"></span>
            <span style="background:${preset.tokens.accent}"></span>
          </span>
          <span>
            <span class="preset-name">${tx(preset.name)}</span><br>
            <span class="preset-tagline">${tx(preset.tagline)}</span>
          </span>
        </span>
        <span class="preset-check">${icons.check}</span>
      </button>`
  }).join('')

  const coreHtml = CORE_TOKEN_KEYS.map(key => {
    const meta = THEME_TOKENS.find(t => t.key === key)!
    const val = resolved[key]
    return `
      <div class="swatch-field">
        <span class="swatch-field-label">${tx(meta.label)}</span>
        <div class="swatch-input-row">
          <input type="color" class="swatch-picker" data-swatch-picker="${key}" value="${val}" aria-label="${tx('{0} color picker', t(meta.label))}">
          <input type="text" class="swatch-hex" data-swatch-hex="${key}" value="${val}" maxlength="7" spellcheck="false" aria-label="${tx('{0} hex', t(meta.label))}">
        </div>
      </div>`
  }).join('')

  const allTokensHtml = THEME_TOKENS.map(meta => {
    const val = resolved[meta.key]
    return `
      <div class="token-row">
        <span class="token-row-label" title="--${meta.key}">${tx(meta.label)}</span>
        <input type="color" class="swatch-picker" data-swatch-picker="${meta.key}" value="${val}" aria-label="${tx('{0} picker', t(meta.label))}">
        <input type="text" class="swatch-hex" data-swatch-hex="${meta.key}" value="${val}" maxlength="7" spellcheck="false" aria-label="${tx('{0} hex', t(meta.label))}">
      </div>`
  }).join('')

  body.innerHTML = `
    <div>
      <div class="drawer-section-label">${tx('Color Presets')}</div>
      <div class="preset-list">${presetsHtml}</div>
    </div>
    <div>
      <div class="drawer-section-label">${tx('Quick Swatches')}</div>
      <div class="swatch-grid">${coreHtml}</div>
    </div>
    <details class="tokens-disclosure" id="palette-tokens-disclosure"${tokensOpen ? ' open' : ''}>
      <summary>
        <span>${tx('All 14 CSS Tokens')}</span>
        <span class="chevron">${icons.chevron}</span>
      </summary>
      <div class="token-list">${allTokensHtml}</div>
    </details>`

  if (resetBtn) {
    resetBtn.textContent = custom ? t('Reset Overrides') : t('Reset Default')
    resetBtn.disabled = !custom && activePreset === 'sumud'
  }
}

function applyTokenColorChange(tokenKey: string, hexValue: string, fromCoreAccent = false): void {
  const normalized = normalizeHex(hexValue)
  if (!isValidHex(normalized)) return

  if (detectActivePreset(config.theme) === 'ink') {
    const inkTokens = getPreset('ink').tokens
    config.theme.colors = { ...inkTokens, ...config.theme.colors }
  }

  config.theme.colors[tokenKey] = normalized

  if (fromCoreAccent && tokenKey === 'accent') {
    const autoInk = contrastInkForHex(normalized)
    config.theme.colors['accent-fg'] = autoInk
    for (const input of document.querySelectorAll<HTMLInputElement>(
      `[data-swatch-picker="accent-fg"], [data-swatch-hex="accent-fg"]`,
    )) {
      input.value = autoInk
      input.removeAttribute('aria-invalid')
    }
  }

  for (const input of document.querySelectorAll<HTMLInputElement>(
    `[data-swatch-picker="${CSS.escape(tokenKey)}"], [data-swatch-hex="${CSS.escape(tokenKey)}"]`,
  )) {
    if (document.activeElement !== input) input.value = normalized
    input.removeAttribute('aria-invalid')
  }

  applyThemeToDocument(config.theme)
  updatePaletteTrigger()

  const activePreset = detectActivePreset(config.theme)
  const custom = hasCustomTokenOverrides(config.theme)
  for (const btn of document.querySelectorAll<HTMLButtonElement>('.preset-card[data-preset]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.preset === activePreset && !custom))
  }
  const resetBtn = el<HTMLButtonElement>('palette-reset-btn')
  if (resetBtn) {
    resetBtn.textContent = custom ? t('Reset Overrides') : t('Reset Default')
    resetBtn.disabled = !custom && activePreset === 'sumud'
  }

  scheduleColorSave()
}

/* ============================================================================
 * Main View Renderer
 * ============================================================================ */

function renderPane(): void {
  const canvas = el('canvas')
  const pane = el('pane')
  if (!canvas || !pane) return

  canvas.classList.toggle('is-console', tab === 'Console')
  pane.setAttribute('aria-labelledby', 'tab-' + tab)

  switch (tab) {
    case 'Play':
      pane.innerHTML = renderPlay()
      break
    case 'Setup':
      pane.innerHTML = renderSetup()
      break
    case 'Settings':
      pane.innerHTML = renderSettings()
      drawSettingsTabContent()
      break
    case 'Runtimes':
      pane.innerHTML = renderRuntimes()
      drawRuntimeProgress()
      break
    case 'Console':
      pane.innerHTML = renderConsole()
      appendConsoleLines(logLines, true)
      wireConsoleScroll()
      break
  }

  updateChrome()
}

function wireConsoleScroll(): void {
  const output = el('log-console')
  if (!output) return
  output.addEventListener('scroll', () => {
    const atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 36
    const jump = el('jump-latest')
    if (!atBottom && autoScroll) {
      autoScroll = false
      const btn = el('toggle-autoscroll')
      if (btn) btn.setAttribute('aria-pressed', 'false')
      if (jump) jump.hidden = false
    } else if (atBottom && !autoScroll) {
      if (jump) jump.hidden = true
    }
  })
}

/* ============================================================================
 * Backend Data Sync & IPC Actions
 * ============================================================================ */

async function refreshReady(): Promise<void> {
  const allKeys: (keyof Paths)[] = ['gameDir', 'larpExe', 'dataDir', 'cacheDir', 'bindings', 'shaderReplace', 'protonPath', 'winePrefix']
  const requiredKeys: (keyof Paths)[] = ['gameDir', 'larpExe', 'dataDir', 'cacheDir']
  const snapshot = allKeys.map(k => config.paths[k])

  const results = await Promise.allSettled(
    allKeys.map((key, i) => invoke<void>('check_path', { key, path: snapshot[i] })),
  )

  if (allKeys.some((k, i) => config.paths[k] !== snapshot[i])) return

  const wasReady = ready
  allKeys.forEach((key, i) => {
    const field = pathFields.find(f => f.key === key)!
    const raw = snapshot[i]
    const res = results[i]
    if (res.status === 'fulfilled') {
      if (field.optional && !raw) {
        pathStates[key] = {
          state: 'optional',
          detail: key === 'shaderReplace' || key === 'protonPath' || key === 'winePrefix' ? 'Auto' : 'Optional',
        }
      } else {
        pathStates[key] = { state: 'ok', detail: field.optional ? 'Active' : 'Ready' }
      }
    } else {
      const reason = String(res.reason ?? 'Invalid path')
      pathStates[key] = {
        state: raw ? 'error' : 'missing',
        detail: raw ? reason : 'Not set',
      }
    }
  })

  ready = requiredKeys.every(k => pathStates[k].state === 'ok')
  if (tab === 'Play' && (wasReady !== ready || !ready)) {
    renderPane()
  } else if (tab === 'Play') {
    updateFactsBar()
    updateChrome()
  } else if (tab === 'Settings' && (settingsTab === 'game' || settingsTab === 'advanced')) {
    drawSettingsTabContent()
    updateChrome()
  } else {
    updateChrome()
  }
}

async function refreshSettings(report = false): Promise<void> {
  if (savingCount > 0 || Object.keys(pendingSettingWrites).length > 0 || !config.paths.dataDir) return
  const request = ++settingsRequest
  try {
    const snapshot = await invoke<Values>('load_settings', { dataDir: config.paths.dataDir })
    if (request !== settingsRequest) return
    const changed = JSON.stringify(snapshot) !== JSON.stringify(values)
    values = snapshot
    if (changed) {
      if (tab === 'Play') updateQuickGraphics()
      else if (tab === 'Settings') refreshSettingsViewPreservingFocus()
    }
    if (report) setNotice(t('Reloaded settings.ini from disk.'))
  } catch (error) {
    if (report && request === settingsRequest) setNotice(error, true)
  }
}

async function changePath(key: keyof Paths | 'mfgUnlocker', value: string): Promise<void> {
  const previous = key === 'mfgUnlocker' ? config.launch.mfgUnlocker : config.paths[key]
  if (value === previous) return
  const input = el<HTMLInputElement>('path-' + key)
  try {
    await invoke<void>('check_path', { key, path: value })
    if (key === 'dataDir') await flushSettingWrites()
    if (key === 'mfgUnlocker') config.launch.mfgUnlocker = value
    else config.paths[key] = value
    if (input) input.value = input.title = value
    setNotice()
    await saveConfig(key === 'mfgUnlocker' ? t('Custom MFG DLL') : pathFields.find(f => f.key === key)?.label)

    if (key === 'dataDir') {
      settingsRequest++
      values = {}
      await refreshSettings()
      if (previous) {
        setNotice(t('Data folder changed. Existing saves in "{0}" were not moved — use PC Setup → Import Saves if you want to copy them here.', previous))
      }
    }
    if (key === 'bindings' || key === 'gameDir') {
      bindingsState = undefined
      await refreshBindings()
    }
    if (key === 'larpExe') {
      packages = []
      runtimesChecked = false
      runtimeRequest++
      void refreshRuntimes(tab === 'Runtimes')
    }
    if (tab === 'Settings') drawSettingsTabContent()
    await refreshReady()
  } catch (error) {
    if (input && (key === 'mfgUnlocker' ? config.launch.mfgUnlocker : config.paths[key]) === previous) {
      input.value = previous
    }
    setNotice(error, true)
  }
}

async function pickPath(key: keyof Paths | 'mfgUnlocker'): Promise<void> {
  const field = pathFields.find(f => f.key === key)
  const ext = key === 'mfgUnlocker' ? 'dll' : field?.ext
  const current = key === 'mfgUnlocker' ? config.launch.mfgUnlocker : config.paths[key]
  const chosen = await open({
    title: t('Select {0}', t(field?.label ?? 'MFG-Unlocker DLL')),
    directory: !ext,
    multiple: false,
    defaultPath: current || undefined,
    filters: ext ? [{ name: t('{0} files', ext.toUpperCase()), extensions: [ext] }] : undefined,
  })
  if (typeof chosen === 'string') await changePath(key, chosen)
}

async function launchProcess(kind: ProcessKind): Promise<void> {
  if (isBusyProcess() || runtimeBusy) return
  if (kind === 'play' && !ready) return
  starting = true
  resetLiveMetrics(kind)
  updateChrome()
  setNotice()

  try {
    await flushSettingWrites()
    await Promise.all([configQueue, settingsQueue])
    await invoke<void>('start_process', { config, kind, changes: {} })
  } catch (error) {
    telemetry.startedAt = null
    setNotice(error, true)
  } finally {
    starting = false
    updateChrome()
  }
}

async function stopProcess(): Promise<void> {
  if (stopping || !process?.active) return
  stopping = true
  updateChrome()
  try {
    await invoke<void>('stop_process')
  } catch (error) {
    stopping = false
    setNotice(error, true)
    updateChrome()
  }
}

async function refreshRuntimes(rerender = true): Promise<void> {
  const request = ++runtimeRequest
  runtimeLoading = true
  if (rerender && tab === 'Runtimes') renderPane()
  try {
    const next = await invoke<Package[]>('runtime_status', { larpExe: config.paths.larpExe })
    if (request === runtimeRequest) {
      packages = next
      runtimesChecked = true
    }
  } catch (error) {
    if (request === runtimeRequest && rerender) setNotice(error, true)
  } finally {
    if (request === runtimeRequest) {
      runtimeLoading = false
      if (tab === 'Runtimes') renderPane()
      else if (tab === 'Play') {
        updateQuickGraphics()
        updateFactsBar()
      } else if (tab === 'Settings' && settingsTab === 'upscaling') {
        drawSettingsTabContent()
        updateChrome()
      } else {
        updateChrome()
      }
    }
  }
}

async function installRuntimeIds(ids: string[]): Promise<void> {
  if (runtimeBusy || isBusyProcess() || !config.paths.larpExe || !ids.length) return
  runtimeBusy = true
  runtimeRequest++
  runtimeLoading = false
  setNotice()
  updateChrome()

  try {
    const larpExe = config.paths.larpExe
    for (const id of ids) {
      runtimeProgress = { id, message: t('Installing {0}…', id), bytes: 0, total: null }
      updateChrome()
      drawRuntimeProgress()
      packages = await invoke<Package[]>('install_runtimes', { larpExe, id })
    }
    runtimesChecked = true
    setNotice(t('Installed and verified DLSS Frame Gen + MFG-Unlocker runtimes.'))
  } catch (error) {
    setNotice(error, true)
    await refreshRuntimes(false)
  } finally {
    runtimeBusy = false
    runtimeProgress = undefined
    if (tab === 'Runtimes') renderPane()
    else if (tab === 'Play') {
      updateQuickGraphics()
      updateFactsBar()
    } else if (tab === 'Settings') {
      drawSettingsTabContent()
      updateChrome()
    } else {
      updateChrome()
    }
  }
}

async function runRuntimeAction(act: string, id?: string): Promise<void> {
  if (runtimeBusy || isBusyProcess() || !config.paths.larpExe) return
  let files: string[] = []
  if (act === 'import') {
    const selection = await open({
      title: t('Import runtime files'),
      multiple: true,
      filters: [{ name: t('Runtime files'), extensions: ['dll', 'zip', 'nupkg', 'txt'] }],
    })
    files = Array.isArray(selection) ? selection : selection ? [selection] : []
    if (!files.length || runtimeBusy || isBusyProcess()) return
  }

  runtimeBusy = true
  runtimeRequest++
  runtimeLoading = false
  runtimeProgress = {
    id: id ?? (act === 'all' ? '' : act),
    message: 'Preparing…',
    bytes: 0,
    total: null,
  }
  if (tab !== 'Runtimes') {
    selectTab('Runtimes')
  }
  updateChrome()
  drawRuntimeProgress()
  const consoleCard = el('runtime-console-card')
  if (consoleCard) consoleCard.hidden = false
  setNotice()

  try {
    const larpExe = config.paths.larpExe
    packages =
      act === 'import'
        ? await invoke<Package[]>('import_runtime', { larpExe, id, files })
        : await invoke<Package[]>('install_runtimes', { larpExe, id: act === 'all' ? null : act })
    runtimesChecked = true
    setNotice(act === 'import' ? t('Verified and imported runtime files.') : t('Runtime installation complete.'))
  } catch (error) {
    setNotice(error, true)
    await refreshRuntimes(false)
  } finally {
    runtimeBusy = false
    runtimeProgress = undefined
    if (tab === 'Runtimes') renderPane()
    else if (tab === 'Play') {
      updateQuickGraphics()
      updateFactsBar()
    } else if (tab === 'Settings') {
      drawSettingsTabContent()
      updateChrome()
    } else {
      updateChrome()
    }
  }
}

async function openRuntimeFolderDialog(pkgId: string): Promise<void> {
  const root = larpRootDir()
  if (!root) return
  const pkg = packages.find(p => p.id === pkgId)
  const targetDir = pkg && pkg.status !== 'Missing' && pkg.folder ? `${root}${pathSep()}${pkg.folder}` : root
  try {
    await open({
      title: pkg ? `${t(pkg.title)} — ${targetDir}` : t('Runtime Directory — {0}', root),
      directory: true,
      multiple: false,
      defaultPath: targetDir,
    })
  } catch {
    await open({
      title: t('Runtime Directory — {0}', root),
      directory: true,
      multiple: false,
      defaultPath: root,
    })
  }
}

/* ============================================================================
 * Settings Mutation & Presets
 * ============================================================================ */

function setLaunchOptionValue(key: keyof LaunchOptions, value: string | boolean | number | null): void {
  Object.assign(config.launch, { [key]: value })
  const field = launchFields.find(f => f.key === key)
  const label = key === 'resolution' ? t('Resolution') : t(field?.label ?? key)
  const valStr = typeof value === 'boolean' ? (value ? t('On') : t('Off')) : value == null ? t('Default') : t(formatChoiceLabel(String(value)))
  void saveConfig(`${label}: ${valStr}`).catch(() => undefined)
  refreshSettingsViewPreservingFocus()
}

function handleLaunchInput(target: HTMLInputElement | HTMLSelectElement, key: keyof LaunchOptions): void {
  if (!target.reportValidity()) return
  const field = launchFields.find(f => f.key === key)
  let value: string | boolean | number | null = target.value
  if (target instanceof HTMLInputElement) {
    if (target.type === 'checkbox') value = target.checked
    else if (target.type === 'number') value = target.value === '' ? null : target.valueAsNumber
  } else if (key === 'subrenderWorkers') {
    value = Number(target.value)
  }
  if (
    typeof value === 'number' &&
    (!Number.isFinite(value) || (field?.control === 'integer' && !Number.isSafeInteger(value)))
  ) {
    setNotice(t('Enter a valid number for {0}.', field?.label ?? key), true)
    return
  }
  setLaunchOptionValue(key, value)
}

function applyBestPreset(): void {
  const nvidia = isNvidiaGpu()
  if (nvidia) {
    config.launch.useMfgUnlocker = true
    void saveConfig(t('MFG-Unlocker: On')).catch(() => undefined)
    pendingSettingWrites.upscaler = 'dlss'
    pendingSettingWrites.upscaler_mode = 'quality'
    pendingSettingWrites.frame_generation = '2x'
    pendingSettingWrites.frame_generator = 'dlss'
    pendingSettingWrites.reflex = 'on'
    values.upscaler = 'dlss'
    values.upscaler_mode = 'quality'
    values.frame_generation = '2x'
    values.frame_generator = 'dlss'
    values.reflex = 'on'
    void flushSettingWrites(t('DLSS Quality + DLSS FG 2× + Reflex'))
  } else {
    if (isLinuxHost() && isAmdGpu() && !config.launch.fsr4Upgrade) {
      config.launch.fsr4Upgrade = true
      void saveConfig('FSR 4 Upgrade: On').catch(() => undefined)
    }
    chosenProfileEngine = 'fsr'
    pendingSettingWrites.upscaler = 'fsr'
    pendingSettingWrites.upscaler_mode = 'quality'
    pendingSettingWrites.frame_generation = '2x'
    pendingSettingWrites.frame_generator = 'fsr'
    if (isAmdGpu()) {
      pendingSettingWrites.anti_lag = 'on'
      values.anti_lag = 'on'
    }
    values.upscaler = 'fsr'
    values.upscaler_mode = 'quality'
    values.frame_generation = '2x'
    values.frame_generator = 'fsr'
    void flushSettingWrites(isAmdGpu() && isLinuxHost() ? 'FSR 4 Quality + FSR FG 2×' : t('FSR Quality + FSR FG 2×'))
  }
  refreshSettingsViewPreservingFocus()
}

async function resetActiveSettingsTab(): Promise<void> {
  if (settingsTab === 'keybinds') {
    capturingBind = null
    savingCount++
    updateSyncPill()
    try {
      const payload = await invoke<BindingsPayload>('reset_bindings', {
        bindingsPath: config.paths.bindings,
        gameDir: config.paths.gameDir,
      })
      bindingsState = payload.bindings
      bindingsPath = payload.path
      bindingsExists = payload.exists
      bindingsError = undefined
      if (!config.paths.bindings && payload.path) {
        config.paths.bindings = payload.path
        await invoke<void>('save_config', { config })
      }
      drawSettingsTabContent()
      flashSaved(t('Keybinds reset'))
    } catch (error) {
      setNotice(error, true)
    } finally {
      savingCount = Math.max(0, savingCount - 1)
      updateSyncPill()
    }
    return
  }

  const resetKeys = (keys: string[]) => {
    let launchChanged = false
    for (const key of keys) {
      if (key === 'resolution') {
        config.launch.resolution = boot.defaultLaunch.resolution
        launchChanged = true
        continue
      }
      const def = definitions.get(key)
      if (def && !def.launchOnly) {
        delete values[key]
        pendingSettingWrites[key] = 'default'
      } else if (key in boot.defaultLaunch) {
        Object.assign(config.launch, { [key]: boot.defaultLaunch[key as keyof LaunchOptions] })
        launchChanged = true
      }
    }
    return launchChanged
  }

  let launchChanged = false
  let tabLabel = ''
  if (settingsTab === 'graphics') {
    tabLabel = 'Graphics'
    launchChanged = resetKeys([...graphicsTabFields, ...postfxFields, ...worldFields])
  } else if (settingsTab === 'upscaling') {
    tabLabel = 'Upscaling & Frame Gen'
    launchChanged = resetKeys(upscalingTabFields)
  } else if (settingsTab === 'advanced') {
    tabLabel = 'Advanced'
    const allAdv = [
      ...advancedEngineFields,
      ...advancedOverrideFields,
      ...[...definitions.values()].filter(d => d.advanced).map(d => d.key),
    ]
    launchChanged = resetKeys(allAdv)
  }

  drawSettingsTabContent()
  if (launchChanged) await saveConfig(t('{0} reset', t(tabLabel)))
  await flushSettingWrites(t('{0} reset', t(tabLabel)))
}

/* ============================================================================
 * PC Setup
 * ============================================================================ */

let setupChecks: SetupCheck[] = []
let setupLoading = false
let setupBusy: string | null = null
let setupResults: Record<string, string> = {}
let saveSources: SaveSource[] | null = null
let savesExtra: string | null = null

/** Mirrors `pcsetup::recommended_preset` (Rust): console and texture detail by VRAM. */
function recommendedPreset(): { console: string; texture: string } | null {
  const gb = (hardware?.vramBytes ?? 0) / 2 ** 30
  if (gb <= 0) return null
  if (gb < 7) return { console: 'series-s', texture: '2 levels down' }
  if (gb < 11) return { console: 'series-s', texture: 'default' }
  return null
}

async function refreshSetup(): Promise<void> {
  if (setupLoading) return
  setupLoading = true
  if (tab === 'Setup') renderPane()
  try {
    const [checks, saves] = await Promise.all([
      invoke<SetupCheck[]>('pc_checks', {
        config,
        console: config.launch.console,
        texture: settingValue('texture_detail'),
      }),
      config.paths.dataDir
        ? invoke<SaveSource[]>('find_saves', { dataDir: config.paths.dataDir, extra: savesExtra })
        : Promise.resolve([] as SaveSource[]),
    ])
    setupChecks = checks
    saveSources = saves
  } catch (error) {
    setNotice(error, true)
  } finally {
    setupLoading = false
    if (tab === 'Setup') renderPane()
    updateSetupBadge()
  }
}

function updateSetupBadge(): void {
  const badge = el('nav-badge-setup')
  if (!badge) return
  const problems = setupChecks.filter(c => c.status === 'bad' || c.status === 'warn').length
  badge.hidden = problems === 0
  badge.textContent = String(problems)
}

async function applySetupFix(id: string): Promise<boolean> {
  setupBusy = id
  if (tab === 'Setup') renderPane()
  try {
    if (id === 'preset') {
      const preset = recommendedPreset()
      if (preset) {
        if (config.launch.console !== preset.console) {
          config.launch.console = preset.console
          await saveConfig(t('Console: Series S'))
        }
        if (preset.texture !== 'default' && settingValue('texture_detail') !== preset.texture) {
          saveTitleSetting('texture_detail', preset.texture, t('Texture Detail'))
          await flushSettingWrites(t('Recommended settings'))
        }
      }
      setupResults[id] = t('Recommended settings applied.')
    } else if (id === 'gpu') {
      await invoke<void>('open_link', { name: 'larpcity-releases' })
    } else if (id === 'driver') {
      await invoke<void>('open_link', { name: 'nvidia-driver' })
    } else {
      setupResults[id] = await invoke<string>('pc_fix', { config, id })
    }
    return true
  } catch (error) {
    setupResults[id] = String(error)
    return false
  } finally {
    setupBusy = null
  }
}

// Opening links and removing files require an explicit click on their own row.
function isBulkSetupFix(check: SetupCheck): boolean {
  return Boolean(check.fix) && !['gpu', 'driver', 'shaders'].includes(check.id)
}

async function applyAllSetupFixes(): Promise<void> {
  const fixable = setupChecks.filter(isBulkSetupFix)
  const errors: string[] = []
  for (const check of fixable) {
    if (!await applySetupFix(check.id)) errors.push(backendText(setupResults[check.id]))
  }
  await refreshSetup()
  if (errors.length) {
    setNotice(errors.join('\n'), true)
    return
  }
  const reboot = fixable.some(c => c.reboot)
  setNotice(
    reboot
      ? isLinuxHost()
        ? 'Recommended fixes applied. Restart your session if required.'
        : t('Recommended fixes applied. Restart Windows so the pagefile / GPU scheduling changes take effect.')
      : t('Recommended fixes applied.'),
  )
}

function renderSetupRow(check: SetupCheck): string {
  const dot = check.status === 'ok' ? 'ok' : check.status === 'info' ? 'hollow' : 'warn'
  const label = check.status === 'ok' ? t('OK') : check.status === 'bad' ? t('Fix needed') : check.status === 'warn' ? t('Recommended') : t('Info')
  const busy = setupBusy === check.id
  const result = setupResults[check.id]
  const flags = [check.admin ? t('asks for admin') : '', check.reboot ? t('needs a restart') : ''].filter(Boolean).join(' · ')
  return `
    <article class="runtime-row setup-row" data-status="${esc(check.status)}">
      <div class="runtime-info">
        <div class="runtime-title-line">
          <span class="dot ${dot}"></span>
          <h2 class="runtime-title">${tx(check.title)}</h2>
          <span class="runtime-tag setup-tag-${esc(check.status)}">${esc(label)}</span>
        </div>
        <p class="runtime-detail">${esc(backendText(check.detail))}</p>
        ${result ? `<p class="runtime-files-note">${esc(backendText(result))}</p>` : ''}
      </div>
      <div class="runtime-actions">
        ${
          check.fix
            ? `<button type="button" class="btn sm ${check.status === 'bad' ? 'primary' : ''}" data-action="setup-fix" data-fix="${esc(check.id)}"${busy || setupBusy ? ' disabled' : ''} title="${esc(flags)}">
                ${busy ? icons.refresh : icons.check}<span>${esc(busy ? t('Applying…') : t(check.fix))}</span>
              </button>`
            : ''
        }
        ${flags && check.fix ? `<span class="setup-flags">${esc(flags)}</span>` : ''}
      </div>
    </article>`
}

function renderSaves(): string {
  if (!config.paths.dataDir) return ''
  const list = saveSources ?? []
  const rows = list.length
    ? list
        .map(src => {
          const when = src.newest ? new Date(src.newest * 1000).toLocaleString(getLanguage()) : t('unknown date')
          return `
            <article class="runtime-row">
              <div class="runtime-info">
                <div class="runtime-title-line">
                  <span class="dot ok"></span>
                  <h2 class="runtime-title">${tx(src.label)}</h2>
                  <span class="runtime-tag">${tx('Saves: {0}', src.slots)}</span>
                </div>
                <p class="runtime-detail">${tx('{0} · newest {1}', src.dataDir, when)}</p>
                ${setupResults['saves:' + src.dataDir] ? `<p class="runtime-files-note">${esc(setupResults['saves:' + src.dataDir])}</p>` : ''}
              </div>
              <div class="runtime-actions">
                <button type="button" class="btn sm primary" data-action="saves-import" data-source="${esc(src.dataDir)}"${setupBusy ? ' disabled' : ''}>
                  ${icons.download}<span>${tx('Import saves')}</span>
                </button>
              </div>
            </article>`
        })
        .join('')
    : `<div class="empty-state">${saveSources === null ? t('Looking for LarpCity saves…') : t('No LarpCity saves found automatically. Pick the LarpCity folder (the one with larp.exe or its data folder).')}</div>`
  return `
    <section class="runtimes-header-bar">
      <div class="runtimes-summary">
        <div class="runtimes-summary-top">
          <span class="card-title">${tx('Coming from LarpCity?')}</span>
        </div>
        <p class="runtime-detail">${tx('Bring your story saves over. Your current FEFP saves are backed up first, never deleted.')}</p>
      </div>
      <div class="runtimes-top-actions">
        <button type="button" class="btn sm" data-action="saves-browse">${icons.folder}<span>${tx('Pick folder')}</span></button>
      </div>
    </section>
    <section class="card" aria-label="${tx('LarpCity saves')}">${rows}</section>`
}

function renderSetup(): string {
  const problems = setupChecks.filter(c => c.status === 'bad' || c.status === 'warn')
  const fixable = setupChecks.filter(isBulkSetupFix)
  const needsAdmin = fixable.some(c => c.admin)
  const list = setupChecks.length
    ? setupChecks.map(renderSetupRow).join('')
    : `<div class="empty-state">${setupLoading ? t('Checking your PC…') : t('Press Recheck to check your PC.')}</div>`
  return `
    <div class="runtimes-stack">
      <section class="runtimes-header-bar">
        <div class="runtimes-summary">
          <div class="runtimes-summary-top">
            <span class="card-title">${tx('PC Setup')}</span>
            <span class="readiness-pill">
              <span class="dot ${problems.length ? 'warn' : setupChecks.length ? 'ok' : 'hollow'}"></span>
              <span>${setupLoading ? t('Checking…') : problems.length ? t('{0} to look at', problems.length) : setupChecks.length ? t('Checks complete') : t('Not checked')}</span>
            </span>
          </div>
          <p class="runtime-detail">${needsAdmin ? tx('Some fixes ask for administrator approval once. ') : ''}${tx('Nothing changes until you press a button.')}</p>
        </div>
        <div class="runtimes-top-actions">
          <button type="button" class="btn sm" data-action="setup-recheck"${setupLoading ? ' disabled' : ''}>${icons.refresh}<span>${tx('Recheck')}</span></button>
          <button type="button" class="btn primary" data-action="setup-apply-all"${!fixable.length || setupBusy || setupLoading ? ' disabled' : ''}>
            ${icons.check}<span>${fixable.length ? t('Apply all recommended ({0})', fixable.length) : t('No automatic fixes')}</span>
          </button>
        </div>
      </section>
      <section class="card" aria-label="${tx('PC checks')}">${list}</section>
      ${renderSaves()}
    </div>`
}

function selectTab(next: Tab, focus = false): void {
  if (tab !== next) {
    tab = next
    if (notice && !notice.error) setNotice()
    renderPane()
    const canvas = el('canvas')
    if (canvas) canvas.scrollTop = 0
    if (tab === 'Settings' || tab === 'Play') void refreshSettings()
    if (tab === 'Runtimes' && !runtimeBusy) void refreshRuntimes()
    if (tab === 'Setup') void refreshSetup()
  }
  if (focus) el('tab-' + next)?.focus()
}

/* ============================================================================
 * Named Actions
 * ============================================================================ */

async function runAction(name: string, triggerBtn?: HTMLButtonElement): Promise<void> {
  switch (name) {
    case 'dismiss-notice':
      setNotice()
      break
    case 'notice-open-setup':
      selectTab('Setup')
      break
    case 'notice-open-graphics':
      settingsTab = 'graphics'
      selectTab('Settings')
      break
    case 'hero-play':
    case 'topbar-launch':
      if (process?.active) await stopProcess()
      else await launchProcess('play')
      break
    case 'stop-process':
      await stopProcess()
      break
    case 'rail-status':
      if (runtimeBusy) selectTab('Runtimes')
      else if (process?.active || process?.failed) selectTab('Console')
      else selectTab('Play')
      break
    case 'clear-runtime-log':
      runtimeLogs = []
      if (tab === 'Runtimes') renderPane()
      break
    case 'open-palette':
      setPaletteOpen(!paletteOpen)
      break
    case 'close-palette':
      setPaletteOpen(false)
      break
    case 'open-about': {
      const m = el('about-modal')
      if (m) m.hidden = false
      break
    }
    case 'close-about': {
      const m = el('about-modal')
      if (m) m.hidden = true
      break
    }
    case 'rescan-protons': {
      protons = await invoke<ProtonInstall[]>('list_protons').catch(() => [])
      updateFefpHeroDeck()
      if (tab === 'Settings' && settingsTab === 'game') drawSettingsTabContent()
      setNotice(`Found ${protons.length} Proton installation${protons.length === 1 ? '' : 's'}.`)
      break
    }
    case 'clear-shader-cache': {
      if (isBusyProcess()) {
        setNotice('Stop the game before clearing the shader cache.', true)
        break
      }
      const removed = await invoke<number>('clear_shader_cache', { cacheDir: config.paths.cacheDir })
      setNotice(`Cleared ${removed} shader cache ${removed === 1 ? 'entry' : 'entries'}.`)
      break
    }
    case 'win-min':
      await getCurrentWindow().minimize()
      break
    case 'win-max':
      await getCurrentWindow().toggleMaximize()
      await syncWindowMaxState()
      break
    case 'win-close':
      await getCurrentWindow().close()
      break
    case 'palette-reset': {
      const activePreset = detectActivePreset(config.theme)
      const custom = hasCustomTokenOverrides(config.theme)
      config.theme = custom ? buildThemeForPreset(activePreset) : buildThemeForPreset('sumud')
      applyThemeToDocument(config.theme)
      drawPaletteDrawer()
      updatePaletteTrigger()
      await saveConfig()
      break
    }
    case 'palette-copy': {
      const css = formatCssTokensSnippet(config.theme)
      await navigator.clipboard.writeText(css)
      if (triggerBtn) {
        const prev = triggerBtn.innerHTML
        triggerBtn.innerHTML = `${icons.check}<span>${tx('Copied')}</span>`
        window.clearTimeout(copyFeedbackTimer)
        copyFeedbackTimer = window.setTimeout(() => {
          triggerBtn.innerHTML = prev
        }, 1600)
      }
      break
    }
    case 'clear-search': {
      search = ''
      const inp = el<HTMLInputElement>('global-setting-search') ?? el<HTMLInputElement>('setting-search')
      if (inp) {
        inp.value = ''
        inp.focus()
      }
      drawSettingsTabContent()
      break
    }
    case 'apply-best-preset':
      applyBestPreset()
      break
    case 'install-dlss-fg': {
      const stack = dlssFgStackState()
      const toInstall = stack.missingIds.length ? stack.missingIds : ['streamline', 'mfg']
      await installRuntimeIds(toInstall)
      if (isNvidiaGpu()) {
        applyBestPreset()
      }
      break
    }
    case 'reload-settings':
      await refreshSettings(true)
      break
    case 'reload-bindings':
      capturingBind = null
      await refreshBindings(true)
      break
    case 'reset-tab':
      await resetActiveSettingsTab()
      break
    case 'refresh-runtimes':
      await refreshRuntimes()
      break
    case 'copy-runtime-dir': {
      const dir = larpRootDir()
      if (!dir) break
      await navigator.clipboard.writeText(dir)
      setNotice(t('Copied runtime directory path.'))
      break
    }
    case 'toggle-autoscroll': {
      autoScroll = !autoScroll
      if (triggerBtn) triggerBtn.setAttribute('aria-pressed', String(autoScroll))
      if (autoScroll) {
        const output = el('log-console')
        if (output) output.scrollTop = output.scrollHeight
        const jump = el('jump-latest')
        if (jump) jump.hidden = true
      }
      break
    }
    case 'jump-latest': {
      autoScroll = true
      const toggleBtn = el('toggle-autoscroll')
      if (toggleBtn) toggleBtn.setAttribute('aria-pressed', 'true')
      const output = el('log-console')
      if (output) output.scrollTop = output.scrollHeight
      const jump = el('jump-latest')
      if (jump) jump.hidden = true
      break
    }
    case 'copy-logs': {
      const visible = filteredLogs()
      if (!visible.length) break
      await navigator.clipboard.writeText(visible.map(formatPlainLog).join(''))
      if (triggerBtn) {
        const prev = triggerBtn.innerHTML
        triggerBtn.innerHTML = `${icons.check}<span>${tx('Copied')}</span>`
        window.setTimeout(() => {
          triggerBtn.innerHTML = prev
        }, 1400)
      }
      break
    }
    case 'clear-logs':
      logLines = []
      updateConsoleFilterCounts()
      appendConsoleLines([], true)
      setNotice()
      break
    case 'open-logs':
      await invoke<void>('open_logs')
      break
    case 'open-link':
      await invoke<void>('open_link', { name: triggerBtn?.dataset.link ?? '' })
      break
    case 'setup-recheck':
      setupResults = {}
      await refreshSetup()
      break
    case 'setup-pagefile':
      if (setupChecks.some(c => c.id === 'pagefile' && c.fix)) {
        const ok = await applySetupFix('pagefile')
        await refreshSetup()
        setNotice(setupResults.pagefile, !ok)
      }
      break
    case 'setup-fix': {
      const id = triggerBtn?.dataset.fix ?? ''
      if (id) {
        await applySetupFix(id)
        await refreshSetup()
      }
      break
    }
    case 'setup-apply-all':
      await applyAllSetupFixes()
      break
    case 'saves-browse': {
      const chosen = await open({ title: t('Select your LarpCity folder'), directory: true, multiple: false })
      if (typeof chosen === 'string') {
        savesExtra = chosen
        await refreshSetup()
        if (!(saveSources ?? []).length) {
          setNotice(
            isLinuxHost()
              ? t('No saves found in that folder (looked for data\\7952987A\\saves).').replace(/\\/g, pathSep())
              : t('No saves found in that folder (looked for data\\7952987A\\saves).'),
            true,
          )
        }
      }
      break
    }
    case 'saves-import': {
      const source = triggerBtn?.dataset.source ?? ''
      if (source && config.paths.dataDir) {
        setupBusy = 'saves'
        renderPane()
        try {
          setupResults['saves:' + source] = await invoke<string>('import_saves', { source, dataDir: config.paths.dataDir })
        } catch (error) {
          setupResults['saves:' + source] = String(error)
        } finally {
          setupBusy = null
          renderPane()
        }
      }
      break
    }
    case 'check-update':
      await checkForUpdates(true)
      break
    case 'install-update':
      await installUpdate()
      break
    case 'dismiss-update':
      updateDismissed = true
      drawUpdateUi()
      break
  }
}

/* ============================================================================
 * Auto-Updater (GitHub Releases, git.gtahub.st mirror)
 * ============================================================================ */

function drawUpdateUi(): void {
  const version = boot?.appVersion || '1.0.8'
  const railBtn = el<HTMLButtonElement>('rail-update-btn')
  if (railBtn) {
    railBtn.disabled = updateChecking || updateInstalling
    railBtn.classList.toggle('has-update', Boolean(updateInfo?.updateAvailable))
    if (updateInstalling) {
      railBtn.innerHTML = `<span class="dot live"></span><span class="rail-update-label">${tx('Updating…')}</span>`
    } else if (updateChecking) {
      railBtn.innerHTML = `${icons.refresh}<span class="rail-update-ver">v${esc(version)}</span><span class="rail-update-label">${tx('Checking…')}</span>`
    } else if (updateInfo?.updateAvailable) {
      railBtn.innerHTML = `<span class="dot live"></span><span class="rail-update-label">${tx('Update v{0}', updateInfo.latestVersion)}</span>`
      railBtn.title = t('FEFP v{0} is available — click to install', updateInfo.latestVersion)
    } else {
      railBtn.innerHTML = `${icons.refresh}<span class="rail-update-ver">v${esc(version)}</span><span class="rail-update-label">${tx('Check updates')}</span>`
      railBtn.title = `FEFP v${version} — GitHub: atrawgn/FEFP`
    }
  }

  const banner = el('update-banner')
  if (!banner) return
  const show = updateInstalling || (Boolean(updateInfo?.updateAvailable) && !updateDismissed)
  banner.hidden = !show
  if (!show) return

  if (updateInstalling) {
    const p = updateProgress
    const msg = p?.message ? backendText(p.message) : t('Preparing update…')
    const hasTotal = p?.total != null && p.total > 0
    const pct = hasTotal ? Math.min(100, Math.round((p!.bytes / p!.total!) * 100)) : null
    const detail =
      p?.stage === 'downloading' && hasTotal
        ? `${formatBytes(p.bytes)} / ${formatBytes(p.total!)} (${pct}%)`
        : p?.stage === 'downloading' && p.bytes > 0
          ? formatBytes(p.bytes)
          : ''
    banner.innerHTML = `
      <div class="update-banner-head">
        <div class="update-banner-copy">
          <strong>${esc(msg)}</strong>
          ${detail ? `<small>${esc(detail)}</small>` : ''}
        </div>
      </div>
      <div class="update-banner-track${pct == null ? ' indeterminate' : ''}">
        <div class="update-banner-fill" style="width:${pct ?? 35}%"></div>
      </div>`
    return
  }

  if (updateInfo?.updateAvailable) {
    const sizeText = updateInfo.assetSize ? ` · ${formatBytes(updateInfo.assetSize)}` : ''
    const busy = isBusyProcess() || runtimeBusy
    banner.innerHTML = `
      <div class="update-banner-head">
        <div class="update-banner-copy">
          <strong>${tx('FEFP v{0} is available', updateInfo.latestVersion)}</strong>
          <small>${tx('Installed v{0}{1} · Verified with SHA-256 from {2}', updateInfo.currentVersion, sizeText, updateInfo.source ?? 'GitHub')}</small>
        </div>
        <div class="update-banner-actions">
          <button type="button" class="btn sm ghost" data-action="dismiss-update">${tx('Later')}</button>
          <button type="button" class="btn sm primary" data-action="install-update"${busy ? ' disabled' : ''}>
            <span>${tx('Update & Restart')}</span>
          </button>
        </div>
      </div>`
  }
}

async function checkForUpdates(manual: boolean): Promise<void> {
  if (updateChecking || updateInstalling) return
  if (manual && updateInfo?.updateAvailable && updateDismissed) {
    updateDismissed = false
    drawUpdateUi()
    return
  }
  updateChecking = true
  drawUpdateUi()
  try {
    const info = await invoke<UpdateInfo>('check_update')
    updateInfo = info
    if (info.updateAvailable) {
      updateDismissed = false
    } else if (manual) {
      setNotice(t('FEFP v{0} is up to date.', info.currentVersion))
    }
  } catch (error) {
    if (manual) setNotice(error, true)
  } finally {
    updateChecking = false
    drawUpdateUi()
  }
}

async function installUpdate(): Promise<void> {
  if (updateInstalling) return
  if (isBusyProcess()) {
    setNotice(t('Stop FEFP before installing an update.'), true)
    return
  }
  if (runtimeBusy) {
    setNotice(t('Wait for runtime installation to finish before updating.'), true)
    return
  }
  updateInstalling = true
  updateDismissed = false
  updateProgress = { stage: 'checking', message: 'Starting update…', bytes: 0, total: null }
  updateChrome()
  try {
    await invoke<UpdateInfo>('install_update', { larpExe: config.paths.larpExe })
  } catch (error) {
    updateInstalling = false
    updateProgress = undefined
    setNotice(error, true)
    updateChrome()
  }
}

/* ============================================================================
 * Event Delegation & Keyboard Navigation
 * ============================================================================ */

function wireEvents(): void {
  app.addEventListener('click', async event => {
    const target = event.target as HTMLElement

    if (target.id === 'drawer-backdrop') {
      setPaletteOpen(false)
      return
    }
    if (target.id === 'about-modal') {
      target.hidden = true
      return
    }

    const button = target.closest<HTMLButtonElement>('button')
    if (!button) return

    try {
      if (button.dataset.uiScale) {
        writeUiScale(button.dataset.uiScale)
        for (const b of document.querySelectorAll<HTMLButtonElement>('[data-ui-scale]')) {
          b.setAttribute('aria-pressed', String(b.dataset.uiScale === button.dataset.uiScale))
        }
        await applyUiScale()
        return
      } else if (button.dataset.kbCancel) {
        capturingBind = null
        drawSettingsTabContent()
        return
      } else if (button.dataset.kbBindEsc) {
        commitCapturedKey('Esc')
        return
      } else if (button.dataset.kbCapture) {
        const action = button.dataset.kbCapture
        const index = button.dataset.kbIndex !== undefined ? Number.parseInt(button.dataset.kbIndex, 10) : null
        capturingBind = { action, index: Number.isNaN(index as number) ? null : index }
        drawSettingsTabContent()
        return
      } else if (button.dataset.kbRemove && button.dataset.kbIndex !== undefined && bindingsState) {
        const action = button.dataset.kbRemove
        const idx = Number.parseInt(button.dataset.kbIndex, 10)
        const list = [...(bindingsState.keys[action] ?? [])]
        if (idx >= 0 && idx < list.length) {
          list.splice(idx, 1)
          bindingsState.keys[action] = list
          drawSettingsTabContent()
          void persistBindings(t('Keybind removed'))
        }
        return
      } else if (button.dataset.kbSprint && bindingsState) {
        bindingsState.sprintMode = button.dataset.kbSprint as SprintMode
        drawSettingsTabContent()
        void persistBindings(t('Sprint mode saved'))
        return
      } else if (button.dataset.kbPrompts && bindingsState) {
        bindingsState.prompts = button.dataset.kbPrompts as PromptStyle
        drawSettingsTabContent()
        void persistBindings(t('Button prompts saved'))
        return
      } else if (button.dataset.kbAutocenter && bindingsState) {
        bindingsState.vehicleAutoCenter = button.dataset.kbAutocenter as AutoCenterMode
        drawSettingsTabContent()
        void persistBindings(t('Vehicle auto-center saved'))
        return
      } else if (button.dataset.jumpSettings) {
        capturingBind = null
        settingsTab = button.dataset.jumpSettings as SettingsTab
        selectTab('Settings')
      } else if (button.dataset.tab) {
        capturingBind = null
        selectTab(button.dataset.tab as Tab)
      } else if (button.dataset.settingsTab) {
        capturingBind = null
        settingsTab = button.dataset.settingsTab as SettingsTab
        drawSettingsTabContent()
        const canvas = el('canvas')
        if (canvas) canvas.scrollTop = 0
      } else if (button.dataset.profileEngine) {
        chosenProfileEngine = button.dataset.profileEngine as ProfileEngine
        updateFefpHeroDeck()
      } else if (button.dataset.playProfile) {
        applyPlayProfile(button.dataset.playProfile as PlayProfileId)
      } else if (button.dataset.action) {
        await runAction(button.dataset.action, button)
      } else if (button.dataset.pick) {
        await pickPath(button.dataset.pick as keyof Paths | 'mfgUnlocker')
      } else if (button.dataset.clearPath) {
        await changePath(button.dataset.clearPath as keyof Paths | 'mfgUnlocker', '')
      } else if (button.dataset.process) {
        await launchProcess(button.dataset.process as ProcessKind)
      } else if (button.dataset.runtime) {
        await runRuntimeAction(button.dataset.runtime, button.dataset.package)
      } else if (button.dataset.openRuntimeFolder !== undefined) {
        await openRuntimeFolderDialog(button.dataset.openRuntimeFolder)
      } else if (button.dataset.segKind && button.dataset.segKey && button.dataset.segValue !== undefined) {
        const kind = button.dataset.segKind
        const key = button.dataset.segKey
        const val = button.dataset.segValue
        if (kind === 'setting') {
          if (key === 'upscaler') chosenProfileEngine = null
          saveTitleSetting(key, val)
          refreshSettingsViewPreservingFocus()
        } else {
          setLaunchOptionValue(key as keyof LaunchOptions, val)
        }
      } else if (button.dataset.revertKind && button.dataset.revertKey) {
        const kind = button.dataset.revertKind
        const key = button.dataset.revertKey
        if (kind === 'setting') {
          saveTitleSetting(key, 'default')
          refreshSettingsViewPreservingFocus()
        } else if (key === 'mfgUnlocker') {
          await changePath('mfgUnlocker', '')
        } else {
          const defVal = boot.defaultLaunch[key as keyof LaunchOptions]
          setLaunchOptionValue(key as keyof LaunchOptions, defVal)
        }
      } else if (button.dataset.logFilter) {
        logFilter = button.dataset.logFilter as LogFilter
        for (const b of document.querySelectorAll<HTMLButtonElement>('[data-log-filter]')) {
          b.setAttribute('aria-pressed', String(b.dataset.logFilter === logFilter))
        }
        appendConsoleLines(logLines, true)
      } else if (button.dataset.preset) {
        const nextPreset = button.dataset.preset as PresetId
        config.theme = buildThemeForPreset(nextPreset)
        applyThemeToDocument(config.theme)
        drawPaletteDrawer()
        updatePaletteTrigger()
        await saveConfig()
      }
    } catch (error) {
      setNotice(error, true)
    }
  })

  app.addEventListener('change', event => {
    const target = event.target as HTMLInputElement | HTMLSelectElement
    if (target.dataset.launcherLanguage) {
      void changeLanguage(target.value).catch(error => setNotice(error, true))
    } else if (target.dataset.path) {
      void changePath(target.dataset.path as keyof Paths | 'mfgUnlocker', target.value.trim())
    } else if (target.dataset.setting) {
      saveTitleSetting(target.dataset.setting, target.value)
      refreshSettingsViewPreservingFocus()
    } else if (target.dataset.option) {
      handleLaunchInput(target, target.dataset.option as keyof LaunchOptions)
    } else if (target.dataset.kbBool && bindingsState) {
      const key = target.dataset.kbBool as
        | 'nativeAim'
        | 'invertY'
        | 'menuMouse'
        | 'keyboardDriving'
        | 'nativeActions'
        | 'wheelWeaponSwitch'
      bindingsState[key] = (target as HTMLInputElement).checked
      void persistBindings(t('Saved'))
    } else if (target.dataset.kbNum && bindingsState) {
      const key = target.dataset.kbNum as 'aimSensitivity' | 'sensitivity'
      const parsed = Number.parseFloat(target.value)
      if (Number.isFinite(parsed) && parsed > 0) {
        bindingsState[key] =
          key === 'aimSensitivity'
            ? Math.min(0.05, Math.max(0.00005, parsed))
            : Math.min(5, Math.max(0.005, parsed))
        drawSettingsTabContent()
        void persistBindings(t('Sensitivity saved'))
      } else {
        target.value = String(bindingsState[key])
      }
    } else if (target.dataset.swatchHex) {
      const token = target.dataset.swatchHex
      if (!isValidHex(target.value)) {
        const resolved = resolveEffectiveTokens(config.theme)
        target.value = resolved[token]
        target.removeAttribute('aria-invalid')
      }
    }
  })

  app.addEventListener('input', event => {
    const target = event.target as HTMLInputElement

    if (target.id === 'setting-search' || target.id === 'global-setting-search') {
      const activeId = target.id
      if (!search.trim()) untestedOpen = !!el<HTMLDetailsElement>('advanced-disclosure')?.open
      search = target.value
      const caret = target.selectionStart
      drawSettingsTabContent()
      const nextInp = el<HTMLInputElement>(activeId)
      if (nextInp) {
        nextInp.focus()
        if (caret != null) nextInp.setSelectionRange(caret, caret)
      }
      const otherId = activeId === 'global-setting-search' ? 'setting-search' : 'global-setting-search'
      const otherInp = el<HTMLInputElement>(otherId)
      if (otherInp && otherInp.value !== search) otherInp.value = search
    } else if (target.dataset.slider) {
      const key = target.dataset.slider
      const idx = Number.parseInt(target.value, 10)
      if (key === 'upscaler_sharpening') {
        const steps = ['off', '0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8', '0.9', '1']
        saveTitleSetting(key, steps[idx] ?? 'default', undefined, 180)
        syncSliderInPlace(key)
      } else if (key === 'gamma') {
        saveTitleSetting(key, String(idx), undefined, 180)
        syncSliderInPlace(key)
      }
    } else if (target.dataset.kbRange && bindingsState) {
      const key = target.dataset.kbRange as 'aimSensitivity' | 'sensitivity'
      const parsed = Number.parseFloat(target.value)
      if (Number.isFinite(parsed) && parsed > 0) {
        bindingsState[key] = parsed
        const min = Number.parseFloat(target.min)
        const max = Number.parseFloat(target.max)
        const pct = Math.max(0, Math.min(100, ((parsed - min) / (max - min)) * 100))
        target.style.setProperty('--fill', `${pct}%`)
        const numInput = document.querySelector<HTMLInputElement>(`input[data-kb-num="${key}"]`)
        if (numInput) numInput.value = String(parsed)
        scheduleBindingsSave(t('Sensitivity saved'))
      }
    } else if (target.dataset.swatchPicker) {
      const key = target.dataset.swatchPicker
      const isCore = CORE_TOKEN_KEYS.includes(key as (typeof CORE_TOKEN_KEYS)[number])
      applyTokenColorChange(key, target.value, isCore)
    } else if (target.dataset.kbBool && bindingsState) {
      const key = target.dataset.kbBool as
        | 'nativeAim'
        | 'invertY'
        | 'menuMouse'
        | 'keyboardDriving'
        | 'nativeActions'
        | 'wheelWeaponSwitch'
      bindingsState[key] = (target as HTMLInputElement).checked
      void persistBindings(t('Saved'))
    } else if (target.dataset.kbNum && bindingsState) {
      const key = target.dataset.kbNum as 'aimSensitivity' | 'sensitivity'
      const parsed = Number.parseFloat(target.value)
      if (Number.isFinite(parsed) && parsed > 0) {
        bindingsState[key] =
          key === 'aimSensitivity'
            ? Math.min(0.05, Math.max(0.00005, parsed))
            : Math.min(5, Math.max(0.005, parsed))
        drawSettingsTabContent()
        void persistBindings(t('Sensitivity saved'))
      } else {
        target.value = String(bindingsState[key])
      }
    } else if (target.dataset.swatchHex) {
      const key = target.dataset.swatchHex
      if (isValidHex(target.value)) {
        const isCore = CORE_TOKEN_KEYS.includes(key as (typeof CORE_TOKEN_KEYS)[number])
        applyTokenColorChange(key, target.value, isCore)
      } else {
        target.setAttribute('aria-invalid', 'true')
      }
    }
  })

  app.addEventListener(
    'toggle',
    event => {
      const target = event.target as HTMLElement
      if (target.id === 'palette-tokens-disclosure') {
        tokensOpen = (target as HTMLDetailsElement).open
      } else if (target.id === 'advanced-disclosure') {
        untestedOpen = (target as HTMLDetailsElement).open
      } else if (target.id === 'kb-look-disclosure') {
        lookKeysOpen = (target as HTMLDetailsElement).open
      }
    },
    true,
  )

  document.addEventListener(
    'keydown',
    event => {
      if (capturingBind) {
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Escape') {
          capturingBind = null
          drawSettingsTabContent()
          return
        }
        const token = domKeyToToken(event)
        if (token) commitCapturedKey(token)
        return
      }
      if (event.key === 'Escape' && paletteOpen) {
        event.preventDefault()
        setPaletteOpen(false)
        return
      }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      if (tab !== 'Settings') selectTab('Settings')
      else drawSettingsTabContent()
      el<HTMLInputElement>('global-setting-search')?.focus()
      return
    }

    if (!(event.target instanceof HTMLElement) || !event.target.closest('.fefp-nav[role="tablist"]')) return
    const tabIds = TABS.map(t => t.id)
    const index = tabIds.indexOf(tab)
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowLeft':
        selectTab(tabIds[(index + tabIds.length - 1) % tabIds.length], true)
        break
      case 'ArrowDown':
      case 'ArrowRight':
        selectTab(tabIds[(index + 1) % tabIds.length], true)
        break
      case 'Home':
        selectTab(tabIds[0], true)
        break
      case 'End':
        selectTab(tabIds[tabIds.length - 1], true)
        break
      default:
        return
    }
    event.preventDefault()
  }, true)

  document.addEventListener(
    'mousedown',
    event => {
      if (!capturingBind) return
      const target = event.target as HTMLElement | null
      if (target?.closest('[data-kb-cancel], [data-kb-bind-esc]')) return
      event.preventDefault()
      event.stopPropagation()
      const token = mouseButtonToToken(event.button)
      if (token) commitCapturedKey(token)
    },
    true,
  )

  document.addEventListener(
    'contextmenu',
    event => {
      if (capturingBind) {
        event.preventDefault()
      }
    },
    true,
  )

  document.addEventListener(
    'wheel',
    event => {
      if (!capturingBind || event.deltaY === 0) return
      event.preventDefault()
      event.stopPropagation()
      commitCapturedKey(event.deltaY < 0 ? 'WheelUp' : 'WheelDown')
    },
    { capture: true, passive: false },
  )

  window.addEventListener('focus', () => {
    void refreshSettings()
  })

  window.setInterval(() => {
    if (!document.hidden && (tab === 'Settings' || tab === 'Play')) {
      void refreshSettings()
    }
  }, 2500)

  window.setInterval(() => {
    if (!process?.active || !telemetry.startedAt) return
    updateTopbarLiveChip()
    updateHeroLiveReadout()
    updateShaderDrawer()
    const statusText = el('rail-status-text')
    if (statusText && process.kind === 'play') {
      statusText.textContent = t('Running · {0}', formatDuration(Date.now() - telemetry.startedAt))
    }
  }, 1000)
}

/* ============================================================================
 * Shell Bootstrap
 * ============================================================================ */

/* ============================================================================
 * UI Scale: keep crisp 1:1 desktop density in Auto mode (never magnifying the
 * UI on large or maximized monitors; only scaling down gently on tiny windows).
 * Users can still pick a fixed zoom (85%–130%) in Settings -> Appearance.
 * ============================================================================ */

const UI_SCALE_KEY = 'fefp.uiScale'
const UI_SCALE_CHOICES: [string, string][] = [
  ['auto', 'Auto (100%)'],
  ['0.85', '85%'],
  ['0.9', '90%'],
  ['1', '100%'],
  ['1.15', '115%'],
  ['1.3', '130%'],
]
let appliedZoom = 0

function readUiScale(): string {
  try {
    const value = localStorage.getItem(UI_SCALE_KEY) ?? localStorage.getItem('vodka.uiScale')
    return value && UI_SCALE_CHOICES.some(([v]) => v === value) ? value : 'auto'
  } catch {
    return 'auto'
  }
}

function writeUiScale(value: string): void {
  try {
    localStorage.setItem(UI_SCALE_KEY, value)
  } catch {
    // storage unavailable: the choice lasts for this session only
  }
}

async function autoUiZoom(): Promise<number> {
  try {
    const win = getCurrentWindow()
    const [size, factor] = await Promise.all([win.innerSize(), win.scaleFactor()])
    const logicalW = size.width / factor
    const logicalH = size.height / factor
    // Only shrink slightly on unusually small windows; never magnify past 100%.
    const fit = Math.min(logicalW / 960, logicalH / 600)
    return Math.min(1.0, Math.max(0.85, Math.round(fit * 20) / 20))
  } catch {
    return 1
  }
}

async function applyUiScale(): Promise<void> {
  const pref = readUiScale()
  const zoom = pref === 'auto' ? await autoUiZoom() : Number(pref)
  if (!Number.isFinite(zoom) || Math.abs(zoom - appliedZoom) < 0.001) return
  appliedZoom = zoom
  try {
    await getCurrentWebview().setZoom(zoom)
  } catch {
    // outside Tauri (vite dev in a browser): CSS zoom is close enough
    document.documentElement.style.zoom = String(zoom)
  }
}

function renderUiScaleControl(): string {
  const current = readUiScale()
  return `<div class="segmented" role="radiogroup" aria-label="${tx('Interface size')}">${UI_SCALE_CHOICES.map(
    ([value, label]) =>
      `<button type="button" class="seg-btn" data-ui-scale="${value}" aria-pressed="${value === current}">${tx(label)}</button>`,
  ).join('')}</div>`
}

async function syncWindowMaxState(): Promise<void> {
  try {
    const maximized = await getCurrentWindow().isMaximized()
    const frame = el('app-frame')
    if (frame) frame.classList.toggle('is-maximized', maximized)
    const btn = el<HTMLButtonElement>('win-max-btn')
    if (btn) {
      btn.innerHTML = maximized ? icons.winRestore : icons.winMax
      btn.setAttribute('aria-label', maximized ? t('Restore window') : t('Maximize window'))
      btn.title = maximized ? t('Restore') : t('Maximize')
    }
  } catch {
    // Ignore when running outside Tauri window context
  }
}

function mountShell(): void {
  app.innerHTML = `
    <div class="app-frame" id="app-frame">
      <div class="fefp-ribbon" aria-hidden="true"></div>
      <header class="fefp-header" data-tauri-drag-region>
        <div class="fefp-brand" data-tauri-drag-region aria-label="FEFP">
          <img class="fefp-brand-img" src="${fefpIconUrl}" alt="FEFP" width="32" height="32" data-tauri-drag-region>
          <div class="fefp-brand-stack" data-tauri-drag-region>
            <span class="fefp-brand-word" data-tauri-drag-region>FEFP</span>
            <span class="fefp-brand-sub" data-tauri-drag-region>SUMUD EDITION</span>
          </div>
        </div>

        <nav class="fefp-nav" role="tablist" aria-orientation="horizontal" aria-label="${tx('Primary views')}">
          ${TABS.map(
            item => `
            <button type="button" class="nav-item" id="tab-${item.id}" role="tab"
              data-tab="${item.id}" aria-controls="pane" aria-selected="${item.id === tab}">
              ${item.icon}
              <span class="nav-label">${tx(item.label)}</span>
              <span class="nav-meta">
                ${item.id === 'Runtimes' ? '<span class="nav-pill" id="nav-badge-runtimes" hidden>0</span>' : ''}
                ${item.id === 'Setup' ? '<span class="nav-pill" id="nav-badge-setup" hidden>0</span>' : ''}
                ${item.id === 'Console' ? '<span class="dot live" id="nav-dot-console" hidden></span>' : ''}
              </span>
            </button>`,
          ).join('')}
        </nav>

        <div class="fefp-header-right">
          <button type="button" class="btn primary fefp-top-play" id="topbar-launch" data-action="topbar-launch" hidden>
            ${icons.play}<span>${tx('Play')}</span>
          </button>
          <button type="button" class="fefp-ver-btn" id="rail-update-btn" data-action="check-update" title="${tx('Check updates')}">
            ${icons.refresh}
            <span class="rail-update-ver">v1.0.8</span>
            <span class="rail-update-label">${tx('Check updates')}</span>
          </button>
          <button type="button" class="fefp-icon-btn" data-action="open-about" title="About FEFP &amp; GPL-3.0 License" aria-label="About FEFP">
            ${icons.info}
          </button>
          <button type="button" class="fefp-icon-btn" data-action="open-palette" title="${tx('Palette Studio')}" aria-label="${tx('Palette Studio')}">
            ${icons.palette}
          </button>
          <button type="button" class="fefp-icon-btn" data-action="open-link" data-link="github" title="GitHub · atrawgn/FEFP" aria-label="GitHub">
            ${icons.github}
          </button>
          <div class="win-controls" aria-label="${tx('Window controls')}">
            <button type="button" class="win-btn" data-action="win-min" title="${tx('Minimize')}" aria-label="${tx('Minimize window')}">${icons.winMin}</button>
            <button type="button" class="win-btn" id="win-max-btn" data-action="win-max" title="${tx('Maximize')}" aria-label="${tx('Maximize window')}">${icons.winMax}</button>
            <button type="button" class="win-btn close" data-action="win-close" title="${tx('Close')}" aria-label="${tx('Close window')}">${icons.winClose}</button>
          </div>
        </div>
      </header>

      <div class="shell fefp-shell">
        <div class="workspace">
          <main class="canvas" id="canvas">
            <div class="canvas-inner">
              <header class="page-head">
                <h1 class="page-title" id="topbar-title">${tx('Play')}</h1>
                <p class="page-meta" id="topbar-meta"></p>
              </header>
              <div class="update-banner" id="update-banner" role="region" aria-label="${tx('FEFP update')}" hidden></div>
              <div class="notice" id="notice" role="status" hidden></div>
              <div id="pane" role="tabpanel"></div>
            </div>
          </main>
        </div>
      </div>

      <footer class="fefp-statusbar">
        <button type="button" class="foot-status" data-action="rail-status" title="${tx('Show details')}">
          <span class="dot" id="rail-status-dot"></span>
          <span class="rail-status-text" id="rail-status-text" aria-live="polite">${tx('Initializing…')}</span>
          <span class="live-chip" id="topbar-live-chip" hidden>
            <span class="dot live"></span>
            <span class="live-chip-label" id="topbar-live-label"></span>
          </span>
        </button>
        <div class="fefp-hotkeys-hint" aria-hidden="true">
          <span><kbd>F9</kbd> HUD</span>
          <span><kbd>F10</kbd> Menu</span>
          <span><kbd>Ctrl+K</kbd> Search</span>
        </div>
      </footer>
    </div>

    <div class="drawer-backdrop" id="drawer-backdrop"></div>
    <aside class="palette-drawer" id="palette-drawer" role="dialog" aria-label="${tx('Palette Studio')}" aria-hidden="true">
      <div class="drawer-head">
        <span class="drawer-head-title">${icons.palette}<span>${tx('Palette Studio')}</span></span>
        <button type="button" class="btn sm icon-only ghost" data-action="close-palette" aria-label="${tx('Close Palette Studio')}">${icons.close}</button>
      </div>
      <div class="drawer-body" id="palette-drawer-body"></div>
      <div class="drawer-foot">
        <button type="button" class="btn sm" id="palette-reset-btn" data-action="palette-reset">${tx('Reset')}</button>
        <button type="button" class="btn sm primary" data-action="palette-copy">${icons.copy}<span>${tx('Copy CSS Tokens')}</span></button>
      </div>
    </aside>

    <div class="fefp-modal-backdrop" id="about-modal" role="dialog" aria-modal="true" aria-label="About FEFP" hidden>
      <div class="fefp-modal">
        <div class="fefp-ribbon" aria-hidden="true"></div>
        <div class="fefp-modal-head">
          <h2>FEFP — Sumud Edition</h2>
          <button type="button" class="btn sm icon-only ghost" data-action="close-about" aria-label="Close">${icons.close}</button>
        </div>
        <div class="fefp-modal-body">
          <p><strong>Free software under GNU GPL-3.0-or-later.</strong> Comes with absolutely no warranty. You are free to inspect, modify, and redistribute the full source code at <strong>github.com/atrawgn/FEFP</strong>.</p>
          <p><strong>Modified derivative &amp; credits:</strong> Built on top of <strong>skuza-oss/vodka</strong>, <strong>Mhyster</strong>'s Linux/AMD RADV port, <strong>countervolts/d4r</strong>, <strong>recompdev/Tequila</strong>, <strong>VIctory</strong>, <strong>XCL</strong>, <strong>Darner</strong>, and the open-source larp community.</p>
          <p><strong>No proprietary assets shipped:</strong> FEFP contains no game files, copyrighted assets, or third-party upscaler SDK binaries. Users supply their own game installation and install runtimes locally.</p>
        </div>
        <div class="fefp-modal-foot">
          <button type="button" class="btn sm" data-action="open-link" data-link="github">GitHub Repo</button>
          <button type="button" class="btn sm primary" data-action="close-about">Done</button>
        </div>
      </div>
    </div>`
}

async function changeLanguage(value: string): Promise<void> {
  const scroll = el('canvas')?.scrollTop ?? 0
  const preference = await setLanguage(value, boot.systemLanguage)
  if (!preference) return
  config.language = preference
  saveFlashText = ''
  if (notice && !notice.error) notice = undefined
  paletteOpen = false
  mountShell()
  renderPane()
  renderNotice()
  updateSetupBadge()
  void syncWindowMaxState()
  const canvas = el('canvas')
  if (canvas) canvas.scrollTop = scroll
  el('launcher-language')?.focus({ preventScroll: true })
  void saveConfig().catch(() => { /* saveConfig already reports errors. */ })
}

async function main(): Promise<void> {
  boot = await invoke<Bootstrap>('bootstrap')
  config = boot.config
  await setLanguage(config.language, boot.systemLanguage).catch(() => setLanguage('en', null))
  mountShell()
  definitions = new Map(boot.definitions.map(def => [def.key, def]))

  await Promise.all([
    listen<ProcessStatus>('process-status', ({ payload }) => {
      const wasActive = !!process?.active
      process = payload
      if (process.active && !wasActive) resetLiveMetrics(process.kind)
      if (!process.active) {
        stopping = false
        telemetry.startedAt = null
        if (process.failed && process.message) {
          const refined = refineFailureNotice(process.message)
          setNotice(refined.text, true, refined.actions)
        } else {
          setNotice(process.message, process.failed)
        }
        if (process.kind === 'play') void refreshSettings()
      }
      updateChrome()
    }),
    listen<LogLine[]>('process-log', ({ payload }) => {
      const ts = formatTimestamp()
      const currentKind = process?.kind
      const stamped: StoredLogLine[] = payload.map(line => {
        ingestLogMetrics(line)
        const looksShader =
          currentKind === 'shaders' ||
          /^(?:PROGRESS |programs\s+\d+|containers\s+\d+|DXIL\s+|replaced\s+\d+)/i.test(line.text.trim())
        return {
          ...line,
          category: looksShader ? 'shaders' : 'game',
          timestamp: ts,
        }
      })
      logLines.push(...stamped)
      if (logLines.length > MAX_LOG_LINES) {
        logLines.splice(0, logLines.length - MAX_LOG_LINES)
      }
      updateConsoleFilterCounts()
      if (tab === 'Console') appendConsoleLines(stamped)
    }),
    listen<RuntimeProgress>('runtime-progress', ({ payload }) => {
      runtimeProgress = payload
      updateTopbarLiveChip()
      if (tab === 'Runtimes') drawRuntimeProgress()
    }),
    listen<RuntimeLog>('runtime-log', ({ payload }) => {
      const entry = { ts: formatTimestamp(), id: payload.id, text: payload.text }
      runtimeLogs.push(entry)
      if (runtimeLogs.length > MAX_RUNTIME_LOGS) {
        runtimeLogs.splice(0, runtimeLogs.length - MAX_RUNTIME_LOGS)
      }
      if (tab === 'Runtimes') appendRuntimeLogLine(entry)
    }),
    listen<UpdateProgress>('update-progress', ({ payload }) => {
      updateProgress = payload
      drawUpdateUi()
    }),
  ])

  applyThemeToDocument(config.theme)
  wireEvents()
  renderPane()
  void syncWindowMaxState()
  void applyUiScale()
  window.addEventListener('resize', () => {
    void syncWindowMaxState()
    void applyUiScale()
  })

  if (boot.notice) {
    setNotice(boot.notice + '\n' + boot.configPath, true)
  }

  void refreshReady()
  void refreshSettings()
  void refreshBindings()
  if (config.paths.larpExe) {
    void refreshRuntimes(false)
  }
  drawUpdateUi()
  window.setTimeout(() => {
    void checkForUpdates(false)
  }, 1200)

  // First start: open PC Setup once so new users see the recommended fixes.
  let setupSeen = true
  try {
    setupSeen = localStorage.getItem('fefp.setupSeen') === '1' || localStorage.getItem('vodka.setupSeen') === '1'
    localStorage.setItem('fefp.setupSeen', '1')
  } catch {
    // No storage: skip the first-run jump.
  }
  if (!setupSeen) selectTab('Setup')
  else void refreshSetup()

  void Promise.all([
    invoke<Hardware>('hardware_info'),
    invoke<ProtonInstall[]>('list_protons').catch(() => [] as ProtonInstall[]),
  ])
    .then(([result, detectedProtons]) => {
      hardware = result
      protons = detectedProtons
      if (tab === 'Play') {
        updateFactsBar()
        updateQuickGraphics()
      } else if (tab === 'Settings') {
        drawSettingsTabContent()
      } else if (tab === 'Runtimes') {
        renderPane()
      }
      const meta = el('topbar-meta')
      if (meta) meta.textContent = getTopbarSubtitle()
    })
    .catch(error => setNotice(error, true))
}

void main().catch(error => {
  if (!el('notice')) mountShell()
  setNotice(error, true)
})
