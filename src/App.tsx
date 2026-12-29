import { applyEresToCapture, formatEresBadge, normalizeEresConfig, type EresConfig } from "./dsp/eres.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppUpdate } from "./useAppUpdate.ts";
import { UpdateWindowsDialog } from "./ui/UpdateWindowsDialog.tsx";
import {
  createAddressableLedDemoCapture,
  createFftDemoCapture,
  createI2cDemoCapture,
  createModbusDemoCapture,
  createOneWireDemoCapture,
  createPhosphorDemoCapture,
  createSincDemoCapture,
  createUartDemoCapture,
  createXyLissajousDemoCapture,
} from "./dsp/demo-traces.ts";
import {
  computeCaptureFft,
  exportFftCsv,
  fftFreqToUnitX,
  normalizeFftConfig,
  type FftConfig,
} from "./dsp/fft.ts";
import {
  DEFAULT_MATH_CHANNELS,
  MAX_MATH_CHANNELS,
  computeMathTraces,
  createNextMathChannel,
  normalizeMathChannel,
  type MathChannelConfig,
} from "./dsp/math.ts";
import {
  decodeCaptureProtocol,
  normalizeProtocolConfig,
  type ProtocolDecodeConfig,
} from "./dsp/protocol-decode.ts";
import { extractXyData, type PlotMode } from "./dsp/xy.ts";
import {
  captureFromAscii,
  captureFromScreenshotPacket,
  captureFromZwCapRecord,
  captureFromZwDump,
  captureFromZwEnv,
  captureFromZwShot,
  capturesToZwCapRecords,
  exportCaptureCsv,
  getSampleCount,
  makeId as makeFreshCaptureId,
  resolveCaptureScale,
  resolveTimeZeroUnitX,
  type CaptureItem,
} from "./model/capture.ts";
import {
  DEFAULT_DMM_TARE_STATE,
  formatDmmResistance,
  isTareAppliedToUnit,
  normalizeDmmShuntConfig,
  type DmmShuntConfig,
  type DmmTareState,
} from "./model/dmm-math.ts";
import { DEFAULT_PINNED_METRICS, type MetricKey } from "./model/metrics.ts";
import {
  createLiveWaveformStats,
  LIVE_ACQUISITION_LABELS,
  type LiveWaveformOutcome,
  type LiveWaveformStatus,
} from "./model/live-waveform-stats.ts";
import {
  eventToShortcut,
  getEffectiveBinding,
  isEditableEventTarget,
  matchShortcutAction,
  normalizeShortcutsConfig,
  type ShortcutActionId,
} from "./model/shortcuts.ts";
import {
  hasOnlyWaveformEnvelopes,
  nextWaveformView,
  resolveWaveformView,
  waveformRenderOptions,
  waveformViewSettings,
} from "./model/waveform-view.ts";
import { detectAndParse } from "./parsers/detect.ts";
import {
  FS9922_BAUD_RATE,
  exportDmmCsv,
  looksLikeLowBaudDmmBurst,
  type DmmReading,
} from "./parsers/fs9922.ts";
import { isFlsContainer } from "./parsers/fls.ts";
import { firmwarePatchCatalog } from "./firmware/releases.ts";
import { FirmwareWorkflow, isFirmwareEntry, type FirmwareConfirmation, type FirmwareState } from "./firmware/workflow.ts";
import {
  FPGA_SLOT_ADDRS,
  FPGA_SLOT_SIZE,
  FPGA_SLOT_HEADER_LEN,
  parseFpgaFlashSlot,
  parseFpgaFlashSlotHeader,
  GALLERY_WITH_FPGA_REGION_ADDR,
  GALLERY_WITH_FPGA_REGION_LEN,
  extractGallerySlotsFromBytes,
  extractGallerySlotsFromFlashRegions,
  extractGallerySlotsFromZwFlash,
  gallerySlotFilename,
  type FlashGalleryResult,
  type FlashGallerySlot,
} from "./parsers/flash-gallery.ts";
import { buildZipArchive, isZipArchive, listZipEntryNames } from "./parsers/zip.ts";
import { isSrOrZbsArchive, parseCaptureContainer, readContainerFile, serializeCaptureContainer } from "./parsers/sr-container.ts";
import { serializeZwCap } from "./parsers/zwcap.ts";
import { parseZwDump } from "./parsers/zwdump.ts";
import { buildPersistManifest, parseZwFlash } from "./parsers/zwflsh.ts";
import {
  deserializeWaveformHistory,
  MAX_HISTORY_FILE_BYTES,
  MAX_WAVEFORM_HISTORY_FRAMES,
  serializeWaveformHistory,
  type HistoryView,
} from "./parsers/waveform-history.ts";
import { parseZwShot } from "./parsers/zwshot.ts";
import {
  UNIT_VIEW,
  X_LIMITS,
  Y_LIMITS,
  axisSpan,
  isUnitView,
  panAxis,
  zoomAxisAt,
  type PlotView,
} from "./plot/decimate.ts";
import {
  PhosphorPersistenceAccumulator,
  replayWaveformPersistence,
  type PersistenceCaptureOptions,
  type PersistenceMode,
  type PersistenceRenderData,
} from "./plot/persistence.ts";
import { renderCapturePngBlob, type CursorState } from "./plot/scope-canvas.ts";
import { toHex } from "./protocol/bytes.ts";
import { SCOPE_ACT_AUTO } from "./protocol/frame.ts";
import { playCaptureBeep } from "./storage/audio.ts";
import {
  DEFAULT_SETTINGS,
  clearAllCapturesFromDb,
  clearGalleryFolderHandle,
  clearSavedSettings,
  deleteCaptureFromDb,
  loadCapturesFromDb,
  loadGalleryFolderHandle,
  loadSettings,
  requestPersistentStorage,
  saveCaptureToDb,
  saveGalleryFolderHandle,
  saveSettings,
  type AppSettings,
  type SaveFormat,
  type LiveWaveformMode,
  type ThemeMode,
} from "./storage/db.ts";
import {
  buildRenamedBasename,
  deleteCaptureFromFolder,
  ensureProjectDirectory,
  isGalleryFolderSupported,
  pickGalleryFolder,
  queryFolderPermission,
  reconcileFolderCaptures,
  renameOrMoveCaptureInFolder,
  requestFolderPermission,
  sanitizeProjectName,
  scanGalleryFolder,
  splitFolderPath,
  writeCaptureToFolder,
  type GalleryDirectoryHandle,
  type GalleryFolderStatus,
} from "./storage/gallery-folder.ts";
import {
  type ByteTransport,
  Ch340WebUsbTransport,
  isWebUsbSupported,
} from "./transport/ch340.ts";
import {
  findReconnectCandidate,
  hasUniqueReconnectCandidate,
  subscribeKnownDeviceChanges,
} from "./transport/known-devices.ts";
import {
  detectHostPlatform,
  getDefaultTransportMode,
  normalizeDeviceFamily,
  resolveEffectiveTransportMode,
  type DeviceFamily,
  type TransportMode,
} from "./transport/platform.ts";
import {
  CH340_SERIAL_FILTERS,
  isWebSerialSupported,
  WebSerialTransport,
} from "./transport/web-serial.ts";
import { connectOpenOsc, OPENOSC_USB_FILTER, serialDeviceFamily } from "./transport/openosc.ts";
import type { ScopeSession } from "./transport/scope-session.ts";
import { createZeeweiiSession } from "./transport/zeeweii-session.ts";
import {
  flashW806AppImage,
  type FlashProgress,
} from "./transport/w806-flasher.ts";
import {
  ScopeProtocolError,
  ZeeTweakLink,
  type FramedDmmResult,
  type GenWaveStatus,
  type ScopeControlState,
  type ScopeInfo,
  type SetChannelOptions,
  type SetSiggenOptions,
  type SetTriggerOptions,
} from "./transport/zeetweak-link.ts";
import {
  ConnectionBar,
  type LiveActiveSubmode,
  type PollMode,
} from "./ui/ConnectionBar.tsx";
import { ConnectionModal } from "./ui/ConnectionModal.tsx";
import { DiagnosticDrawer, type LogEntry } from "./ui/DiagnosticDrawer.tsx";
import { DmmView } from "./ui/DmmView.tsx";
import { GalleryStrip } from "./ui/GalleryStrip.tsx";
import { LegalModal, type LegalTab } from "./ui/LegalModal.tsx";
import { MeasurementPanel } from "./ui/MeasurementPanel.tsx";
import { MiniDmmBar } from "./ui/MiniDmmBar.tsx";
import { PinnedMetricsBar } from "./ui/PinnedMetricsBar.tsx";
import { PipWindowContent } from "./ui/PipWindowContent.tsx";
import {
  initialPipDimensions,
  initialPipPaneState,
  togglePipPane,
  type PipPaneKey,
  type PipPaneState,
} from "./ui/pip-layout.ts";
import { ScopeControlBar } from "./ui/ScopeControlBar.tsx";
import { ScopeViewport, type ScopeViewportProps } from "./ui/ScopeViewport.tsx";
import { ShortcutsModal } from "./ui/ShortcutsModal.tsx";
import { useDocumentPip } from "./ui/useDocumentPip.ts";
import {
  ToolsModal,
  type FlashBackupState,
  type ToolsTab,
} from "./ui/ToolsModal.tsx";
import { HELP_TOPICS, openHelpTopic } from "./help/topics.ts";
import { HelpModeOverlay } from "./ui/HelpModeOverlay.tsx";
import { UiTour } from "./ui/UiTour.tsx";
import { WhatsNewModal } from "./ui/WhatsNewModal.tsx";
import { featureIds, forDevices, releases, withPreviewFeatures, type ReleaseDevice } from "./releases/catalogue.ts";

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const DMM_MAX_HISTORY = 20_000;
const DMM_SILENCE_PROBE_MS = 2500;
const DMM_PROBE_COOLDOWN_MS = 3000;
const MINI_DMM_POLL_INTERVAL_MS = 220;
const MINI_DMM_POLL_BACKOFF_MS = 1200;
const SCOPE_CTRL_POLL_INTERVAL_MS = 500;
const SCOPE_CTRL_POLL_BACKOFF_MS = 1500;
const LIVE_UI_STATUS_THROTTLE_MS = 200;
type WaveformCaptureResult = { outcome: LiveWaveformOutcome; status: string };
const LIVE_ENV_PREVIEW_ID = "live-envelope-preview";
const LIVE_FPGA_PREVIEW_ID = "live-fpga-preview";
const LIVE_LCD_PREVIEW_ID = "live-lcd-preview";

const DEFAULT_HISTORY_VIEW: HistoryView = {
  yt: UNIT_VIEW,
  xy: UNIT_VIEW,
  fft: UNIT_VIEW,
  ch1ShiftPx: 0,
  ch2ShiftPx: 0,
};

function formatScopeCapsLog(info: ScopeInfo): string {
  return `envelope: ${info.supportsEnvelope ? "YES" : "no"}, framed DMM: ${info.supportsDmm ? "YES" : "no"}, arb wave: ${info.supportsGenWave ? "YES" : "no"}, remote ctrl: ${info.supportsControl ? "YES" : "no"}, flash backup: ${info.supportsFlashBackup ? "YES" : "no"}, window: ${info.supportsWindow ? "YES" : "no"}`;
}

function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function isFirmwareTab(tab: ToolsTab | null): boolean {
  return tab === "firmware" || tab === "patch";
}

const INSPECTOR_DRAWER_QUERY = "(max-width: 1100px)";

export function App() {
  const appShellRef = useRef<HTMLDivElement>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [captures, setCaptures] = useState<CaptureItem[]>([]);
  const capturesRef = useRef<CaptureItem[]>(captures);
  capturesRef.current = captures;
  const [capturesLoaded, setCapturesLoaded] = useState(false);
  const galleryFolderSupported = useMemo(() => isGalleryFolderSupported(), []);
  const galleryFolderHandleRef = useRef<GalleryDirectoryHandle | null>(null);
  const [galleryFolderStatus, setGalleryFolderStatus] = useState<GalleryFolderStatus>("unlinked");
  const galleryFolderStatusRef = useRef<GalleryFolderStatus>("unlinked");
  galleryFolderStatusRef.current = galleryFolderStatus;
  const [galleryFolderName, setGalleryFolderName] = useState<string | null>(null);
  const [galleryFolderError, setGalleryFolderError] = useState<string | null>(null);
  const [folderProjects, setFolderProjects] = useState<string[]>([]);
  const allProjects = useMemo(() => {
    const set = new Set<string>();
    for (const p of settings.projects) {
      if (p) set.add(p);
    }
    for (const p of folderProjects) {
      if (p) set.add(p);
    }
    for (const c of captures) {
      if (c.project) set.add(c.project);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [settings.projects, folderProjects, captures]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [livePreview, setLivePreview] = useState<CaptureItem | null>(null);
  const livePreviewRef = useRef<CaptureItem | null>(null);
  livePreviewRef.current = livePreview;
  const pendingLivePreviewRef = useRef<CaptureItem | null>(null);
  const livePreviewRafRef = useRef<number | null>(null);
  const waveformHistoryRef = useRef<CaptureItem[]>([]);
  const historyLoadRevisionRef = useRef(0);
  const waveformFrameNumberRef = useRef(0);
  const [waveformHistory, setWaveformHistory] = useState<readonly CaptureItem[]>([]);
  const [reviewFrames, setReviewFrames] = useState<readonly CaptureItem[] | null>(null);
  const reviewedWaveform = reviewFrames?.at(-1) ?? null;
  const [historyView, setHistoryView] = useState(DEFAULT_HISTORY_VIEW);
  const persistenceAccRef = useRef<PhosphorPersistenceAccumulator>(
    new PhosphorPersistenceAccumulator(),
  );
  const [persistenceFrameCount, setPersistenceFrameCount] = useState(0);
  const [persistenceRevision, setPersistenceRevision] = useState(0);
  const [deletedUndo, setDeletedUndo] = useState<CaptureItem | null>(null);

  // Connection state
  const hostPlatform = useMemo(() => detectHostPlatform(), []);
  const webUsbAvailable = useMemo(() => isWebUsbSupported(), []);
  const webSerialAvailable = useMemo(() => isWebSerialSupported(), []);
  const defaultTransportMode = useMemo(
    () =>
      getDefaultTransportMode({
        platform: hostPlatform,
        webUsbAvailable,
        webSerialAvailable,
      }),
    [hostPlatform, webUsbAvailable, webSerialAvailable],
  );
  const activeDeviceFamily: DeviceFamily = normalizeDeviceFamily(settings.deviceFamily);
  const activeTransportMode: TransportMode = resolveEffectiveTransportMode({
    family: activeDeviceFamily,
    preferredTransport: settings.transportMode,
    defaultTransport: defaultTransportMode,
    webSerialAvailable,
    webUsbAvailable,
  });
  const transportAvailable =
    activeTransportMode === "webserial" ? webSerialAvailable : webUsbAvailable;

  const transportRef = useRef<ByteTransport | null>(null);
  const firmwareConnectionRef = useRef(0);
  const connectedAtRef = useRef(0);
  const connectedTransportModeRef = useRef<TransportMode | null>(null);
  const linkRef = useRef<ZeeTweakLink | null>(null);
  const sessionRef = useRef<ScopeSession | null>(null);
  const openOscPollRunRef = useRef<AbortController | null>(null);
  const [openOscSession, setOpenOscSession] = useState<ScopeSession | null>(null);
  const pollActiveRef = useRef<PollMode>(null);
  const freezeOnStopRef = useRef(false);
  const skipStopFullCaptureRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [connected, setConnected] = useState(false);
  const [canReconnect, setCanReconnect] = useState(false);
  const [busy, setBusyState] = useState(false);
  const busyRef = useRef(false);
  const setBusy = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusyState(value);
  }, []);
  const [deviceLabel, setDeviceLabel] = useState("—");
  const [currentBaud, setCurrentBaud] = useState(115200);
  const [pollMode, setPollMode] = useState<PollMode>(null);
  const [liveActiveSubmode, setLiveActiveSubmode] = useState<LiveActiveSubmode>(null);
  const [liveFps, setLiveFps] = useState<number | null>(null);
  const [liveWaveformStatus, setLiveWaveformStatus] = useState<LiveWaveformStatus | null>(null);

  // Multimeter (FS9922 @ 2400 baud + framed 0x13 Mini-DMM overlay) state
  const [dmmViewOpen, setDmmViewOpen] = useState(false);
  const dmmViewOpenRef = useRef(false);
  dmmViewOpenRef.current = dmmViewOpen;
  const [dmmStreaming, setDmmStreaming] = useState(false);
  const [dmmProbing, setDmmProbing] = useState(false);
  const [dmmLatest, setDmmLatest] = useState<DmmReading | null>(null);
  const [dmmHistory, setDmmHistory] = useState<DmmReading[]>([]);
  const [dmmUiHold, setDmmUiHold] = useState(false);
  const [dmmTare, setDmmTare] = useState<DmmTareState>(DEFAULT_DMM_TARE_STATE);
  const [miniDmmEnabledOnScope, setMiniDmmEnabledOnScope] = useState(false);
  const [miniDmmFullscreenOnScope, setMiniDmmFullscreenOnScope] = useState(false);
  const [miniDmmValid, setMiniDmmValid] = useState(false);
  const [miniDmmUserPref, setMiniDmmUserPref] = useState<"auto" | "show" | "hide">("auto");
  const miniDmmFlagsRef = useRef<{ enabled: boolean; valid: boolean; fullscreen: boolean }>({
    enabled: false,
    valid: false,
    fullscreen: false,
  });
  const dmmStreamingRef = useRef(false);
  dmmStreamingRef.current = dmmStreaming;
  const dmmUiHoldRef = useRef(false);
  dmmUiHoldRef.current = dmmUiHold;
  const dmmProbeInFlightRef = useRef(false);
  const dmmLastProbeAtRef = useRef(0);
  const dmmHasPacketInSessionRef = useRef(false);
  const dmmSilenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [rxBytes, setRxBytes] = useState(0);
  const rxBytesRef = useRef(0);
  const rxFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleRxBytes = useCallback((delta: number) => {
    rxBytesRef.current += delta;
    if (rxFlushTimerRef.current === null) {
      rxFlushTimerRef.current = setTimeout(() => {
        rxFlushTimerRef.current = null;
        setRxBytes(rxBytesRef.current);
      }, 100);
    }
  }, []);
  const [statusText, setStatusText] = useState("Ready");
  const [connectionModalMode, setConnectionModalMode] = useState<
    "initial-connect" | "settings" | null
  >(null);
  const [connectionModalHint, setConnectionModalHint] = useState<string | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [helpMode, setHelpMode] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const previewFeaturesEnabled = settings.previewFeaturesEnabled ?? DEFAULT_SETTINGS.previewFeaturesEnabled;
  const enabledReleaseDevices = useMemo(
    () => settings.whatsNewDevices ?? [],
    [settings.whatsNewDevices],
  );
  const availableReleases = useMemo(() => withPreviewFeatures(releases, previewFeaturesEnabled), [previewFeaturesEnabled]);
  const relevantReleases = useMemo(() => forDevices(availableReleases, enabledReleaseDevices), [availableReleases, enabledReleaseDevices]);
  const toggleWhatsNewDevice = useCallback((device: ReleaseDevice) => {
    setSettings((previous) => {
      const current = previous.whatsNewDevices ?? [];
      const next = current.includes(device)
        ? current.filter((item) => item !== device)
        : [...current, device];
      return { ...previous, whatsNewDevices: next };
    });
  }, []);
  const seenFeatureIds = settings.seenFeatureIds ?? [];
  const hasNewFeatures = useMemo(
    () => featureIds(relevantReleases).some((id) => !seenFeatureIds.includes(id)),
    [relevantReleases, seenFeatureIds],
  );
  const markFeaturesSeen = useCallback((ids: string[]) => {
    setSettings((previous) => {
      const seen = previous.seenFeatureIds ?? [];
      const added = ids.filter((id) => !seen.includes(id));
      return added.length ? { ...previous, seenFeatureIds: [...seen, ...added] } : previous;
    });
  }, []);
  const [logOpen, setLogOpen] = useState(false);
  // Narrow windows get a temporary drawer without overwriting the desktop preference.
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(INSPECTOR_DRAWER_QUERY).matches
      : false,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const fullscreenAvailable = typeof document !== "undefined" && document.fullscreenEnabled;
  const leaveFocusMode = useCallback(async () => {
    try {
      if (appShellRef.current && document.fullscreenElement === appShellRef.current) {
        await document.exitFullscreen();
      }
    } catch {
      setFullscreenError("Could not exit fullscreen.");
    } finally {
      setFocusMode(false);
    }
  }, []);
  const toggleFocusMode = () => {
    if (focusMode) {
      void leaveFocusMode();
    } else if (!dmmViewOpen) {
      setDrawerOpen(false);
      setFullscreenError("");
      setFocusMode(true);
    }
  };
  const toggleFullscreen = async () => {
    const shell = appShellRef.current;
    if (!shell || !fullscreenAvailable) return;
    setFullscreenError("");
    try {
      if (document.fullscreenElement === shell) await document.exitFullscreen();
      else await shell.requestFullscreen();
    } catch {
      setFullscreenError("Could not change fullscreen mode.");
    }
  };
  useEffect(() => {
    const syncFullscreen = () => {
      setFullscreen(document.fullscreenElement === appShellRef.current);
    };
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);
  useEffect(() => {
    if (focusMode && (dmmViewOpen || tourOpen)) void leaveFocusMode();
  }, [dmmViewOpen, focusMode, leaveFocusMode, tourOpen]);
  const inspectorOpen = narrow ? drawerOpen : (settings.inspectorOpen ?? true);
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    document.querySelector<HTMLButtonElement>('[aria-controls="measurement-panel"]')?.focus();
  }, []);
  const toggleInspector = () => {
    if (drawerOpen) closeDrawer();
    else if (narrow) setDrawerOpen(true);
    else setSettings((s) => ({ ...s, inspectorOpen: !(s.inspectorOpen ?? true) }));
  };
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(INSPECTOR_DRAWER_QUERY);
    const onChange = () => {
      setNarrow(query.matches);
      setDrawerOpen(false);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (dmmViewOpen || tourOpen) setDrawerOpen(false);
  }, [dmmViewOpen, tourOpen]);
  const [systemLight, setSystemLight] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: light)").matches
      : false,
  );

  const themeMode: ThemeMode = settings.themeMode ?? "dark";
  const effectiveTheme: "dark" | "light" =
    themeMode === "auto" ? (systemLight ? "light" : "dark") : themeMode;
  const ch1Color = settings.ch1Color ?? null;
  const ch2Color = settings.ch2Color ?? null;
  const mathChannels: MathChannelConfig[] = useMemo(() => {
    const raw = settings.mathChannels;
    if (Array.isArray(raw) && raw.length > 0) {
      return raw.slice(0, MAX_MATH_CHANNELS).map((c, idx) => normalizeMathChannel(c ?? {}, idx));
    }
    return DEFAULT_MATH_CHANNELS.map((c) => ({ ...c }));
  }, [settings.mathChannels]);
  const primaryMathColor = mathChannels[0]?.color ?? null;
  const protocolConfig: ProtocolDecodeConfig = useMemo(
    () => normalizeProtocolConfig(settings.protocol),
    [settings.protocol],
  );
  const fftConfig: FftConfig = useMemo(
    () => normalizeFftConfig(settings.fft),
    [settings.fft],
  );
  const shortcutsConfig = useMemo(
    () => normalizeShortcutsConfig(settings.shortcuts),
    [settings.shortcuts],
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent): void => setSystemLight(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeColor) {
      themeColor.content = getComputedStyle(document.documentElement).getPropertyValue("--surface").trim();
    }
  }, [effectiveTheme]);

  useEffect(() => {
    const root = document.documentElement.style;
    if (ch1Color) root.setProperty("--ch1", ch1Color);
    else root.removeProperty("--ch1");
    if (ch2Color) root.setProperty("--ch2", ch2Color);
    else root.removeProperty("--ch2");
    if (primaryMathColor) root.setProperty("--math", primaryMathColor);
    else root.removeProperty("--math");
  }, [ch1Color, ch2Color, primaryMathColor]);

  const handleCycleTheme = useCallback(() => {
    setSettings((s) => {
      const cur = s.themeMode ?? "dark";
      const next: ThemeMode = cur === "dark" ? "light" : cur === "light" ? "auto" : "dark";
      return { ...s, themeMode: next };
    });
  }, []);

  // Tools modal state (Flash Backup + Experimental Firmware Flasher + Demo Traces)
  const [toolsTab, setToolsTabState] = useState<ToolsTab | null>(null);
  const toolsTabRef = useRef<ToolsTab | null>(null);
  const firmwarePanelOpen = isFirmwareTab(toolsTab);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [supportsFlashBackup, setSupportsFlashBackup] = useState<boolean | null>(null);
  const [supportsGenWave, setSupportsGenWave] = useState<boolean | null>(null);
  const [genWaveStatus, setGenWaveStatus] = useState<GenWaveStatus | null>(null);
  const [genWaveBusy, setGenWaveBusy] = useState(false);
  const [genWaveProgress, setGenWaveProgress] = useState<{ sent: number; total: number } | null>(
    null,
  );
  const [genWaveError, setGenWaveError] = useState<string | null>(null);
  const [supportsEnvelope, setSupportsEnvelope] = useState(false);
  const supportsEnvelopeRef = useRef(false);
  supportsEnvelopeRef.current = supportsEnvelope;
  const [supportsDmm, setSupportsDmm] = useState(false);
  const supportsDmmRef = useRef(false);
  supportsDmmRef.current = supportsDmm;
  const [supportsControl, setSupportsControl] = useState(false);
  const supportsControlRef = useRef(false);
  supportsControlRef.current = supportsControl;
  const remoteControlOpen = settings.remoteControlOpen ?? DEFAULT_SETTINGS.remoteControlOpen;
  const remoteControlOpenRef = useRef(remoteControlOpen);
  remoteControlOpenRef.current = remoteControlOpen;
  const [remoteControlState, setRemoteControlState] = useState<ScopeControlState | null>(null);
  const [remoteControlBusy, setRemoteControlBusy] = useState(false);
  const [remoteControlError, setRemoteControlError] = useState<string | null>(null);
  const [flashProgress, setFlashProgress] = useState<{ received: number; total: number } | null>(
    null,
  );
  const [flashBackup, setFlashBackup] = useState<FlashBackupState | null>(null);
  const [flashError, setFlashError] = useState<string | null>(null);
  const [galleryProgress, setGalleryProgress] = useState<{ received: number; total: number } | null>(
    null,
  );
  const [galleryResult, setGalleryResult] = useState<FlashGalleryResult | null>(null);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [galleryExporting, setGalleryExporting] = useState(false);
  const [firmwareState, setFirmwareState] = useState<FirmwareState>({ status: "idle" });
  const [firmware] = useState(() => new FirmwareWorkflow(setFirmwareState, firmwarePatchCatalog));
  const [legacySlot, setLegacySlot] = useState<Uint8Array | string | null>(null);
  const targetApp = firmwareState.status === "ready" ? firmwareState.report.appRecord : null;
  const overlapsSlot = !!targetApp && targetApp.spanStart < FPGA_SLOT_ADDRS[0] + FPGA_SLOT_SIZE &&
    targetApp.spanEnd > FPGA_SLOT_ADDRS[0];
  const [firmwareTransportBlock, setFirmwareTransportBlock] = useState<string | null>(null);
  const getFirmwareTransportBlock = useCallback((): string | null => {
    if (busyRef.current) return "Wait for the current scope operation to finish.";
    if (dmmProbeInFlightRef.current) return "Wait for the multimeter probe to finish restoring the connection.";
    const restoreError = linkRef.current?.dmmBaudRestoreError;
    if (restoreError) return restoreError;
    if (dmmStreamingRef.current || pollActiveRef.current !== null) {
      return "Stop live capture or multimeter streaming before flashing.";
    }
    if (!linkRef.current?.isIdle) return "Wait for the scope connection to become idle.";
    return null;
  }, []);

  useEffect(() => {
    setLegacySlot(null);
    if (!firmwarePanelOpen || firmwareState.status !== "ready" || !connected || openOscSession) {
      setFirmwareTransportBlock(null);
      return;
    }
    // Link activity can change without an App render, including a request draining
    // after the polling effects have been cancelled.
    const link = linkRef.current;
    let cancelled = false;
    let checking = false;
    let checked = false;
    const current = () => !cancelled && link === linkRef.current &&
      firmware.state === firmwareState && isFirmwareTab(toolsTabRef.current);
    const probe = async (device: ZeeTweakLink) => {
      const start = FPGA_SLOT_ADDRS[0];
      try {
        const header = parseZwFlash((await device.readPersistFlash(start, FPGA_SLOT_HEADER_LEN)).data);
        if (!current()) return;
        if (header.addr !== start || header.length !== FPGA_SLOT_HEADER_LEN ||
            !parseFpgaFlashSlotHeader(header.payload, 0)) {
          setLegacySlot("No valid Slot 0 header detected.");
          return;
        }
        const region = parseZwFlash((await device.readPersistFlash(start, FPGA_SLOT_SIZE)).data);
        if (!current()) return;
        const slot = region.addr === start && region.length === FPGA_SLOT_SIZE
          ? parseFpgaFlashSlot(region.payload, 0) : null;
        setLegacySlot(slot?.rawZwDumpBytes ?? "Slot 0 contains data but the waveform could not be verified.");
      } catch {
        if (current()) setLegacySlot("Could not read Slot 0. Check the scope Gallery before flashing.");
      } finally {
        checking = false;
        if (current()) setFirmwareTransportBlock(getFirmwareTransportBlock());
      }
    };
    const update = () => {
      if (!current() || checking) return;
      const blocked = getFirmwareTransportBlock();
      if (!blocked && link && !checked && supportsFlashBackup && overlapsSlot) {
        checked = checking = true;
        setFirmwareTransportBlock("Checking legacy FPGA Slot 0…");
        void probe(link);
      } else {
        setFirmwareTransportBlock(blocked);
      }
    };
    update();
    const timer = setInterval(update, 100);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [connected, firmware, firmwarePanelOpen, firmwareState, getFirmwareTransportBlock,
    openOscSession, overlapsSlot, supportsFlashBackup]);
  const [flsFlashProgress, setFlsFlashProgress] = useState<FlashProgress | null>(null);
  const [flsFlashError, setFlsFlashError] = useState<string | null>(null);
  const flashingActive = firmwareState.status === "flashing";
  const flashAbortRef = useRef<AbortController | null>(null);
  const setToolsTab = (next: ToolsTab | null) => {
    if (firmware.isFlashing || toolsTabRef.current === next) return;
    toolsTabRef.current = next;
    if (next !== "patch" || !firmware.useAvailablePatch()) firmware.clear();
    setFlsFlashProgress(null);
    setFlsFlashError(null);
    setToolsTabState(next);
  };
  const initLoggedRef = useRef(false);
  const persistRequestedRef = useRef(false);
  const settingsSaveFailedRef = useRef(false);

  const applyScopeInfo = useCallback((info: ScopeInfo | null) => {
    setSupportsFlashBackup(info ? info.supportsFlashBackup : null);
    setSupportsGenWave(info ? info.supportsGenWave : null);
    if (!info || !info.supportsGenWave) {
      setGenWaveStatus(null);
    }
    const hasEnv = Boolean(info?.supportsEnvelope);
    const session = sessionRef.current;
    if (session?.identity.family === "zeeweii") session.capabilities.preview = hasEnv;
    const hasDmm = Boolean(info?.supportsDmm);
    const hasCtrl = Boolean(info?.supportsControl);
    supportsEnvelopeRef.current = hasEnv;
    supportsDmmRef.current = hasDmm;
    supportsControlRef.current = hasCtrl;
    setSupportsEnvelope(hasEnv);
    setSupportsDmm(hasDmm);
    setSupportsControl(hasCtrl);
    if (!hasCtrl) {
      setRemoteControlState(null);
      setRemoteControlError(null);
    }
    if (!hasDmm) {
      miniDmmFlagsRef.current = { enabled: false, valid: false, fullscreen: false };
      setMiniDmmEnabledOnScope(false);
      setMiniDmmFullscreenOnScope(false);
      setMiniDmmValid(false);
    }
  }, []);

  const cancelPendingLivePreview = useCallback(() => {
    if (livePreviewRafRef.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(livePreviewRafRef.current);
    }
    livePreviewRafRef.current = null;
    const pending = pendingLivePreviewRef.current;
    if (pending && pending.kind !== "lcd-screenshot" && !pending.timing) {
      setWaveformHistory(waveformHistoryRef.current.slice());
    }
    pendingLivePreviewRef.current = null;
    return pending;
  }, []);

  const stopOpenOscPreview = useCallback(() => {
    openOscPollRunRef.current?.abort();
    openOscPollRunRef.current = null;
    pollActiveRef.current = null;
    setPollMode(null);
    setLiveActiveSubmode(null);
    setLiveFps(null);
    setLiveWaveformStatus(null);
    cancelPendingLivePreview();
  }, [cancelPendingLivePreview]);

  const publishLivePreview = useCallback((item: CaptureItem) => {
    setLivePreview(item);
    const count = persistenceAccRef.current.frameCount;
    setPersistenceFrameCount(count);
    if (count > 0) setPersistenceRevision((r) => r + 1);
  }, []);

  const resetWaveformHistory = useCallback(() => {
    waveformHistoryRef.current = [];
    setWaveformHistory([]);
    setReviewFrames(null);
    setHistoryView(DEFAULT_HISTORY_VIEW);
  }, []);

  const scheduleLivePreview = useCallback((item: CaptureItem) => {
    if (item.kind !== "lcd-screenshot" && !item.timing) {
      // Record each capture before requestAnimationFrame coalesces previews.
      const history = waveformHistoryRef.current;
      history.push({ ...item, id: `waveform-history-${++waveformFrameNumberRef.current}` });
      if (history.length > MAX_WAVEFORM_HISTORY_FRAMES) history.shift();
    }
    pendingLivePreviewRef.current = item;
    if (typeof requestAnimationFrame !== "function") {
      cancelPendingLivePreview();
      publishLivePreview(item);
      return;
    }
    if (livePreviewRafRef.current !== null) return;
    livePreviewRafRef.current = requestAnimationFrame(() => {
      livePreviewRafRef.current = null;
      const next = cancelPendingLivePreview();
      if (next) publishLivePreview(next);
    });
  }, [cancelPendingLivePreview, publishLivePreview]);

  // Display / cursor / zoom state (view tied to capture id)
  const [plotMode, setPlotMode] = useState<PlotMode>("yt");
  const plotModeRef = useRef<PlotMode>(plotMode);
  plotModeRef.current = plotMode;
  const [xySwapAxes, setXySwapAxes] = useState(false);
  const xySwapAxesRef = useRef(xySwapAxes);
  xySwapAxesRef.current = xySwapAxes;

  const clearPersistence = useCallback(() => {
    const hadFrames = persistenceAccRef.current.frameCount > 0;
    persistenceAccRef.current.clear();
    if (hadFrames) {
      setPersistenceFrameCount(0);
      setPersistenceRevision((r) => r + 1);
    }
  }, []);

  const accumulatePersistenceFrame = useCallback(
    (item: CaptureItem, modeOverride?: PersistenceMode): number => {
      const mode = modeOverride ?? settingsRef.current.persistenceMode ?? "off";
      if (mode === "off" || item.kind === "lcd-screenshot") return 0;
      const curPlot = plotModeRef.current;
      if (curPlot !== "yt" && curPlot !== "xy") return 0;
      return persistenceAccRef.current.accumulateCapture(item, {
        plotMode: curPlot,
        mode,
        manualScale: settingsRef.current.manualScale,
        useVisibleSlice: settingsRef.current.useVisibleSlice,
        xySwapAxes: xySwapAxesRef.current,
      }, performance.now());
    },
    [],
  );

  const handlePersistenceModeChange = useCallback(
    (nextMode: PersistenceMode) => {
      setSettings((s) => ({ ...s, persistenceMode: nextMode }));
      if (nextMode === "off") {
        clearPersistence();
        return;
      }
      // If user turns persistence on while viewing an active/frozen live waveform,
      // seed frame #1 immediately so the very next sweep starts overlaying cleanly.
      const curLive = livePreviewRef.current;
      if (
        curLive &&
        curLive.kind !== "lcd-screenshot" &&
        persistenceAccRef.current.frameCount === 0
      ) {
        const count = accumulatePersistenceFrame(curLive, nextMode);
        setPersistenceFrameCount(count);
        if (count > 0) {
          setPersistenceRevision((r) => r + 1);
        }
      } else {
        setPersistenceRevision((r) => r + 1);
      }
    },
    [accumulatePersistenceFrame, clearPersistence],
  );
  const [showCh1, setShowCh1] = useState(true);
  const [showCh2, setShowCh2] = useState(true);
  const [showDeviceX, setShowDeviceX] = useState(false);
  const [showDeviceY, setShowDeviceY] = useState(false);
  const [viewState, setViewState] = useState<{ captureId: string | null; view: PlotView }>({
    captureId: null,
    view: UNIT_VIEW,
  });
  const [xyViewState, setXyViewState] = useState<{ captureId: string | null; view: PlotView }>({
    captureId: null,
    view: UNIT_VIEW,
  });
  const [fftViewState, setFftViewState] = useState<{ captureId: string | null; view: PlotView }>({
    captureId: null,
    view: UNIT_VIEW,
  });
  const [localTraceOffsetState, setLocalTraceOffsetState] = useState<{
    captureId: string | null;
    ch1DeltaPx: number;
    ch2DeltaPx: number;
  }>({ captureId: null, ch1DeltaPx: 0, ch2DeltaPx: 0 });
  const [cursors, setCursors] = useState<CursorState>({
    xEnabled: false,
    yEnabled: false,
    x1: 0.25,
    x2: 0.75,
    y1: 0.25,
    y2: 0.75,
  });

  // Logs
  const logIdRef = useRef(1);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [acknowledgedLogId, setAcknowledgedLogId] = useState(0);
  const appendLog = useCallback((
    message: string,
    level: LogEntry["level"] = "info",
    fpgaTransferAnomaly?: true,
  ) => {
    const time = new Date().toTimeString().slice(0, 8);
    const id = logIdRef.current++;
    const entry: LogEntry = { id, time, level, message };
    if (import.meta.env.DEV && fpgaTransferAnomaly) entry.fpgaTransferAnomaly = true;
    setLogs((prev) => [...prev.slice(-399), entry]);
  }, []);
  const unreadFpgaDiagnostics = useMemo(() => import.meta.env.DEV && !logOpen
    ? logs.filter((entry) => entry.id > acknowledgedLogId && entry.fpgaTransferAnomaly).length
    : 0, [acknowledgedLogId, logOpen, logs]);

  const toggleDiagnosticLog = (open?: boolean): void => {
    if (import.meta.env.DEV) setAcknowledgedLogId(logIdRef.current - 1);
    setLogOpen((previous) => open ?? !previous);
  };

  const ensurePersistentStorage = useCallback(() => {
    if (persistRequestedRef.current) return;
    persistRequestedRef.current = true;
    void requestPersistentStorage().then((status) => {
      if (status === "persisted") {
        appendLog("Browser granted persistent storage for saved captures.", "info");
      } else if (status === "denied") {
        appendLog(
          "Browser did not grant persistent storage; saved captures may be evicted under disk pressure.",
          "warn",
        );
      }
    });
  }, [appendLog]);

  // Persist settings
  useEffect(() => {
    const res = saveSettings(settings);
    if (!res.ok) {
      if (!settingsSaveFailedRef.current) {
        settingsSaveFailedRef.current = true;
        const msg = `Failed to save settings to localStorage: ${res.error ?? "unknown error"}`;
        setStatusText(msg);
        appendLog(msg, "err");
      }
    } else {
      settingsSaveFailedRef.current = false;
    }
  }, [settings, appendLog]);

  const syncFromLinkedFolder = useCallback(
    async (handle: GalleryDirectoryHandle): Promise<void> => {
      galleryFolderStatusRef.current = "syncing";
      setGalleryFolderStatus("syncing");
      setGalleryFolderError(null);
      try {
        const existingByFilename = new Map<string, CaptureItem[]>();
        for (const item of capturesRef.current) {
          if (!item.folderFilename) continue;
          const bucket = existingByFilename.get(item.folderFilename);
          if (bucket) bucket.push(item);
          else existingByFilename.set(item.folderFilename, [item]);
        }
        const scan = await scanGalleryFolder(handle, {
          deviceVariant: settingsRef.current.deviceVariant,
          existingByFilename,
        });
        setFolderProjects(scan.projects);
        const { next, added, removedIds } = reconcileFolderCaptures(capturesRef.current, scan);
        capturesRef.current = next;
        setCaptures(next);
        if (removedIds.length > 0) {
          const removedSet = new Set(removedIds);
          setSelectedId((prev) =>
            prev && removedSet.has(prev) ? (next[next.length - 1]?.id ?? null) : prev,
          );
          for (const id of removedIds) {
            void deleteCaptureFromDb(id).then((res) => {
              if (!res.ok) appendLog(`Failed to delete removed capture from IndexedDB: ${res.error ?? "unknown error"}`, "err");
            });
          }
        } else if (next.length > 0) {
          setSelectedId((prev) => prev ?? next[next.length - 1]?.id ?? null);
        }
        if (added.length > 0) {
          ensurePersistentStorage();
          for (const item of added) {
            void saveCaptureToDb(item).then((res) => {
              if (!res.ok) appendLog(`Failed to cache "${item.title}" in IndexedDB: ${res.error ?? "unknown error"}`, "err");
            });
          }
        }
        for (const warning of scan.warnings) {
          appendLog(warning, "warn");
        }
        const parts: string[] = [];
        if (added.length > 0) parts.push(`${added.length} added`);
        if (removedIds.length > 0) parts.push(`${removedIds.length} removed`);
        const summary = parts.length > 0
          ? `Synced folder "${handle.name}" (${parts.join(", ")}).`
          : `Synced folder "${handle.name}" (${scan.captures.length} file(s)).`;
        setStatusText(summary);
        appendLog(summary, "ok");
        galleryFolderStatusRef.current = "connected";
        setGalleryFolderStatus("connected");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setGalleryFolderError(msg);
        appendLog(`Failed to sync gallery folder "${handle.name}": ${msg}`, "err");
        const isPermissionErr =
          err && typeof err === "object" && "name" in err && err.name === "NotAllowedError";
        const nextStatus: GalleryFolderStatus = isPermissionErr ? "needs-permission" : "connected";
        galleryFolderStatusRef.current = nextStatus;
        setGalleryFolderStatus(nextStatus);
      }
    },
    [appendLog, ensurePersistentStorage],
  );

  const mirrorCaptureToFolder = useCallback(
    (item: CaptureItem): void => {
      const handle = galleryFolderHandleRef.current;
      if (galleryFolderStatusRef.current !== "connected" || !handle || item.folderFilename) {
        return;
      }
      void writeCaptureToFolder(handle, item, settingsRef.current.manualScale).then((res) => {
        if (!res.ok) {
          const msg = `Failed to save "${item.title}" to folder "${handle.name}": ${res.error ?? "unknown error"}`;
          setGalleryFolderError(msg);
          appendLog(msg, "err");
          return;
        }
        if (res.skipped || !res.filename) return;
        const filename = res.filename;
        setCaptures((prev) => {
          const next = prev.map((c) => (c.id === item.id ? { ...c, folderFilename: filename } : c));
          capturesRef.current = next;
          return next;
        });
        void saveCaptureToDb({ ...item, folderFilename: filename }).then((dbRes) => {
          if (!dbRes.ok) {
            appendLog(`Failed to update folder metadata for "${item.title}" in IndexedDB: ${dbRes.error ?? "unknown error"}`, "err");
          }
        });
      });
    },
    [appendLog],
  );

  // Hydrate captures and linked gallery folder handle from IndexedDB on mount
  useEffect(() => {
    let active = true;
    void loadCapturesFromDb((err) => {
      if (!active) return;
      const msg = `Failed to load saved captures from IndexedDB: ${err}`;
      setStatusText(msg);
      appendLog(msg, "err");
    }).then(async (loaded) => {
      if (!active) return;
      if (loaded.length > 0) {
        capturesRef.current = loaded;
        setCaptures(loaded);
        const last = loaded[loaded.length - 1];
        if (last) setSelectedId(last.id);
        ensurePersistentStorage();
      }
      setCapturesLoaded(true);

      const handle = await loadGalleryFolderHandle();
      if (!active || !handle) return;
      galleryFolderHandleRef.current = handle;
      setGalleryFolderName(handle.name);
      const perm = await queryFolderPermission(handle);
      if (!active) return;
      if (perm === "granted") {
        await syncFromLinkedFolder(handle);
      } else {
        galleryFolderStatusRef.current = "needs-permission";
        setGalleryFolderStatus("needs-permission");
      }
    });
    if (!initLoggedRef.current) {
      initLoggedRef.current = true;
      const anyTransport = webUsbAvailable || webSerialAvailable;
      appendLog(
        anyTransport
          ? activeTransportMode === "webserial"
            ? hostPlatform === "windows"
              ? "Ready (default: Web Serial). On Windows, ensure 'Disable ModemHandShake' is enabled in CH340 driver properties — or switch to WebUSB (Zadig/WinUSB)."
              : "Ready (default: Web Serial). Connect to your CH340 serial port, switch to WebUSB, or drop capture files."
            : "Ready (default: WebUSB). Connect via WebUSB or drop capture files."
          : "Web Serial / WebUSB unavailable in this browser. Offline viewing and export are fully enabled.",
        anyTransport ? "ok" : "warn",
      );
    }
    return () => {
      active = false;
    };
  }, [activeTransportMode, appendLog, hostPlatform, webSerialAvailable, webUsbAvailable]);

  // Clean up USB connection on unmount
  useEffect(() => {
    return () => {
      if (rxFlushTimerRef.current !== null) {
        clearTimeout(rxFlushTimerRef.current);
        rxFlushTimerRef.current = null;
      }
      if (dmmSilenceTimerRef.current !== null) {
        clearTimeout(dmmSilenceTimerRef.current);
        dmmSilenceTimerRef.current = null;
      }
      if (livePreviewRafRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(livePreviewRafRef.current);
        livePreviewRafRef.current = null;
      }
      skipStopFullCaptureRef.current = true;
      pollActiveRef.current = null;
      openOscPollRunRef.current?.abort();
      openOscPollRunRef.current = null;
      linkRef.current?.dispose();
      const session = sessionRef.current;
      if (session) void session.close();
      else void transportRef.current?.close();
    };
  }, []);

  const activeCapture = useMemo(() => {
    if (reviewedWaveform) return reviewedWaveform;
    if (livePreview) return livePreview;
    return captures.find((c) => c.id === selectedId) ?? captures[captures.length - 1] ?? null;
  }, [reviewedWaveform, livePreview, captures, selectedId]);
  const calibratedPreview = Boolean(activeCapture?.timing && activeCapture.kind === "live-envelope");
  const canUseFft = !calibratedPreview;
  const canUseXy = !activeCapture?.timing || (!calibratedPreview && Boolean(activeCapture.ch1 && activeCapture.ch2));
  const waveformView = resolveWaveformView(settings, plotMode);
  const densityCenter = settings.densityCenter ?? DEFAULT_SETTINGS.densityCenter;
  const densityAreas = settings.densityAreas ?? DEFAULT_SETTINGS.densityAreas;
  const densityXResolution = settings.densityXResolution ?? DEFAULT_SETTINGS.densityXResolution;
  useEffect(() => {
    if ((plotMode === "fft" && !canUseFft) || (plotMode === "xy" && !canUseXy)) setPlotMode("yt");
  }, [canUseFft, canUseXy, plotMode]);

  const hasLiveWaveform = Boolean(livePreview && livePreview.kind !== "lcd-screenshot");
  useEffect(() => {
    if (!hasLiveWaveform) {
      clearPersistence();
    }
  }, [hasLiveWaveform, clearPersistence]);

  useEffect(() => {
    clearPersistence();
  }, [plotMode, xySwapAxes, settings.useVisibleSlice, clearPersistence]);

  const persistenceMode = settings.persistenceMode ?? "off";
  const historyReplay = useMemo(() => {
    if (!reviewFrames || reviewFrames.length < 2 || persistenceMode === "off" || plotMode === "fft") {
      return null;
    }
    const options: PersistenceCaptureOptions = {
      plotMode,
      mode: persistenceMode,
      manualScale: settings.manualScale,
      useVisibleSlice: settings.useVisibleSlice,
      xySwapAxes,
    };
    return { frames: reviewFrames, options };
  }, [reviewFrames, persistenceMode, plotMode, settings.manualScale, settings.useVisibleSlice, xySwapAxes]);
  const [historyPersistence, setHistoryPersistence] = useState<{
    replay: NonNullable<typeof historyReplay>;
    data: PersistenceRenderData | null;
  } | null>(null);

  useEffect(() => {
    setHistoryPersistence(null);
    if (!historyReplay) return;
    const controller = new AbortController();
    void replayWaveformPersistence(historyReplay.frames, historyReplay.options, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setHistoryPersistence({ replay: historyReplay, data });
      });
    return () => controller.abort();
  }, [historyReplay]);

  const reviewedPersistence = historyPersistence?.replay === historyReplay
    ? historyPersistence.data
    : null;
  const livePersistence =
    hasLiveWaveform &&
    activeCapture === livePreview &&
    (plotMode === "yt" || plotMode === "xy")
      ? persistenceAccRef.current.getRenderData(plotMode, persistenceMode)
      : null;
  const activePersistence = reviewedWaveform ? reviewedPersistence : livePersistence;

  const handleReviewWaveform = (frame: CaptureItem | null): void => {
    if (!frame) {
      setReviewFrames(null);
      return;
    }
    const index = waveformHistory.indexOf(frame);
    // Keep the selected frame and its context steady even as the live buffer rolls over.
    if (index >= 0) setReviewFrames(waveformHistory.slice(0, index + 1));
  };

  const reviewingHistory = reviewedWaveform !== null;
  const reviewView = reviewingHistory ? historyView : null;
  const activeCaptureId = activeCapture?.id ?? null;
  const activeView = reviewView?.yt ??
    (activeCapture && viewState.captureId === activeCaptureId ? viewState.view : UNIT_VIEW);
  const activeXyView = reviewView?.xy ??
    (activeCapture && xyViewState.captureId === activeCaptureId ? xyViewState.view : UNIT_VIEW);
  const activeFftView = reviewView?.fft ??
    (activeCapture && fftViewState.captureId === activeCaptureId ? fftViewState.view : UNIT_VIEW);

  const handlePlotViewChange = useCallback((mode: PlotMode, view: PlotView) => {
    if (reviewingHistory) {
      setHistoryView((previous) => ({ ...previous, [mode]: view }));
      return;
    }
    const next = { captureId: activeCaptureId, view };
    if (mode === "yt") setViewState(next);
    else if (mode === "xy") setXyViewState(next);
    else setFftViewState(next);
  }, [activeCaptureId, reviewingHistory]);

  const remoteControlCanvasActive = Boolean(
    !reviewedWaveform &&
      remoteControlOpen &&
      connected &&
      supportsControl &&
      !dmmStreaming &&
      !flashingActive &&
      remoteControlState &&
      remoteControlState.systemState === 1 &&
      !remoteControlState.menuOpen,
  );
  const remoteControlLiveActive = Boolean(remoteControlCanvasActive && pollMode === "fpga");
  const hasLocalOffset = !remoteControlLiveActive && activeCaptureId !== null &&
    localTraceOffsetState.captureId === activeCaptureId;
  const activeLocalCh1ShiftPx = reviewView?.ch1ShiftPx ?? (hasLocalOffset ? localTraceOffsetState.ch1DeltaPx : 0);
  const activeLocalCh2ShiftPx = reviewView?.ch2ShiftPx ?? (hasLocalOffset ? localTraceOffsetState.ch2DeltaPx : 0);

  const resolvedScale = useMemo(
    () => resolveCaptureScale(activeCapture, settings.manualScale),
    [activeCapture, settings.manualScale],
  );

  const eresConfig = useMemo(
    () => normalizeEresConfig(settings.eres),
    [settings.eres],
  );

  const filteredCapture = useMemo(
    () => applyEresToCapture(activeCapture, eresConfig),
    [activeCapture, eresConfig],
  );
  const displayCapture = filteredCapture;
  const measurementCapture = eresConfig.applyToMeasurements ? filteredCapture : activeCapture;
  const eresBadge = useMemo(
    () => formatEresBadge(eresConfig, activeCapture, resolvedScale, showCh1, showCh2),
    [eresConfig, activeCapture, resolvedScale, showCh1, showCh2],
  );

  const xyData = useMemo(
    () =>
      plotMode === "xy"
        ? extractXyData(measurementCapture, resolvedScale, settings.useVisibleSlice, xySwapAxes)
        : null,
    [plotMode, measurementCapture, resolvedScale, settings.useVisibleSlice, xySwapAxes],
  );

  const fftResult = useMemo(
    () =>
      plotMode === "fft"
        ? computeCaptureFft(
            measurementCapture,
            resolvedScale,
            fftConfig,
            settings.useVisibleSlice,
            showCh1,
            showCh2,
          )
        : null,
    [plotMode, measurementCapture, resolvedScale, fftConfig, settings.useVisibleSlice, showCh1, showCh2],
  );

  const mathTraces = useMemo(
    () =>
      computeMathTraces(
        measurementCapture,
        resolvedScale,
        mathChannels,
        settings.useVisibleSlice,
        resolveTimeZeroUnitX(
          measurementCapture,
          resolvedScale,
          settings.useVisibleSlice,
          settings.timeZeroMode ?? "trigger",
        ),
      ),
    [measurementCapture, resolvedScale, mathChannels, settings.useVisibleSlice, settings.timeZeroMode],
  );

  const protocolResult = useMemo(
    () =>
      plotMode === "yt"
        ? decodeCaptureProtocol(
            measurementCapture,
            resolvedScale,
            protocolConfig,
            settings.useVisibleSlice,
          )
        : null,
    [plotMode, measurementCapture, resolvedScale, protocolConfig, settings.useVisibleSlice],
  );

  const handleFocusFftFreq = useCallback(
    (freqHz: number) => {
      if (!activeCapture || !fftResult) return;
      const centerU = fftFreqToUnitX(freqHz, fftResult);
      const targetSpan = fftConfig.freqScale === "log" ? 0.2 : 0.14;
      const lo = Math.max(0, Math.min(1 - targetSpan, centerU - targetSpan / 2));
      const hi = Math.min(1, lo + targetSpan);
      setPlotMode("fft");
      handlePlotViewChange("fft", { x: { lo, hi }, y: activeFftView.y });
    },
    [activeCapture, fftResult, fftConfig.freqScale, activeFftView.y, handlePlotViewChange],
  );

  const handleFocusTimeRange = useCallback(
    (startUnitX: number, endUnitX: number) => {
      if (!activeCapture) return;
      const span = Math.max(0.015, endUnitX - startUnitX);
      const pad = Math.max(span * 1.5, 0.02);
      const mid = (startUnitX + endUnitX) / 2;
      const targetSpan = Math.min(1, span + pad * 2);
      const lo = Math.max(0, Math.min(1 - targetSpan, mid - targetSpan / 2));
      const hi = Math.min(1, lo + targetSpan);
      setPlotMode("yt");
      handlePlotViewChange("yt", { x: { lo, hi }, y: activeView.y });
    },
    [activeCapture, activeView.y, handlePlotViewChange],
  );

  const handleUpdateMathChannel = useCallback((id: string, next: MathChannelConfig) => {
    setSettings((s) => {
      const list =
        Array.isArray(s.mathChannels) && s.mathChannels.length > 0
          ? s.mathChannels
          : DEFAULT_MATH_CHANNELS.map((c) => ({ ...c }));
      return {
        ...s,
        mathChannels: list.map((c) => (c.id === id ? next : c)),
      };
    });
  }, []);

  const handleAddMathChannel = useCallback(() => {
    setSettings((s) => {
      const list =
        Array.isArray(s.mathChannels) && s.mathChannels.length > 0
          ? s.mathChannels
          : DEFAULT_MATH_CHANNELS.map((c) => ({ ...c }));
      if (list.length >= MAX_MATH_CHANNELS) return s;
      const created = createNextMathChannel(list, Boolean(activeCapture?.ch2 ?? true));
      return { ...s, mathChannels: [...list, created] };
    });
  }, [activeCapture?.ch2]);

  const handleRemoveMathChannel = useCallback((id: string) => {
    setSettings((s) => {
      const list =
        Array.isArray(s.mathChannels) && s.mathChannels.length > 0
          ? s.mathChannels
          : DEFAULT_MATH_CHANNELS.map((c) => ({ ...c }));
      if (list.length <= 1) return s;
      return { ...s, mathChannels: list.filter((c) => c.id !== id) };
    });
  }, []);

  const storeCapture = useCallback((item: CaptureItem, beep = false) => {
    const activeProj = settingsRef.current.activeProject;
    const stored = !item.project && activeProj ? { ...item, project: activeProj } : item;
    setCaptures((prev) => {
      const next = [...prev, stored];
      capturesRef.current = next;
      return next;
    });
    ensurePersistentStorage();
    void saveCaptureToDb(stored).then((res) => {
      if (!res.ok) {
        const msg = `Failed to save capture "${stored.title}" to IndexedDB: ${res.error ?? "unknown error"}`;
        setStatusText(msg);
        appendLog(msg, "err");
      }
    });
    mirrorCaptureToFolder(stored);
    if (beep && settingsRef.current.beepOnCapture) {
      playCaptureBeep();
    }
  }, [appendLog, ensurePersistentStorage, mirrorCaptureToFolder]);

  const addCapture = useCallback(
    (item: CaptureItem, beep = false) => {
      cancelPendingLivePreview();
      setReviewFrames(null);
      setLivePreview(null);
      storeCapture(item, beep);
      setSelectedId(item.id);
    },
    [cancelPendingLivePreview, storeCapture],
  );

  const clearDmmSilenceTimer = useCallback(() => {
    if (dmmSilenceTimerRef.current !== null) {
      clearTimeout(dmmSilenceTimerRef.current);
      dmmSilenceTimerRef.current = null;
    }
  }, []);

  const checkScopeReturnAfterDmmSilence = useCallback(async () => {
    const link = linkRef.current;
    if (
      !link ||
      !dmmStreamingRef.current ||
      !dmmHasPacketInSessionRef.current ||
      dmmProbeInFlightRef.current ||
      busyRef.current
    ) {
      return;
    }
    dmmProbeInFlightRef.current = true;
    setDmmProbing(true);
    try {
      link.exitDmmMode();
      const target = settingsRef.current.targetBaud;
      const sync = await link.syncAndUpgradeBaud(target, undefined, 160);
      if (sync.detected && sync.info) {
        dmmHasPacketInSessionRef.current = false;
        setDmmStreaming(false);
        setDmmViewOpen(false);
        setCurrentBaud(sync.baud);
        applyScopeInfo(sync.info);
        const baudStr = sync.baud >= 1_000_000 ? `${sync.baud / 1_000_000}M` : `${sync.baud}`;
        setStatusText(`Scope mode detected · ZeeTweak v${sync.info.version} @ ${baudStr}`);
        appendLog(
          `DMM stream stopped and oscilloscope responded — restored ${baudStr} baud (DMM log preserved).`,
          "ok",
        );
      } else if (linkRef.current === link) {
        // Still silent (e.g. meter paused/off); resume listening at 2400 baud
        await link.enterDmmMode();
        setCurrentBaud(FS9922_BAUD_RATE);
      }
    } catch {
      if (linkRef.current === link) {
        await link.enterDmmMode().catch(() => undefined);
        setCurrentBaud(FS9922_BAUD_RATE);
      }
    } finally {
      dmmProbeInFlightRef.current = false;
      setDmmProbing(false);
    }
  }, [appendLog, applyScopeInfo]);

  const armDmmSilenceWatchdog = useCallback(() => {
    clearDmmSilenceTimer();
    dmmSilenceTimerRef.current = setTimeout(() => {
      dmmSilenceTimerRef.current = null;
      void checkScopeReturnAfterDmmSilence();
    }, DMM_SILENCE_PROBE_MS);
  }, [checkScopeReturnAfterDmmSilence, clearDmmSilenceTimer]);

  const handleDmmReading = useCallback(
    (reading: DmmReading) => {
      dmmHasPacketInSessionRef.current = true;
      armDmmSilenceWatchdog();
      if (dmmUiHoldRef.current) return;
      setDmmLatest(reading);
      setDmmHistory((prev) =>
        prev.length >= DMM_MAX_HISTORY
          ? [...prev.slice(prev.length - DMM_MAX_HISTORY + 1), reading]
          : [...prev, reading],
      );
      setStatusText(
        `DMM ${reading.displayDigits} ${reading.unitLabel} (${reading.modeLabel}) @ 2400`,
      );
    },
    [armDmmSilenceWatchdog],
  );

  const handleFramedDmmResult = useCallback((res: FramedDmmResult) => {
    const prev = miniDmmFlagsRef.current;
    if (
      prev.enabled !== res.enabled ||
      prev.valid !== res.valid ||
      prev.fullscreen !== res.fullscreen
    ) {
      miniDmmFlagsRef.current = {
        enabled: res.enabled,
        valid: res.valid,
        fullscreen: res.fullscreen,
      };
      setMiniDmmEnabledOnScope(res.enabled);
      setMiniDmmValid(res.valid);
      setMiniDmmFullscreenOnScope(res.fullscreen);
    }
    if (res.valid && res.reading && !dmmUiHoldRef.current) {
      const reading = res.reading;
      setDmmLatest(reading);
      setDmmHistory((hist) =>
        hist.length >= DMM_MAX_HISTORY
          ? [...hist.slice(hist.length - DMM_MAX_HISTORY + 1), reading]
          : [...hist, reading],
      );
    }
  }, []);

  const probeForAutoDmm = useCallback(async () => {
    const link = linkRef.current;
    if (
      !link ||
      link.dmmBaudRestoreError ||
      isFirmwareTab(toolsTabRef.current) ||
      dmmStreamingRef.current ||
      dmmProbeInFlightRef.current ||
      busyRef.current ||
      pollActiveRef.current !== null
    ) {
      return;
    }
    const now = performance.now();
    if (now - dmmLastProbeAtRef.current < DMM_PROBE_COOLDOWN_MS) {
      return;
    }
    dmmLastProbeAtRef.current = now;
    dmmProbeInFlightRef.current = true;
    setDmmProbing(true);
    try {
      const probe = await link.probeDmmStream(900);
      if (linkRef.current !== link) return;
      if (probe.detected && probe.firstReading) {
        setDmmStreaming(true);
        setDmmViewOpen(true);
        setCurrentBaud(FS9922_BAUD_RATE);
        handleDmmReading(probe.firstReading);
        appendLog(
          "Auto-detected fullscreen DMM (FS9922 @ 2400 baud) — switched to Multimeter view.",
          "ok",
        );
      } else {
        setCurrentBaud(link.baudRate);
      }
    } catch (error) {
      if (linkRef.current === link) {
        const message = error instanceof Error ? error.message : String(error);
        setCurrentBaud(link.baudRate);
        setStatusText(message);
        appendLog(message, "err");
      }
    } finally {
      dmmProbeInFlightRef.current = false;
      setDmmProbing(false);
    }
  }, [appendLog, handleDmmReading]);

  // Idle framed 0x13 Mini-DMM polling (~4.5 Hz) when scope advertises CAP_DMM.
  // During Live mode, 0x13 is interleaved directly inside the Live poll loop instead.
  useEffect(() => {
    if (!connected || !supportsDmm || dmmStreaming || flashingActive || firmwarePanelOpen || pollMode !== null) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let consecutiveErrors = 0;

    const schedule = (delayMs: number): void => {
      if (cancelled) return;
      timer = setTimeout(() => {
        timer = null;
        void tick();
      }, delayMs);
    };

    const tick = async (): Promise<void> => {
      if (cancelled || isFirmwareTab(toolsTabRef.current)) return;
      const link = linkRef.current;
      if (
        !link ||
        busyRef.current ||
        pollActiveRef.current !== null ||
        dmmStreamingRef.current ||
        dmmProbeInFlightRef.current ||
        firmware.isFlashing ||
        !link.isIdle
      ) {
        schedule(MINI_DMM_POLL_INTERVAL_MS);
        return;
      }

      try {
        const res = await link.readDmm(350);
        if (cancelled) return;
        consecutiveErrors = 0;
        handleFramedDmmResult(res);
        schedule(MINI_DMM_POLL_INTERVAL_MS);
      } catch {
        if (cancelled) return;
        consecutiveErrors++;
        if (
          consecutiveErrors === 2 &&
          !dmmViewOpenRef.current &&
          !busyRef.current &&
          pollActiveRef.current === null
        ) {
          void probeForAutoDmm();
        }
        schedule(MINI_DMM_POLL_BACKOFF_MS);
      }
    };

    schedule(MINI_DMM_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, [
    connected,
    supportsDmm,
    dmmStreaming,
    flashingActive,
    firmwarePanelOpen,
    pollMode,
    handleFramedDmmResult,
    probeForAutoDmm,
  ]);

  const runRemoteControl = useCallback(
    async (
      fn: (link: ZeeTweakLink) => Promise<ScopeControlState>,
      errorPrefix: string,
      setBusyFlag = false,
    ) => {
      const link = linkRef.current;
      if (!link || !supportsControlRef.current || dmmStreamingRef.current || firmware.isFlashing) {
        return;
      }
      if (setBusyFlag) setRemoteControlBusy(true);
      try {
        const next = await fn(link);
        setRemoteControlState(next);
        setRemoteControlError(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setRemoteControlError(`${errorPrefix}: ${msg}`);
        appendLog(`${errorPrefix}: ${msg}`, "warn");
      } finally {
        if (setBusyFlag) setRemoteControlBusy(false);
      }
    },
    [appendLog],
  );

  // Idle framed 0x15 scope state polling (~2 Hz) so physical button presses stay in sync.
  // During Live mode, 0x15 QUERY is interleaved inside the Live loop instead.
  useEffect(() => {
    if (
      !connected ||
      !supportsControl ||
      !remoteControlOpen ||
      dmmStreaming ||
      flashingActive ||
      firmwarePanelOpen ||
      pollMode !== null
    ) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedule = (delayMs: number): void => {
      if (cancelled) return;
      timer = setTimeout(() => {
        timer = null;
        void tick();
      }, delayMs);
    };

    const tick = async (): Promise<void> => {
      if (cancelled || isFirmwareTab(toolsTabRef.current)) return;
      const link = linkRef.current;
      if (
        !link ||
        busyRef.current ||
        pollActiveRef.current !== null ||
        dmmStreamingRef.current ||
        dmmProbeInFlightRef.current ||
        firmware.isFlashing ||
        !link.isIdle
      ) {
        schedule(SCOPE_CTRL_POLL_INTERVAL_MS);
        return;
      }
      try {
        const st = await link.queryScopeState(350);
        if (cancelled) return;
        setRemoteControlState(st);
        setRemoteControlError(null);
        schedule(SCOPE_CTRL_POLL_INTERVAL_MS);
      } catch {
        if (cancelled) return;
        schedule(SCOPE_CTRL_POLL_BACKOFF_MS);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, [connected, supportsControl, remoteControlOpen, dmmStreaming, flashingActive, firmwarePanelOpen, pollMode]);

  // Passive push handler (2048 B Gallery screenshot, ZWENV, or stock ASCII dump)
  const handlePassivePayload = useCallback(
    (payload: Uint8Array) => {
      try {
        const parsed = detectAndParse(payload, settingsRef.current.deviceVariant);
        if (!parsed) {
          if (looksLikeLowBaudDmmBurst(payload)) {
            void probeForAutoDmm();
            return;
          }
          appendLog(`Pushed data (${payload.length} B): ${toHex(payload)}`, "dim");
          return;
        }
        if (parsed.kind === "screenshot") {
          const item = captureFromScreenshotPacket(parsed.packet, payload);
          addCapture(item, true);
          setStatusText(`Received Gallery screenshot (${payload.length} B)`);
          appendLog(
            `Received 2048 B Gallery screenshot (${parsed.packet.device}, ${parsed.packet.scopeState.timebaseLabel}/div).`,
            "ok",
          );
        } else if (parsed.kind === "zwdump") {
          const item = captureFromZwDump(
            parsed.dump,
            payload,
            `Saved FPGA ${parsed.dump.scopeState.timebaseLabel}/div`,
          );
          addCapture(item, true);
          setStatusText(
            `Received saved FPGA waveform (${parsed.dump.rawCh1.length.toLocaleString()} pts, ${payload.length.toLocaleString()} B)`,
          );
          appendLog(
            `Received saved FPGA waveform (${parsed.dump.rawCh1.length.toLocaleString()} pts, ${parsed.dump.ch2Enabled ? "2-CH" : "1-CH"}, ${parsed.dump.scopeState.timebaseLabel}/div).`,
            "ok",
          );
        } else if (parsed.kind === "zwenv") {
          const item = captureFromZwEnv(parsed.env, payload);
          addCapture(item, true);
          setStatusText(`Received ZWENV envelope (${payload.length} B)`);
          appendLog(
            `Received ZWENV envelope (${parsed.env.columns} cols, ${parsed.env.ch2Enabled ? "2-CH" : "1-CH"}).`,
            "ok",
          );
        } else if (parsed.kind === "ascii") {
          for (const cap of parsed.captures) {
            const item = captureFromAscii(cap, payload);
            addCapture(item, true);
          }
          setStatusText(`Received ASCII dump (${parsed.captures.length} capture(s))`);
          appendLog(
            `Received stock ASCII debug dump (${payload.length} B, ${parsed.captures.length} capture(s)).`,
            "ok",
          );
        }
      } catch (err) {
        appendLog(
          `Passive parse failed (${payload.length} B): ${err instanceof Error ? err.message : String(err)}`,
          "err",
        );
      }
    },
    [addCapture, appendLog, probeForAutoDmm],
  );

  const disconnect = useCallback(async () => {
    openOscPollRunRef.current?.abort();
    openOscPollRunRef.current = null;
    clearDmmSilenceTimer();
    cancelPendingLivePreview();
    skipStopFullCaptureRef.current = true;
    freezeOnStopRef.current = false;
    pollActiveRef.current = null;
    dmmHasPacketInSessionRef.current = false;
    setPollMode(null);
    setLiveActiveSubmode(null);
    setLiveFps(null);
    setLiveWaveformStatus(null);
    setDmmStreaming(false);
    setDmmProbing(false);
    setMiniDmmUserPref("auto");
    linkRef.current?.dispose();
    linkRef.current = null;
    const session = sessionRef.current;
    sessionRef.current = null;
    setOpenOscSession(null);
    const t = transportRef.current;
    transportRef.current = null;
    connectedTransportModeRef.current = null;
    try {
      if (session) await session.close();
      else if (t) await t.close();
    } finally {
      setConnected(false);
      setDeviceLabel("—");
      applyScopeInfo(null);
      setStatusText("Disconnected");
      appendLog("Disconnected.", "dim");
    }
  }, [appendLog, applyScopeInfo, cancelPendingLivePreview, clearDmmSilenceTimer]);

  const attachScopeLink = useCallback((transport: ByteTransport) => {
    const link = new ZeeTweakLink(transport, {
      onPassiveData: handlePassivePayload,
      onDmmReading: handleDmmReading,
      onSuspectedDmmStream: () => void probeForAutoDmm(),
      onRxBytes: handleRxBytes,
      onLog: appendLog,
    });
    link.setAckWindow(settingsRef.current.ackWindow ?? 4);
    linkRef.current = link;
    sessionRef.current = createZeeweiiSession(transport, link);
    return link;
  }, [appendLog, handleDmmReading, handlePassivePayload, handleRxBytes, probeForAutoDmm]);

  const syncScopeLink = useCallback(async (link: ZeeTweakLink, afterFlash = false) => {
    const targetBaud = settingsRef.current.targetBaud;
    const onProbe = (rate: number) => {
      if (linkRef.current !== link) return;
      setCurrentBaud(rate);
      const baud = rate >= 1_000_000 ? `${rate / 1_000_000}M` : rate;
      setStatusText(afterFlash ? `Detecting rebooted scope @ ${baud}...` : `Auto-baud probing ${baud}...`);
    };
    let sync = await link.syncAndUpgradeBaud(targetBaud, onProbe);
    // The first HELLO can arrive before the rebooted firmware starts listening.
    if (afterFlash && !sync.info && linkRef.current === link) {
      sync = await link.syncAndUpgradeBaud(targetBaud, onProbe);
    }
    if (linkRef.current !== link) return null;
    setCurrentBaud(sync.baud);
    applyScopeInfo(sync.info);
    if (sync.info) {
      setMiniDmmUserPref("auto");
      const baud = sync.baud >= 1_000_000 ? `${sync.baud / 1_000_000}M` : sync.baud;
      setStatusText(`Ready · ZeeTweak v${sync.info.version} @ ${baud}`);
      appendLog(
        `${afterFlash ? "Scope responded after flashing" : "Auto-baud ready"} at ${baud} baud (proto v${sync.info.version}, caps=0x${sync.info.caps.toString(16)}, ${formatScopeCapsLog(sync.info)}).`,
        "ok",
      );
    }
    return sync;
  }, [appendLog, applyScopeInfo]);

  const attachTransport = useCallback(
    async (
      transport: ByteTransport,
      mode: TransportMode,
      connectMeta: string,
      startedAt: number,
    ) => {
      connectedAtRef.current = performance.now();
      connectedTransportModeRef.current = mode;

      transport.onDisconnect((reason) => {
        if (transportRef.current !== transport) return;
        const elapsedSinceOpen = performance.now() - connectedAtRef.current;
        const wasWindowsWebSerial =
          hostPlatform === "windows" && connectedTransportModeRef.current === "webserial";
        connectedTransportModeRef.current = null;
        if (reason) appendLog(reason, "warn");
        if (reason && wasWindowsWebSerial && elapsedSinceOpen < 3500) {
          setConnectionModalHint(
            "Port dropped right after opening on Windows. Enable 'Disable ModemHandShake' in Device Manager (CH340 -> Properties -> Port Settings -> Advanced) or switch to WebUSB.",
          );
          setConnectionModalMode("settings");
          appendLog(
            "Hint: Port dropped right after opening on Windows. If the DSO3D12 powered off, enable 'Disable ModemHandShake' in Device Manager (CH340 -> Properties -> Port Settings -> Advanced) or switch to WebUSB.",
            "warn",
          );
        }
        clearDmmSilenceTimer();
        cancelPendingLivePreview();
        skipStopFullCaptureRef.current = true;
        freezeOnStopRef.current = false;
        pollActiveRef.current = null;
        dmmHasPacketInSessionRef.current = false;
        setPollMode(null);
        setLiveActiveSubmode(null);
        setLiveFps(null);
        setLiveWaveformStatus(null);
        setDmmStreaming(false);
        setDmmProbing(false);
        setMiniDmmUserPref("auto");
        linkRef.current?.dispose();
        linkRef.current = null;
        sessionRef.current = null;
        transportRef.current = null;
        setConnected(false);
        setDeviceLabel("—");
        applyScopeInfo(null);
        setStatusText("Disconnected");
      });

      transportRef.current = transport;
      firmwareConnectionRef.current++;
      const link = attachScopeLink(transport);
      setConnected(true);
      setSettings((s) => {
        const prev = s.whatsNewDevices ?? [];
        const whatsNewDevices = prev.includes("zeeweii") ? prev : [...prev, "zeeweii" as const];
        return {
          ...s,
          transportMode: mode,
          hasConnectedOnce: true,
          whatsNewDevices,
        };
      });
      setConnectionModalMode(null);
      setConnectionModalHint(null);
      setDeviceLabel(transport.deviceLabel);
      setCurrentBaud(transport.baudRate);
      setStatusText("Auto-detecting scope baud...");

      const dt = (performance.now() - startedAt).toFixed(1);
      const modeName = mode === "webserial" ? "Web Serial" : "WebUSB";
      appendLog(
        `${modeName} connected in ${dt} ms! ${transport.deviceLabel}, ${connectMeta}`,
        "ok",
      );

      if ((settingsRef.current.autoBaudOnConnect ?? true) === false) {
        setStatusText(`Connected (${transport.deviceLabel}) @ ${transport.baudRate}`);
        return;
      }

      // Auto-detect current scope baud and upgrade to preferred targetBaud on ZeeTweak 5.x
      const sync = await syncScopeLink(link);
      if (sync && !sync.info) {
        // Check if the scope is already in fullscreen DMM mode (FS9922 @ 2400 baud)
        setStatusText("Checking for fullscreen DMM @ 2400 baud...");
        const dmmProbe = await link.probeDmmStream(850).catch((error: unknown) => {
          if (linkRef.current === link) {
            const message = error instanceof Error ? error.message : String(error);
            setCurrentBaud(link.baudRate);
            setStatusText(message);
            appendLog(message, "err");
          }
          return null;
        });
        if (!dmmProbe || linkRef.current !== link) return;
        if (dmmProbe.detected && dmmProbe.firstReading) {
          applyScopeInfo(null);
          setDmmStreaming(true);
          setDmmViewOpen(true);
          setCurrentBaud(FS9922_BAUD_RATE);
          handleDmmReading(dmmProbe.firstReading);
          appendLog(
            "Detected fullscreen DMM mode on connect (FS9922 @ 2400 baud).",
            "ok",
          );
          return;
        }
        setCurrentBaud(link.baudRate);
        applyScopeInfo(null);
        setStatusText(`Connected @ 115200 (passive / stock mode)`);
        appendLog(
          "No ZeeTweak 5.x HELLO or FS9922 DMM stream — staying at 115200 baud for stock/Gallery passive capture.",
          "info",
        );
        if (hostPlatform === "windows" && mode === "webserial") {
          appendLog(
            "Tip: If your DSO3D12 powered off when opening the COM port, enable 'Disable ModemHandShake' in the CH340 driver (see ? USB Setup) or switch to WebUSB.",
            "warn",
          );
        }
      }
    },
    [
      appendLog,
      applyScopeInfo,
      attachScopeLink,
      cancelPendingLivePreview,
      clearDmmSilenceTimer,
      handleDmmReading,
      hostPlatform,
      syncScopeLink,
    ],
  );

  const attachUsbDevice = useCallback(
    async (dev: USBDevice) => {
      const t0 = performance.now();
      const { transport, divisor } = await Ch340WebUsbTransport.open(dev, {
        initialBaud: settingsRef.current.initialBaud,
        sendModemOff: true,
        onError: (err) => appendLog(`USB read error: ${err.message}`, "err"),
      });
      await attachTransport(
        transport,
        "webusb",
        `chipVer=[${transport.chipVersion}], reg 0x1312=0x${divisor.val.toString(16).padStart(4, "0")}`,
        t0,
      );
    },
    [appendLog, attachTransport],
  );

  const attachSerialPort = useCallback(
    async (port: Parameters<typeof WebSerialTransport.open>[0], family: "zeeweii" | "openosc") => {
      if (family === "openosc") {
        const transport = await WebSerialTransport.openCdc(port, {
          onError: (err) => appendLog(`OpenOSC serial read error: ${err.message}`, "err"),
          onWarning: (message) => appendLog(`OpenOSC: ${message}`, "warn"),
        });
        const unsubscribe = transport.onData((bytes) => handleRxBytes(bytes.byteLength));
        transport.onDisconnect(unsubscribe);
        const session = await connectOpenOsc(transport);
        if (!transport.isConnected) {
          await session.close();
          throw new Error("OpenOSC disconnected during identification");
        }
        applyScopeInfo(null);
        sessionRef.current = session;
        setOpenOscSession(session);
        transport.onDisconnect((reason) => {
          if (sessionRef.current !== session) return;
          if (reason) appendLog(reason, "warn");
          void disconnect();
        });
        const label = `${session.identity.model} · OpenOSC ${session.identity.firmware}`;
        setConnected(true);
        setDmmViewOpen(false);
        setSettings((s) => {
          const prev = s.whatsNewDevices ?? [];
          const whatsNewDevices = prev.includes("openosc") ? prev : [...prev, "openosc" as const];
          return {
            ...s,
            hasConnectedOnce: true,
            whatsNewDevices,
          };
        });
        setDeviceLabel(label);
        setConnectionModalMode(null);
        setConnectionModalHint(null);
        setStatusText(`Ready · ${label}`);
        appendLog(`Connected over USB CDC · ${label}`, "ok");
        return;
      }
      const t0 = performance.now();
      const { transport } = await WebSerialTransport.open(port, {
        initialBaud: settingsRef.current.initialBaud,
        sendModemOff: true,
        onError: (err) => appendLog(`Serial read error: ${err.message}`, "err"),
      });
      await attachTransport(transport, "webserial", `baud=${transport.baudRate}`, t0);
    },
    [appendLog, applyScopeInfo, attachTransport, disconnect, handleRxBytes],
  );

  const handleConnect = async (
    overrideMode?: TransportMode,
    overrideFamily?: DeviceFamily,
  ): Promise<void> => {
    const family = overrideFamily ?? activeDeviceFamily;
    const mode = family === "openosc" ? "webserial" : (overrideMode ?? activeTransportMode);
    const isInitialConnect = !(settingsRef.current.hasConnectedOnce ?? false);
    let connectingOpenOsc = family === "openosc";
    setBusy(true);
    try {
      if (mode === "webserial") {
        const filters = family === "openosc" ? [OPENOSC_USB_FILTER] :
          family === "auto" ? [...CH340_SERIAL_FILTERS, OPENOSC_USB_FILTER] : CH340_SERIAL_FILTERS;
        const port = await WebSerialTransport.requestPort(filters);
        const detected = serialDeviceFamily(port.getInfo(), family);
        if (!detected) throw new Error("Unrecognized serial port. Choose the instrument family explicitly.");
        connectingOpenOsc = detected === "openosc";
        await attachSerialPort(port, detected);
      } else {
        const dev = await Ch340WebUsbTransport.requestDevice(true);
        await attachUsbDevice(dev);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const label = mode === "webserial" ? "Web Serial" : "WebUSB";
      appendLog(`${label} connect failed: ${msg}`, "err");
      const isCancelled = /no port selected|no device selected|cancel/i.test(msg);
      if (connectingOpenOsc && !isCancelled) {
        setConnectionModalHint(`${msg.replace(/\.$/, "")}. Check that the OpenOSC USB controller is active in the 200/100 profile and the port is free.`);
        setConnectionModalMode(isInitialConnect ? "initial-connect" : "settings");
      } else if (mode === "webusb" && /claim|access|denied|protected/i.test(msg)) {
        const hint =
          hostPlatform === "linux"
            ? "On Linux, the kernel ch341 driver claims CH340 by default. Run 'sudo rmmod ch341' (with udev uaccess rule) to use WebUSB, or switch transport to Web Serial."
            : hostPlatform === "macos"
              ? "On macOS, the built-in AppleUSBCHCOM driver locks CH340 interfaces. Switch transport to Web Serial."
              : "On Windows, use Zadig (Options -> List All Devices -> USB Serial 1A86:7523 -> WinUSB), or switch transport to Web Serial with 'Disable ModemHandShake'.";
        setConnectionModalHint(hint);
        setConnectionModalMode(isInitialConnect ? "initial-connect" : "settings");
        appendLog(`Hint: ${hint}`, "warn");
      } else if (
        mode === "webserial" &&
        hostPlatform === "windows" &&
        !isCancelled
      ) {
        const hint =
          "On Windows, ensure the WCH CH340 driver has 'Disable ModemHandShake' enabled and no other app holds the COM port (or switch to WebUSB).";
        setConnectionModalHint(hint);
        setConnectionModalMode(isInitialConnect ? "initial-connect" : "settings");
        appendLog(`Hint: ${hint}`, "warn");
      } else if (isInitialConnect) {
        const hint = isCancelled
          ? "No device was selected. If your scope didn't appear in the browser picker, try switching between Web Serial and WebUSB below or check the driver setup."
          : msg;
        setConnectionModalHint(hint);
        setConnectionModalMode("initial-connect");
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const effectiveMode: TransportMode = activeDeviceFamily === "openosc" ? "webserial" : activeTransportMode;
    const available = effectiveMode === "webserial" ? webSerialAvailable : webUsbAvailable;
    if (connected || !(settings.hasConnectedOnce ?? false) || !available) {
      setCanReconnect(false);
      return;
    }

    let cancelled = false;
    const refresh = () => {
      void hasUniqueReconnectCandidate(effectiveMode, activeDeviceFamily).then((ready) => {
        if (!cancelled) setCanReconnect(ready);
      });
    };

    refresh();
    const unsubscribe = subscribeKnownDeviceChanges(effectiveMode, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener("focus", refresh);
    };
  }, [connected, activeDeviceFamily, activeTransportMode, settings.hasConnectedOnce, webUsbAvailable, webSerialAvailable]);

  const handleReconnect = async (
    overrideMode?: TransportMode,
    overrideFamily?: DeviceFamily,
    options?: { fallbackToConnect?: boolean },
  ): Promise<void> => {
    const family = overrideFamily ?? activeDeviceFamily;
    const mode = family === "openosc" ? "webserial" : (overrideMode ?? activeTransportMode);
    const isInitialConnect = !(settingsRef.current.hasConnectedOnce ?? false);
    setBusy(true);
    try {
      const result = await findReconnectCandidate(mode, family);
      if (!result.candidate) {
        if (options?.fallbackToConnect) {
          await handleConnect(overrideMode, overrideFamily);
          return;
        }
        if (result.kind === "serial") {
          throw new Error(
            result.count
              ? "Multiple remembered serial ports. Use Connect to choose the instrument."
              : "No matching remembered serial port. Use Connect to choose the instrument.",
          );
        }
        throw new Error(
          result.count
            ? "Multiple remembered USB devices. Use Connect to choose the instrument."
            : "No remembered USB device. Use Connect to choose the instrument.",
        );
      }

      if (result.kind === "serial") {
        await attachSerialPort(result.candidate.port, result.candidate.detected);
      } else {
        await attachUsbDevice(result.candidate);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`Reconnect failed: ${msg}`, "err");
      setConnectionModalHint(msg);
      setConnectionModalMode(isInitialConnect ? "initial-connect" : "settings");
    } finally {
      setBusy(false);
    }
  };

  const handleRequestConnect = (): void => {
    if (!(settings.hasConnectedOnce ?? false) && (webUsbAvailable || webSerialAvailable)) {
      setConnectionModalHint(null);
      setConnectionModalMode("initial-connect");
      return;
    }
    void handleConnect();
  };

  const handleHello = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    try {
      const t0 = performance.now();
      const info = await link.hello(3);
      applyScopeInfo(info);
      const dt = (performance.now() - t0).toFixed(1);
      setStatusText(`ZeeTweak proto v${info.version} (${dt} ms)`);
      appendLog(
        `HELLO -> INFO OK in ${dt} ms: proto v${info.version}, maxCtrl=${info.maxControl}, maxData=${info.maxData}, caps=0x${info.caps.toString(16)} (${formatScopeCapsLog(info)})`,
        "ok",
      );
    } catch (err) {
      appendLog(`HELLO failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchBaud = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    try {
      const res = await link.negotiateBaud(settings.targetBaud);
      setCurrentBaud(res.baud);
      if (res.info) applyScopeInfo(res.info);
      setStatusText(`Baud: ${res.baud}`);
    } catch (err) {
      appendLog(`Baud switch failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleAutoBaud = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    try {
      const res = await link.autoDetectBaud(undefined, (rate) => {
        setCurrentBaud(rate);
        setStatusText(`Probing ${rate} baud...`);
      });
      setCurrentBaud(res.baud);
      applyScopeInfo(res.info);
      setStatusText(`Detected scope at ${res.baud} baud`);
      appendLog(
        `Detected ZeeTweak scope at ${res.baud} baud (proto v${res.info.version}, caps=0x${res.info.caps.toString(16)}, ${formatScopeCapsLog(res.info)}).`,
        "ok",
      );
    } catch (err) {
      appendLog(`Auto-baud failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const runLcdCapture = useCallback(
    async (live: boolean, updateStatus = true): Promise<string> => {
      const link = linkRef.current;
      if (!link) return "";
      const res = await link.captureLcdScreenshot();
      const image = parseZwShot(res.data);
      const item = captureFromZwShot(image, res.data);
      const kbps = (res.data.length / 1024 / (res.elapsedMs / 1000)).toFixed(1);
      const status = `LCD ${image.width}×${image.height} (${image.mode.toUpperCase()} ${res.data.length} B) in ${res.elapsedMs.toFixed(0)} ms (${kbps} KB/s)`;
      if (updateStatus) setStatusText(status);
      if (live) {
        scheduleLivePreview({ ...item, id: LIVE_LCD_PREVIEW_ID });
      } else {
        addCapture(item, true);
        appendLog(
          `LCD screenshot OK: ${res.data.length} B in ${res.frames} frames (${res.crcRetries} CRC retries), ${res.elapsedMs.toFixed(0)} ms.`,
          "ok",
        );
      }
      return status;
    },
    [addCapture, appendLog, scheduleLivePreview],
  );

  const runFpgaCapture = useCallback(
    async (live: boolean, updateStatus = true): Promise<WaveformCaptureResult> => {
      const session = sessionRef.current;
      const historyLoadRevision = historyLoadRevisionRef.current;
      if (!session) return { outcome: "discarded", status: "" };
      const result = await session.capture("waveform");
      if (sessionRef.current !== session || historyLoadRevisionRef.current !== historyLoadRevision) {
        return { outcome: "discarded", status: "" };
      }
      if (!result) {
        const status = session.identity.family === "openosc"
          ? "No waveform available (waiting for trigger or instrument busy)"
          : "Scope reports BUSY (waiting for trigger)";
        if (updateStatus) setStatusText(status);
        if (!live) appendLog(status, "warn");
        return { outcome: "busy", status };
      }
      const { item: capture, elapsedMs, transfer } = result;
      const item = live ? { ...capture, id: LIVE_FPGA_PREVIEW_ID } : capture;
      const ch1Count = item.ch1?.kind === "raw" ? item.ch1.samples.length : 0;
      const ch2Count = item.ch2?.kind === "raw" ? item.ch2.samples.length : 0;
      const status = transfer
        ? `FPGA CH1=${ch1Count}${ch2Count ? ` CH2=${ch2Count}` : ""} (${item.scopeState?.timebaseLabel}/div) in ${elapsedMs.toFixed(0)} ms`
        : `OpenOSC capture · ${getSampleCount(item).toLocaleString()} points in ${elapsedMs.toFixed(0)} ms`;
      if (updateStatus) setStatusText(status);
      if (live) {
        accumulatePersistenceFrame(item);
        scheduleLivePreview(item);
      } else if (session.identity.family === "openosc") {
        cancelPendingLivePreview();
        clearPersistence();
        setReviewFrames(null);
        publishLivePreview(item);
        if (settingsRef.current.beepOnCapture) playCaptureBeep();
        appendLog(status, "ok");
      } else {
        addCapture(item, true);
        appendLog(transfer
          ? `FPGA capture OK: ${item.rawBytes.length} B in ${transfer.frames} frames (${transfer.crcRetries} CRC retries), ${elapsedMs.toFixed(0)} ms.`
          : status, "ok");
      }
      return { outcome: "frame", status };
    },
    [accumulatePersistenceFrame, addCapture, appendLog, cancelPendingLivePreview, clearPersistence, publishLivePreview, scheduleLivePreview],
  );

  const runEnvelopeCapture = useCallback(async (): Promise<WaveformCaptureResult> => {
    const session = sessionRef.current;
    const historyLoadRevision = historyLoadRevisionRef.current;
    if (!session) return { outcome: "discarded", status: "" };
    const result = await session.capture("preview");
    if (sessionRef.current !== session || historyLoadRevisionRef.current !== historyLoadRevision) {
      return { outcome: "discarded", status: "" };
    }
    if (!result) {
      return { outcome: "busy", status: "" };
    }
    const item = { ...result.item, id: LIVE_ENV_PREVIEW_ID };
    accumulatePersistenceFrame(item);
    scheduleLivePreview(item);
    return {
      outcome: "frame",
      status: `Live ENV ${getSampleCount(item)} cols${item.ch2 ? " · 2-CH" : " · 1-CH"} (${item.scopeState?.timebaseLabel}/div) in ${result.elapsedMs.toFixed(0)} ms`,
    };
  }, [accumulatePersistenceFrame, scheduleLivePreview]);

  const handleCaptureLcd = async (): Promise<void> => {
    if (sessionRef.current?.identity.family === "openosc") return;
    setBusy(true);
    try {
      await runLcdCapture(false);
    } catch (err) {
      appendLog(`LCD capture failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleCaptureFpga = async (): Promise<void> => {
    const session = sessionRef.current;
    if (busyRef.current || !session?.capabilities.waveform) return;
    if (session.identity.family === "openosc") {
      busyRef.current = true;
      const wasPreviewing = openOscPollRunRef.current !== null;
      stopOpenOscPreview();
      setStatusText(wasPreviewing ? "OpenOSC capture queued after live preview…" : "Reading OpenOSC waveform…");
    }
    setBusy(true);
    try {
      await runFpgaCapture(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (sessionRef.current) setStatusText(message);
      appendLog(`Waveform capture failed: ${message}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const toggleOpenOscPreview = async (session: ScopeSession): Promise<void> => {
    if (!session.capabilities.preview || busyRef.current) return;
    if (openOscPollRunRef.current) {
      stopOpenOscPreview();
      setStatusText("OpenOSC live preview stopped");
      return;
    }
    const run = new AbortController();
    openOscPollRunRef.current = run;
    const isCurrentRun = () => openOscPollRunRef.current === run && sessionRef.current === session;
    setReviewFrames(null);
    clearPersistence();
    pollActiveRef.current = "fpga";
    setPollMode("fpga");
    setLiveActiveSubmode("envelope");
    setLiveFps(null);
    setLiveWaveformStatus(null);
    setStatusText("Waiting for OpenOSC acquisition…");
    let fpsStartedAt: number | null = null;
    let framesSinceUpdate = 0;
    try {
      while (isCurrentRun()) {
        const result = await session.capture("preview", run.signal);
        if (!isCurrentRun()) break;
        if (result) {
          const item = { ...result.item, id: LIVE_ENV_PREVIEW_ID };
          accumulatePersistenceFrame(item);
          scheduleLivePreview(item);
          setStatusText("OpenOSC live preview");
          const now = performance.now();
          if (fpsStartedAt === null) {
            fpsStartedAt = now;
          } else {
            framesSinceUpdate++;
            if (now - fpsStartedAt >= LIVE_UI_STATUS_THROTTLE_MS) {
              setLiveFps(framesSinceUpdate * 1000 / (now - fpsStartedAt));
              fpsStartedAt = now;
              framesSinceUpdate = 0;
            }
          }
        } else {
          setStatusText("OpenOSC waiting for a usable acquisition");
          fpsStartedAt = null;
          framesSinceUpdate = 0;
          setLiveFps(null);
        }
        await new Promise<void>((resolve) => setTimeout(resolve, result ? 32 : 250));
      }
    } catch (error) {
      if (isCurrentRun()) {
        const message = error instanceof Error ? error.message : String(error);
        appendLog(`OpenOSC preview failed: ${message}`, "err");
        setStatusText(message);
      }
    } finally {
      if (isCurrentRun()) stopOpenOscPreview();
    }
  };

  const handleTogglePoll = async (mode: "lcd" | "fpga"): Promise<void> => {
    const session = sessionRef.current;
    if (session?.identity.family === "openosc") {
      if (mode === "fpga") await toggleOpenOscPreview(session);
      return;
    }
    if (pollActiveRef.current === mode) {
      pollActiveRef.current = null;
      return;
    }
    if (!linkRef.current || busyRef.current) return;
    freezeOnStopRef.current = false;
    skipStopFullCaptureRef.current = false;
    if (mode === "fpga") resetWaveformHistory();
    else setReviewFrames(null);
    const historyLoadRevision = historyLoadRevisionRef.current;
    pollActiveRef.current = mode;
    setPollMode(mode);
    setBusy(true);
    setLiveFps(null);

    const initialFastEnv =
      mode === "fpga" &&
      supportsEnvelopeRef.current &&
      (settingsRef.current.liveWaveformMode ?? "fast") === "fast";
    let activeSubmode: LiveActiveSubmode =
      mode === "lcd" ? "lcd" : initialFastEnv ? "envelope" : "fpga";
    setLiveActiveSubmode(activeSubmode);

    appendLog(
      `Started live ${activeSubmode === "envelope" ? "ENVELOPE (0x12)" : mode.toUpperCase()} polling at ${currentBaud} baud...`,
      "info",
    );

    let count = 0;
    let usedFastEnvelope = false;
    let hadError = false;
    const tStart = performance.now();
    const waveformStats = mode === "fpga" ? createLiveWaveformStats(tStart) : null;
    setLiveWaveformStatus(waveformStats?.status(tStart) ?? null);
    const frameTimes: number[] = [];
    let lastUiFlushAt: number | null = null;
    let lastDmmPollAt = 0;
    let lastCtrlPollAt = 0;
    let latestStatus = "";

    try {
      while (pollActiveRef.current === mode && linkRef.current) {
        const useFastEnv =
          mode === "fpga" &&
          supportsEnvelopeRef.current &&
          (settingsRef.current.liveWaveformMode ?? "fast") === "fast";
        const nextSubmode: LiveActiveSubmode =
          mode === "lcd" ? "lcd" : useFastEnv ? "envelope" : "fpga";
        if (nextSubmode !== activeSubmode) {
          activeSubmode = nextSubmode;
          setLiveActiveSubmode(activeSubmode);
          const now = performance.now();
          waveformStats?.resetWindow(now);
          setLiveWaveformStatus(waveformStats?.status(now) ?? null);
          latestStatus = "";
        }

        let outcome: LiveWaveformOutcome | null = null;
        if (mode === "lcd") {
          latestStatus = await runLcdCapture(true, false);
        } else {
          usedFastEnvelope ||= useFastEnv;
          const result = useFastEnv ? await runEnvelopeCapture() : await runFpgaCapture(true, false);
          outcome = result.outcome;
          if (outcome === "frame") latestStatus = result.status;
        }

        count++;
        const now = performance.now();
        if (outcome !== null) {
          waveformStats?.record(now, outcome);
        } else {
          frameTimes.push(now);
          while (frameTimes.length > 24 || (frameTimes.length > 2 && now - frameTimes[0]! > 1500)) {
            frameTimes.shift();
          }
        }

        if (
          pollActiveRef.current === mode &&
          (lastUiFlushAt === null || now - lastUiFlushAt >= LIVE_UI_STATUS_THROTTLE_MS)
        ) {
          lastUiFlushAt = now;
          if (waveformStats) {
            setLiveWaveformStatus(waveformStats.status(now));
          } else if (frameTimes.length >= 2) {
            const dtS = (frameTimes[frameTimes.length - 1]! - frameTimes[0]!) / 1000;
            if (dtS > 0) setLiveFps((frameTimes.length - 1) / dtS);
          } else {
            const elapsedS = (now - tStart) / 1000;
            if (elapsedS > 0) setLiveFps(count / elapsedS);
          }
          if (latestStatus) setStatusText(latestStatus);
        }

        // Interleave framed 0x13 Mini-DMM polling (~4.5 Hz) cleanly between frames
        if (
          pollActiveRef.current === mode &&
          linkRef.current &&
          supportsDmmRef.current &&
          !dmmStreamingRef.current &&
          now - lastDmmPollAt >= MINI_DMM_POLL_INTERVAL_MS
        ) {
          lastDmmPollAt = now;
          try {
            const dmmRes = await linkRef.current.readDmm(250);
            handleFramedDmmResult(dmmRes);
          } catch {
            // Non-fatal during live streaming; keep waveform streaming uninterrupted
          }
        }

        // Interleave framed 0x15 scope state sync (~2 Hz) while Remote Control bar is open
        if (
          pollActiveRef.current === mode &&
          linkRef.current &&
          supportsControlRef.current &&
          remoteControlOpenRef.current &&
          !dmmStreamingRef.current &&
          now - lastCtrlPollAt >= SCOPE_CTRL_POLL_INTERVAL_MS
        ) {
          lastCtrlPollAt = now;
          try {
            const ctrlSt = await linkRef.current.queryScopeState(250);
            setRemoteControlState(ctrlSt);
          } catch {
            // Non-fatal during live streaming
          }
        }
      }
    } catch (err) {
      hadError = true;
      appendLog(
        `Live ${activeSubmode === "envelope" ? "ENVELOPE" : mode.toUpperCase()} poll stopped: ${err instanceof Error ? err.message : String(err)}`,
        "err",
      );
    } finally {
      // Flush any rAF-queued live preview before stopping / upgrading
      const pending = cancelPendingLivePreview();
      if (pending) {
        livePreviewRef.current = pending;
        publishLivePreview(pending);
      }

      const elapsedSeconds = (performance.now() - tStart) / 1000;
      const averageRate = (total: number) =>
        (elapsedSeconds > 0 ? total / elapsedSeconds : 0).toFixed(1);
      const waveformTotals = waveformStats?.totals();
      const secs = elapsedSeconds.toFixed(1);
      appendLog(
        waveformTotals
          ? `Stopped live waveform polling after ${secs} s · ${waveformTotals.frames} waveform frames (${averageRate(waveformTotals.frames)} FPS) · ${waveformTotals.polls} completed polls (${averageRate(waveformTotals.polls)} polls/s) · ${waveformTotals.busy} BUSY replies.`
          : `Stopped live LCD poll (${count} frames in ${secs} s).`,
        "dim",
      );

      const historyReplaced = mode === "fpga" && historyLoadRevisionRef.current !== historyLoadRevision;
      const shouldFreeze = !historyReplaced && freezeOnStopRef.current && !skipStopFullCaptureRef.current;
      const hasActivePersistence =
        (settingsRef.current.persistenceMode ?? "off") !== "off" &&
        persistenceAccRef.current.frameCount >= 2;
      const shouldAutoFetchFull =
        mode === "fpga" &&
        usedFastEnvelope &&
        !historyReplaced &&
        !hadError &&
        !skipStopFullCaptureRef.current &&
        linkRef.current !== null &&
        (shouldFreeze || !hasActivePersistence);
      freezeOnStopRef.current = false;
      skipStopFullCaptureRef.current = false;
      pollActiveRef.current = null;
      setPollMode(null);
      setLiveActiveSubmode(null);
      setLiveFps(null);
      setLiveWaveformStatus(null);

      if (hasActivePersistence && !shouldFreeze && mode === "fpga" && usedFastEnvelope && !hadError && !historyReplaced) {
        const persistCount = persistenceAccRef.current.frameCount;
        setPersistenceFrameCount(persistCount);
        setPersistenceRevision((r) => r + 1);
        setStatusText(
          `Frozen persistence (${persistCount} sweeps) — click Clear or FPGA Capture for a single 60k sweep`,
        );
        appendLog(
          `Kept frozen multi-frame persistence (${persistCount} sweeps); skipped auto 60k overwrite on Live stop.`,
          "ok",
        );
      }

      try {
        if (shouldAutoFetchFull && linkRef.current) {
          setStatusText("Live stopped — fetching full 60k FPGA capture…");
          const res = await linkRef.current.captureFpgaWaveform({ logFpgaCompletion: true });
          if (historyLoadRevisionRef.current !== historyLoadRevision) return;
          const dump = parseZwDump(res.data);
          if (!dump.busy) {
            if (shouldFreeze) {
              const saved = captureFromZwDump(dump, res.data);
              addCapture(saved, true);
              setStatusText(
                `Frozen full 60k FPGA capture (${dump.rawCh1.length.toLocaleString()} pts, ${dump.scopeState.timebaseLabel}/div)`,
              );
              appendLog(
                `Frozen full 60k FPGA capture to Gallery: ${dump.rawCh1.length.toLocaleString()} pts in ${res.elapsedMs.toFixed(0)} ms.`,
                "ok",
              );
            } else {
              const fullPreview = captureFromZwDump(dump, res.data, undefined, LIVE_FPGA_PREVIEW_ID);
              const persistCount = accumulatePersistenceFrame(fullPreview);
              livePreviewRef.current = fullPreview;
              setLivePreview(fullPreview);
              setPersistenceFrameCount(persistCount);
              if (persistCount > 0) setPersistenceRevision((r) => r + 1);
              setStatusText(
                `Frozen full 60k FPGA capture (${dump.rawCh1.length.toLocaleString()} pts, ${dump.scopeState.timebaseLabel}/div) in ${res.elapsedMs.toFixed(0)} ms`,
              );
              appendLog(
                `Fetched full 60k FPGA capture on Live stop (${dump.rawCh1.length.toLocaleString()} pts in ${res.elapsedMs.toFixed(0)} ms) for deep zoom, FFT & protocol decode.`,
                "ok",
              );
            }
          } else {
            setStatusText("Live stopped · scope reported BUSY during the 60k fetch");
            appendLog(
              "Auto 60k FPGA capture on Live stop skipped: scope reported BUSY.",
              "warn",
            );
            if (shouldFreeze && livePreviewRef.current) {
              addCapture(
                {
                  ...livePreviewRef.current,
                  id: makeFreshCaptureId(),
                  createdAt: new Date().toISOString(),
                },
                false,
              );
            }
          }
        } else if (shouldFreeze && livePreviewRef.current) {
          const item = {
            ...livePreviewRef.current,
            id: makeFreshCaptureId(),
            createdAt: new Date().toISOString(),
          };
          addCapture(item, false);
          appendLog(`Saved live ${item.title} into gallery.`, "ok");
        } else if (waveformTotals?.frames === 0 && !historyReplaced && !hadError && linkRef.current) {
          setStatusText("Live stopped · no waveform captured");
        }
      } catch (err) {
        appendLog(
          `Auto 60k FPGA capture on Live stop failed: ${err instanceof Error ? err.message : String(err)}`,
          "warn",
        );
        if (shouldFreeze && historyLoadRevisionRef.current === historyLoadRevision && livePreviewRef.current) {
          addCapture(
            {
              ...livePreviewRef.current,
              id: makeFreshCaptureId(),
              createdAt: new Date().toISOString(),
            },
            false,
          );
        }
      } finally {
        setBusy(false);
      }
    }
  };

  const handleOpenFramedDmmView = (): void => {
    skipStopFullCaptureRef.current = true;
    pollActiveRef.current = null;
    setDmmViewOpen(true);
  };

  const handleEnterDmm = async (): Promise<void> => {
    if (sessionRef.current?.identity.family === "openosc") return;
    skipStopFullCaptureRef.current = true;
    pollActiveRef.current = null;
    setPollMode(null);
    setLiveActiveSubmode(null);
    setLiveFps(null);
    setLiveWaveformStatus(null);
    setDmmViewOpen(true);
    const link = linkRef.current;
    if (!link) return;
    clearDmmSilenceTimer();
    dmmHasPacketInSessionRef.current = false;
    setBusy(true);
    try {
      await link.enterDmmMode();
      setCurrentBaud(FS9922_BAUD_RATE);
      setDmmStreaming(true);
      setStatusText("DMM mode listening @ 2400 baud (FS9922)");
      appendLog("Switched CH340 in-place to 2400 baud for FS9922 multimeter streaming.", "info");
    } catch (err) {
      appendLog(
        `Failed entering DMM mode: ${err instanceof Error ? err.message : String(err)}`,
        "err",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleBackToScope = async (): Promise<void> => {
    clearDmmSilenceTimer();
    dmmHasPacketInSessionRef.current = false;
    setDmmViewOpen(false);
    const wasStreaming = dmmStreamingRef.current;
    setDmmStreaming(false);
    const link = linkRef.current;
    if (!link || !wasStreaming) return;
    link.exitDmmMode();
    setBusy(true);
    try {
      const target = settingsRef.current.targetBaud;
      const sync = await link.syncAndUpgradeBaud(target, (rate) => {
        setCurrentBaud(rate);
        setStatusText(`Re-syncing scope @ ${rate >= 1_000_000 ? `${rate / 1_000_000}M` : rate}...`);
      });
      setCurrentBaud(sync.baud);
      if (sync.detected && sync.info) {
        applyScopeInfo(sync.info);
        const baudStr = sync.baud >= 1_000_000 ? `${sync.baud / 1_000_000}M` : `${sync.baud}`;
        setStatusText(`Ready · ZeeTweak v${sync.info.version} @ ${baudStr}`);
        appendLog(`Returned to Oscilloscope mode @ ${baudStr} baud.`, "ok");
      } else {
        setStatusText("Oscilloscope mode @ 115200 (passive / stock)");
        appendLog(
          "Returned to Oscilloscope view (115200 baud; exit fullscreen DMM on scope if still streaming).",
          "info",
        );
      }
    } catch (err) {
      appendLog(
        `Scope re-sync failed: ${err instanceof Error ? err.message : String(err)}`,
        "err",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDmm = (): void => {
    if (sessionRef.current?.identity.family === "openosc") return;
    if (dmmViewOpen) {
      void handleBackToScope();
    } else if (connected && supportsDmm && miniDmmEnabledOnScope && !dmmStreaming) {
      handleOpenFramedDmmView();
    } else {
      void handleEnterDmm();
    }
  };

  const dmmShunt = useMemo(
    () => normalizeDmmShuntConfig(settings.dmmShunt),
    [settings.dmmShunt],
  );

  const handleExportDmmCsv = (): void => {
    if (dmmHistory.length === 0) return;
    const csv = exportDmmCsv(dmmHistory, {
      tare: dmmTare,
      shunt: dmmShunt,
    });
    downloadBlob(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      `zeebench_dmm_${timestampSlug()}.csv`,
    );
    const extras: string[] = [];
    if (dmmTare.enabled && dmmTare.unit) {
      extras.push(
        `Δ Tare${dmmLatest && isTareAppliedToUnit(dmmTare, dmmLatest.baseUnit) ? "" : ` (${dmmTare.unit})`}`,
      );
    }
    if (dmmShunt.enabled) {
      extras.push(`Shunt ${formatDmmResistance(dmmShunt.resistanceOhms)}`);
    }
    appendLog(
      extras.length > 0
        ? `Exported ${dmmHistory.length} DMM reading(s) to CSV (${extras.join(", ")}).`
        : `Exported ${dmmHistory.length} DMM reading(s) to CSV.`,
      "ok",
    );
  };

  const handleFreezeLive = async (): Promise<void> => {
    if (sessionRef.current?.identity.family === "openosc" || livePreview?.timing) return;
    if (pollActiveRef.current !== null) {
      freezeOnStopRef.current = true;
      pollActiveRef.current = null;
      return;
    }
    const current = livePreviewRef.current;
    if (!current) return;

    if (
      current.kind === "live-envelope" &&
      linkRef.current &&
      !busyRef.current &&
      !dmmStreamingRef.current
    ) {
      setBusy(true);
      try {
        setStatusText("Freezing — fetching full 60k FPGA capture…");
        const res = await linkRef.current.captureFpgaWaveform({ logFpgaCompletion: true });
        const dump = parseZwDump(res.data);
        if (!dump.busy) {
          addCapture(captureFromZwDump(dump, res.data), true);
          setStatusText(
            `Frozen full 60k FPGA capture (${dump.rawCh1.length.toLocaleString()} pts, ${dump.scopeState.timebaseLabel}/div)`,
          );
          appendLog(
            `Frozen full 60k FPGA capture to Gallery (${dump.rawCh1.length.toLocaleString()} pts in ${res.elapsedMs.toFixed(0)} ms).`,
            "ok",
          );
          return;
        }
        appendLog("Scope reported BUSY during 60k freeze; saving live envelope instead.", "warn");
      } catch (err) {
        appendLog(
          `60k freeze capture failed (${err instanceof Error ? err.message : String(err)}); saving live envelope instead.`,
          "warn",
        );
      } finally {
        setBusy(false);
      }
    }

    const saved = {
      ...current,
      id: makeFreshCaptureId(),
      createdAt: new Date().toISOString(),
    };
    addCapture(saved, false);
    appendLog(`Saved live ${saved.title} into gallery.`, "ok");
  };

  const handleSaveHistoryFrame = (frame: CaptureItem): void => {
    storeCapture({ ...frame, id: makeFreshCaptureId() });
    appendLog(`Saved history frame ${frame.title} into Gallery.`, "ok");
  };

  const handleSaveWaveformHistory = (): void => {
    const frames = waveformHistoryRef.current;
    if (frames.length === 0) return;
    const index = reviewedWaveform ? frames.indexOf(reviewedWaveform) : -1;
    const bytes = serializeWaveformHistory({
      frames,
      selectedIndex: index >= 0 ? index : frames.length - 1,
      view: historyView,
    });
    downloadBlob(new Blob([bytes], { type: "application/zip" }), `zeebench_history_${timestampSlug()}.zwhist`);
    appendLog(`Exported waveform history (${frames.length} frames).`, "ok");
  };

  const [pendingImports, setPendingImports] = useState(0);
  const handleOpenFiles = async (files: FileList): Promise<void> => {
    setPendingImports((count) => count + 1);
    try {
      await importFiles(files);
    } finally {
      setPendingImports((count) => count - 1);
    }
  };

  const importFiles = async (files: FileList): Promise<void> => {
    let added = 0;
    let importWarning: string | undefined;
    let loadedHistoryFrames = 0;
    const selectedFiles = Array.from(files);
    const explicitFirmware = selectedFiles.filter((file) => file.name.toLowerCase().endsWith(".fls")).at(-1);
    const firmwareInspection = explicitFirmware && handleInspectFlsFile(explicitFirmware);
    for (const file of selectedFiles) {
      const filename = file.name.toLowerCase();
      if (filename.endsWith(".fls")) continue;
      const firmwareBeforeRead = firmware.state;
      const containerFile = filename.endsWith(".sr") || filename.endsWith(".zbs");
      let historyFile = filename.endsWith(".zwhist") || filename.endsWith(".zip");
      try {
        if (filename.endsWith(".zwhist") && file.size > MAX_HISTORY_FILE_BYTES) {
          throw new Error("Waveform history file is too large");
        }
        const bytes = containerFile || filename.endsWith(".zip")
          ? await readContainerFile(file)
          : new Uint8Array(await file.arrayBuffer());
        if (containerFile || isSrOrZbsArchive(bytes)) {
          const items = await parseCaptureContainer(bytes, file.name, (message) => {
            importWarning = message;
            appendLog(message, "warn");
          });
          for (const item of items) addCapture(item, false);
          added += items.length;
          appendLog(`Loaded ${file.name} into the gallery.`, "ok");
          continue;
        }
        if (filename.endsWith(".zip") && listZipEntryNames(bytes).some(isFirmwareEntry)) {
          if (!explicitFirmware && firmware.state === firmwareBeforeRead) await handleInspectFlsFile(file, bytes);
          continue;
        }
        historyFile ||= isZipArchive(bytes);
        if (historyFile) {
          const history = deserializeWaveformHistory(bytes);
          if (openOscPollRunRef.current) stopOpenOscPreview();
          else if (pollActiveRef.current === "fpga") pollActiveRef.current = null;
          cancelPendingLivePreview();
          historyLoadRevisionRef.current++;
          waveformHistoryRef.current = [...history.frames];
          setWaveformHistory(history.frames);
          setReviewFrames(history.frames.slice(0, history.selectedIndex + 1));
          setHistoryView(history.view);
          if (!dmmStreamingRef.current) setDmmViewOpen(false);
          loadedHistoryFrames = history.frames.length;
          appendLog(`Loaded ${file.name} into waveform history (${loadedHistoryFrames} frames).`, "ok");
          continue;
        }
        if (isFlsContainer(bytes)) {
          if (!explicitFirmware && firmware.state === firmwareBeforeRead) await handleInspectFlsFile(file, bytes);
          continue;
        }
        const parsed = detectAndParse(bytes, settings.deviceVariant);
        if (!parsed) {
          appendLog(`Unrecognized file format: ${file.name} (${bytes.length} B)`, "warn");
          continue;
        }
        if (parsed.kind === "zwcap") {
          parsed.records.forEach((rec, i) => {
            addCapture(captureFromZwCapRecord(rec, i), false);
            added++;
          });
          appendLog(`Loaded ${parsed.records.length} capture(s) from ${file.name}.`, "ok");
        } else if (parsed.kind === "zwshot") {
          addCapture(captureFromZwShot(parsed.image, bytes, file.name), false);
          added++;
          appendLog(`Loaded ZWSHOT ${file.name}.`, "ok");
        } else if (parsed.kind === "zwdump") {
          addCapture(captureFromZwDump(parsed.dump, bytes, file.name), false);
          added++;
          appendLog(`Loaded ZWDUMP ${file.name}.`, "ok");
        } else if (parsed.kind === "zwenv") {
          addCapture(captureFromZwEnv(parsed.env, bytes, file.name), false);
          added++;
          appendLog(
            `Loaded ZWENV ${file.name} (${parsed.env.columns} cols, ${parsed.env.ch2Enabled ? "2-CH" : "1-CH"}).`,
            "ok",
          );
        } else if (parsed.kind === "screenshot") {
          addCapture(captureFromScreenshotPacket(parsed.packet, bytes, file.name), false);
          added++;
          appendLog(`Loaded 2048 B Gallery screenshot ${file.name}.`, "ok");
        } else if (parsed.kind === "ascii") {
          parsed.captures.forEach((cap, idx) => {
            addCapture(
              captureFromAscii(
                cap,
                bytes,
                parsed.captures.length > 1 ? `${file.name} #${idx + 1}` : file.name,
              ),
              false,
            );
            added++;
          });
          appendLog(`Loaded ${parsed.captures.length} ASCII dump(s) from ${file.name}.`, "ok");
        } else if (parsed.kind === "zwflsh") {
          const manifest = await buildPersistManifest(parsed.flash);
          setFlashBackup({ dump: parsed.flash, rawContainer: bytes, manifest });
          const gal = extractGallerySlotsFromZwFlash(
            parsed.flash,
            file.name,
            settings.deviceVariant,
          );
          if (gal.slotsScanned > 0) setGalleryResult(gal);
          setToolsTab("flash");
          appendLog(
            `Validated ZWFLSH backup ${file.name}: 0x${parsed.flash.addr.toString(16)} (${parsed.flash.length} B, CRC32 OK, ${gal.slots.length} Gallery screenshot(s)).`,
            "ok",
          );
        }
      } catch (err) {
        const message = `Failed to open ${file.name}: ${err instanceof Error ? err.message : String(err)}`;
        if (historyFile || containerFile) setStatusText(message);
        appendLog(message, "err");
      }
    }
    if (loadedHistoryFrames > 0) setStatusText(`Loaded waveform history (${loadedHistoryFrames} frames)`);
    else if (added > 0) setStatusText(importWarning ?? `Imported ${added} capture(s)`);
    await firmwareInspection;
  };

  const handleDeleteCapture = (id: string): void => {
    const target = captures.find((c) => c.id === id) ?? null;
    if (!target) return;
    const isUniqueFolderFile = Boolean(
      target.folderFilename &&
      captures.filter((c) => c.folderFilename === target.folderFilename).length === 1,
    );
    setCaptures((prev) => {
      const next = prev.filter((c) => c.id !== id);
      capturesRef.current = next;
      return next;
    });
    if (selectedId === id) setSelectedId(null);
    setDeletedUndo(target);
    void deleteCaptureFromDb(id).then((res) => {
      if (!res.ok) {
        const msg = `Failed to delete capture from IndexedDB: ${res.error ?? "unknown error"}`;
        setStatusText(msg);
        appendLog(msg, "err");
      }
    });
    const handle = galleryFolderHandleRef.current;
    if (isUniqueFolderFile && target.folderFilename && galleryFolderStatusRef.current === "connected" && handle) {
      void deleteCaptureFromFolder(handle, target.folderFilename).then((res) => {
        if (!res.ok) {
          const msg = `Failed to remove "${target.folderFilename}" from folder "${handle.name}": ${res.error ?? "unknown error"}`;
          setGalleryFolderError(msg);
          appendLog(msg, "err");
        }
      });
    }
  };

  const handleUndoDelete = (): void => {
    if (!deletedUndo) return;
    addCapture({ ...deletedUndo, folderFilename: undefined }, false);
    setDeletedUndo(null);
  };

  const handleLinkGalleryFolder = useCallback(async (): Promise<void> => {
    setGalleryFolderError(null);
    try {
      const handle = await pickGalleryFolder();
      if (!handle) return;
      const saved = await saveGalleryFolderHandle(handle);
      if (!saved.ok) {
        appendLog(`Failed to persist gallery folder handle: ${saved.error ?? "unknown error"}`, "warn");
      }
      galleryFolderHandleRef.current = handle;
      setGalleryFolderName(handle.name);
      await syncFromLinkedFolder(handle);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGalleryFolderError(msg);
      appendLog(`Failed to link gallery folder: ${msg}`, "err");
    }
  }, [appendLog, syncFromLinkedFolder]);

  const handleReconnectGalleryFolder = useCallback(async (): Promise<void> => {
    const handle = galleryFolderHandleRef.current;
    if (!handle) return;
    setGalleryFolderError(null);
    const perm = await requestFolderPermission(handle);
    if (perm === "granted") {
      await syncFromLinkedFolder(handle);
    } else {
      setGalleryFolderError("Folder permission was denied.");
      galleryFolderStatusRef.current = "needs-permission";
      setGalleryFolderStatus("needs-permission");
    }
  }, [syncFromLinkedFolder]);

  const handleRefreshGalleryFolder = useCallback(async (): Promise<void> => {
    const handle = galleryFolderHandleRef.current;
    if (!handle) return;
    setGalleryFolderError(null);
    const perm = await queryFolderPermission(handle);
    if (perm !== "granted") {
      const requested = await requestFolderPermission(handle);
      if (requested !== "granted") {
        setGalleryFolderError("Folder permission was denied.");
        galleryFolderStatusRef.current = "needs-permission";
        setGalleryFolderStatus("needs-permission");
        return;
      }
    }
    await syncFromLinkedFolder(handle);
  }, [syncFromLinkedFolder]);

  const handlePushLocalToFolder = useCallback(async (): Promise<void> => {
    const handle = galleryFolderHandleRef.current;
    if (!handle || galleryFolderStatusRef.current !== "connected") return;
    const localItems = capturesRef.current.filter((c) => !c.folderFilename);
    if (localItems.length === 0) return;
    galleryFolderStatusRef.current = "syncing";
    setGalleryFolderStatus("syncing");
    setGalleryFolderError(null);
    let savedCount = 0;
    let failedCount = 0;
    const updatedMap = new Map<string, string>();
    for (const item of localItems) {
      const res = await writeCaptureToFolder(handle, item, settingsRef.current.manualScale);
      if (!res.ok) {
        failedCount++;
        appendLog(`Failed to save "${item.title}" to folder "${handle.name}": ${res.error ?? "unknown error"}`, "err");
      } else if (!res.skipped && res.filename) {
        savedCount++;
        updatedMap.set(item.id, res.filename);
        void saveCaptureToDb({ ...item, folderFilename: res.filename });
      }
    }
    if (updatedMap.size > 0) {
      setCaptures((prev) => {
        const next = prev.map((c) => {
          const filename = updatedMap.get(c.id);
          return filename ? { ...c, folderFilename: filename } : c;
        });
        capturesRef.current = next;
        return next;
      });
    }
    const summary = failedCount > 0
      ? `Saved ${savedCount} capture(s) to "${handle.name}" (${failedCount} failed).`
      : `Saved ${savedCount} local capture(s) to "${handle.name}".`;
    setStatusText(summary);
    appendLog(summary, failedCount > 0 ? "warn" : "ok");
    if (failedCount > 0) {
      setGalleryFolderError(`${failedCount} capture(s) failed to save to folder.`);
    }
    galleryFolderStatusRef.current = "connected";
    setGalleryFolderStatus("connected");
  }, [appendLog]);

  const handleUnlinkGalleryFolder = useCallback(async (): Promise<void> => {
    const prevName = galleryFolderHandleRef.current?.name;
    await clearGalleryFolderHandle();
    galleryFolderHandleRef.current = null;
    galleryFolderStatusRef.current = "unlinked";
    setGalleryFolderStatus("unlinked");
    setGalleryFolderName(null);
    setGalleryFolderError(null);
    setFolderProjects([]);
    const hadLinked = capturesRef.current.some((c) => c.folderFilename !== undefined);
    if (hadLinked) {
      const cleared = capturesRef.current.map((c) =>
        c.folderFilename === undefined ? c : { ...c, folderFilename: undefined },
      );
      capturesRef.current = cleared;
      setCaptures(cleared);
      for (const item of cleared) {
        void saveCaptureToDb(item);
      }
    }
    const msg = prevName ? `Unlinked gallery folder "${prevName}". Files on disk were kept.` : "Unlinked gallery folder.";
    setStatusText(msg);
    appendLog(msg, "ok");
  }, [appendLog]);

  const handleActiveProjectChange = useCallback((project: string | null): void => {
    const clean = project ? sanitizeProjectName(project) || null : null;
    setSettings((s) => ({
      ...s,
      activeProject: clean,
      projects: clean && !s.projects.includes(clean) ? [...s.projects, clean] : s.projects,
    }));
  }, []);

  const handleCreateProject = useCallback(
    async (rawName: string): Promise<{ ok: boolean; name?: string; error?: string }> => {
      const clean = sanitizeProjectName(rawName);
      if (!clean) {
        return { ok: false, error: "Enter a valid project name." };
      }
      setSettings((s) => ({
        ...s,
        projects: s.projects.includes(clean) ? s.projects : [...s.projects, clean],
        activeProject: clean,
      }));
      const handle = galleryFolderHandleRef.current;
      if (galleryFolderStatusRef.current === "connected" && handle) {
        const res = await ensureProjectDirectory(handle, clean);
        if (!res.ok) {
          const msg = `Failed to create folder "${clean}": ${res.error ?? "unknown error"}`;
          setGalleryFolderError(msg);
          appendLog(msg, "err");
          return { ok: false, error: res.error ?? msg };
        }
        setFolderProjects((prev) =>
          prev.includes(clean) ? prev : [...prev, clean].sort((a, b) => a.localeCompare(b)),
        );
      }
      appendLog(`Created project "${clean}" (set active for new traces).`, "ok");
      return { ok: true, name: clean };
    },
    [appendLog],
  );

  const handleRenameCapture = useCallback(
    async (id: string, rawTitle: string): Promise<{ ok: boolean; error?: string }> => {
      const trimmed = rawTitle.trim();
      if (!trimmed) {
        return { ok: false, error: "Name cannot be empty." };
      }
      const target = capturesRef.current.find((c) => c.id === id);
      if (!target) {
        return { ok: false, error: "Capture not found." };
      }
      let updated: CaptureItem = { ...target, title: trimmed };
      const handle = galleryFolderHandleRef.current;
      const isUniqueFolderFile = Boolean(
        target.folderFilename &&
        capturesRef.current.filter((c) => c.folderFilename === target.folderFilename).length === 1,
      );
      if (
        isUniqueFolderFile &&
        target.folderFilename &&
        galleryFolderStatusRef.current === "connected" &&
        handle
      ) {
        const { basename } = splitFolderPath(target.folderFilename);
        const newBasename = buildRenamedBasename(trimmed, basename);
        const res = await renameOrMoveCaptureInFolder(handle, {
          capture: updated,
          oldRelativePath: target.folderFilename,
          newProject: target.project,
          newBasename,
          manualScale: settingsRef.current.manualScale,
        });
        if (!res.ok) {
          const msg = res.error ?? `Failed to rename "${target.folderFilename}".`;
          setGalleryFolderError(msg);
          appendLog(msg, "err");
          return { ok: false, error: msg };
        }
        updated = { ...updated, folderFilename: res.filename };
      }
      setCaptures((prev) => {
        const next = prev.map((c) => (c.id === id ? updated : c));
        capturesRef.current = next;
        return next;
      });
      void saveCaptureToDb(updated).then((dbRes) => {
        if (!dbRes.ok) {
          appendLog(`Failed to save renamed capture "${trimmed}" to IndexedDB: ${dbRes.error ?? "unknown error"}`, "err");
        }
      });
      appendLog(`Renamed capture to "${trimmed}".`, "ok");
      return { ok: true };
    },
    [appendLog],
  );

  const handleMoveCapture = useCallback(
    async (id: string, targetProject: string | null): Promise<{ ok: boolean; error?: string }> => {
      const nextProject = targetProject ? sanitizeProjectName(targetProject) || undefined : undefined;
      const target = capturesRef.current.find((c) => c.id === id);
      if (!target) {
        return { ok: false, error: "Capture not found." };
      }
      if ((target.project ?? undefined) === nextProject) {
        return { ok: true };
      }
      let updated: CaptureItem = { ...target, project: nextProject };
      const handle = galleryFolderHandleRef.current;
      const isUniqueFolderFile = Boolean(
        target.folderFilename &&
        capturesRef.current.filter((c) => c.folderFilename === target.folderFilename).length === 1,
      );
      if (
        isUniqueFolderFile &&
        target.folderFilename &&
        galleryFolderStatusRef.current === "connected" &&
        handle
      ) {
        const { basename } = splitFolderPath(target.folderFilename);
        const res = await renameOrMoveCaptureInFolder(handle, {
          capture: updated,
          oldRelativePath: target.folderFilename,
          newProject: nextProject,
          newBasename: basename,
          manualScale: settingsRef.current.manualScale,
        });
        if (!res.ok) {
          const msg = res.error ?? `Failed to move "${target.folderFilename}".`;
          setGalleryFolderError(msg);
          appendLog(msg, "err");
          return { ok: false, error: msg };
        }
        updated = { ...updated, folderFilename: res.filename };
      }
      setCaptures((prev) => {
        const next = prev.map((c) => (c.id === id ? updated : c));
        capturesRef.current = next;
        return next;
      });
      if (nextProject) {
        setSettings((s) =>
          s.projects.includes(nextProject) ? s : { ...s, projects: [...s.projects, nextProject] },
        );
      }
      void saveCaptureToDb(updated).then((dbRes) => {
        if (!dbRes.ok) {
          appendLog(`Failed to save moved capture "${target.title}" to IndexedDB: ${dbRes.error ?? "unknown error"}`, "err");
        }
      });
      appendLog(`Moved "${target.title}" to ${nextProject ?? "Root"}.`, "ok");
      return { ok: true };
    },
    [appendLog],
  );

  const handleSaveCapture = (format: SaveFormat): void => {
    if (!activeCapture || activeCapture.kind === "lcd-screenshot") return;
    if (format !== "zwcap") {
      try {
        const bytes = serializeCaptureContainer(activeCapture, {
          format,
          manualScale: settings.manualScale,
          onWarning: (message) => appendLog(message, "warn"),
        });
        downloadBlob(new Blob([bytes], { type: "application/zip" }), `zeebench_${timestampSlug()}.${format}`);
        appendLog(`Saved "${activeCapture.title}" to .${format}.`, "ok");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setStatusText(message);
        appendLog(message, "err");
      }
      return;
    }
    if (activeCapture.timing) return;
    const records = capturesToZwCapRecords([activeCapture]);
    if (records.length === 0) return;
    const bytes = serializeZwCap(records);
    downloadBlob(
      new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
      `zeebench_${timestampSlug()}.zwcap`,
    );
    appendLog(`Saved "${activeCapture.title}" to .zwcap.`, "ok");
  };

  const handleSaveAllZwCap = (): void => {
    const records = capturesToZwCapRecords(captures);
    if (records.length === 0) {
      appendLog("No waveform captures to export to .zwcap.", "warn");
      return;
    }
    const bytes = serializeZwCap(records);
    downloadBlob(
      new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
      `zeebench_all_${timestampSlug()}.zwcap`,
    );
    appendLog(`Saved all ${records.length} waveform captures to .zwcap.`, "ok");
  };

  const buildPngBlob = (): Promise<Blob> => {
    if (!activeCapture || !displayCapture) throw new Error("No active capture");
    return renderCapturePngBlob(displayCapture, {
      rawCapture: activeCapture,
      measurementCapture,
      showRawGhost: eresConfig.showRawGhost,
      eresBadge,
      scale: resolvedScale,
      plotMode,
      xySwapAxes,
      xyData,
      fftConfig,
      fftResult,
      view:
        plotMode === "xy"
          ? activeXyView
          : plotMode === "fft"
            ? activeFftView
            : activeView,
      ...waveformRenderOptions(waveformView),
      densityCenter,
      densityAreas,
      densityXResolution,
      envelopeStyle: settings.envelopeStyle ?? "band",
      fontScale: settings.canvasFontScale ?? 1,
      showCh1,
      showCh2,
      showScales: settings.showScales,
      showDeviceX,
      showDeviceY,
      useVisibleSlice: settings.useVisibleSlice,
      timeZeroMode: settings.timeZeroMode ?? "trigger",
      cursors,
      theme: effectiveTheme,
      ch1Color,
      ch2Color,
      mathTraces,
      protocolResult,
      persistence: activePersistence,
      remoteOverlay:
        activeLocalCh1ShiftPx !== 0 || activeLocalCh2ShiftPx !== 0
          ? {
              groundEditable: false,
              trigEditable: false,
              ch1OffsetPx: null,
              ch2OffsetPx: null,
              ch1ShiftPx: activeLocalCh1ShiftPx,
              ch2ShiftPx: activeLocalCh2ShiftPx,
              trigLevelPx: null,
              trigSource: activeCapture.scopeState?.triggerSource === "CH2" ? 1 : 0,
              hoveredHandle: null,
              draggingHandle: null,
            }
          : null,
    });
  };

  const handleSavePng = async (): Promise<void> => {
    if (!activeCapture) return;
    try {
      const blob = await buildPngBlob();
      downloadBlob(blob, `zeebench_${timestampSlug()}.png`);
      appendLog("Saved PNG image.", "ok");
    } catch (err) {
      appendLog(`Save PNG failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
  };

  const handleCopyPng = async (): Promise<void> => {
    if (!activeCapture) return;
    try {
      const blob = await buildPngBlob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      appendLog("Copied PNG to clipboard.", "ok");
    } catch (err) {
      appendLog(`Copy PNG failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
  };

  const handleExportFftCsv = (): void => {
    if (!fftResult) return;
    const csv = exportFftCsv(fftResult);
    if (!csv) return;
    downloadBlob(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      `zeebench_fft_${timestampSlug()}.csv`,
    );
    appendLog(
      `Exported FFT spectrum CSV (${fftResult.primary?.binCount.toLocaleString() ?? 0} bins, ${fftResult.unitLabel}).`,
      "ok",
    );
  };

  const handleExportCsv = (): void => {
    const csvCapture = measurementCapture ?? activeCapture;
    if (!csvCapture || csvCapture.kind === "lcd-screenshot") return;
    const timeZeroUnitX = resolveTimeZeroUnitX(
      csvCapture,
      resolvedScale,
      false,
      settings.timeZeroMode ?? "trigger",
    );
    const fullMath = computeMathTraces(csvCapture, resolvedScale, mathChannels, false, timeZeroUnitX);
    const csv = exportCaptureCsv(csvCapture, resolvedScale, fullMath, timeZeroUnitX);
    if (!csv) return;
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `zeebench_${timestampSlug()}.csv`);
    appendLog(
      fullMath.length > 0
        ? `Exported calibrated CSV (with ${fullMath.length} Math trace(s): ${fullMath.map((m) => m.name).join(", ")}).`
        : "Exported calibrated CSV.",
      "ok",
    );
  };

  const handleQueryGenWaveStatus = useCallback(async (): Promise<void> => {
    const link = linkRef.current;
    if (!link || dmmStreamingRef.current || firmware.isFlashing) return;
    setGenWaveBusy(true);
    setGenWaveError(null);
    try {
      const st = await link.queryGenWaveStatus();
      setGenWaveStatus(st);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGenWaveError(msg);
      appendLog(`Query SigGen status failed: ${msg}`, "err");
    } finally {
      setGenWaveBusy(false);
    }
  }, [appendLog]);

  const handleUploadGenWave = useCallback(
    async (samples: Uint8Array, opts: { enable: boolean; raw: boolean }): Promise<void> => {
      const link = linkRef.current;
      if (!link || dmmStreamingRef.current || firmware.isFlashing) return;
      setGenWaveBusy(true);
      setGenWaveError(null);
      setGenWaveProgress({ sent: 0, total: samples.length });
      try {
        const st = await link.uploadGenWave(samples, {
          enable: opts.enable,
          raw: opts.raw,
          onProgress: (sent, total) => setGenWaveProgress({ sent, total }),
        });
        setGenWaveStatus(st);
        appendLog(
          `Uploaded 256 B arbitrary waveform (${opts.raw ? "raw" : "calibrated"}${opts.enable ? ", output ON" : ""}) in ${st.elapsedMs.toFixed(0)} ms.`,
          "ok",
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setGenWaveError(msg);
        appendLog(`Arbitrary waveform upload failed: ${msg}`, "err");
      } finally {
        setGenWaveBusy(false);
        setGenWaveProgress(null);
      }
    },
    [appendLog],
  );

  const handleSetGenWaveOutput = useCallback(
    async (enabled: boolean): Promise<void> => {
      const link = linkRef.current;
      if (!link || dmmStreamingRef.current || firmware.isFlashing) return;
      setGenWaveBusy(true);
      setGenWaveError(null);
      try {
        const st = await link.setGenWaveOutput(enabled);
        setGenWaveStatus(st);
        appendLog(`Signal generator output ${st.enabled ? "enabled" : "disabled"}.`, "ok");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setGenWaveError(msg);
        appendLog(`Toggle SigGen output failed: ${msg}`, "err");
      } finally {
        setGenWaveBusy(false);
      }
    },
    [appendLog],
  );

  const handleRestoreBuiltinGenWave = useCallback(async (): Promise<void> => {
    const link = linkRef.current;
    if (!link || dmmStreamingRef.current || firmware.isFlashing) return;
    setGenWaveBusy(true);
    setGenWaveError(null);
    try {
      const st = await link.restoreBuiltinGenWave();
      setGenWaveStatus(st);
      appendLog("Restored built-in signal generator waveform.", "ok");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGenWaveError(msg);
      appendLog(`Restore built-in waveform failed: ${msg}`, "err");
    } finally {
      setGenWaveBusy(false);
    }
  }, [appendLog]);

  const handleStartFlashBackup = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    setFlashError(null);
    setFlashProgress({ received: 0, total: 430_080 });
    try {
      const info = await link.hello(2);
      applyScopeInfo(info);
      if (!info.supportsFlashBackup) {
        const msg = `Firmware does not advertise CAP_FLASH (caps=0x${info.caps.toString(16)}).`;
        setFlashError("The connected firmware does not support flash backups.");
        appendLog(msg, "warn");
        return;
      }
      let lastProgressUi = 0;
      const res = await link.readPersistFlash(undefined, undefined, (received, total) => {
        const now = performance.now();
        if (received >= total || now - lastProgressUi >= 80) {
          lastProgressUi = now;
          setFlashProgress({ received, total });
        }
      });
      const dump = parseZwFlash(res.data);
      const manifest = await buildPersistManifest(dump);
      setFlashBackup({
        dump,
        rawContainer: res.data,
        manifest,
        elapsedMs: res.elapsedMs,
      });
      const gal = extractGallerySlotsFromZwFlash(
        dump,
        "USB Persistent Backup",
        settings.deviceVariant,
        res.elapsedMs,
      );
      if (gal.slotsScanned > 0) setGalleryResult(gal);
      setStatusText(
        `Flash backup OK (${dump.length.toLocaleString()} B, ${gal.slots.length} Gallery image(s) in ${(res.elapsedMs / 1000).toFixed(1)} s)`,
      );
      appendLog(
        `Persistent flash backup OK: ${dump.length.toLocaleString()} B, ${gal.slots.length} Gallery image(s), CRC32 ${manifest.crc32Hex}, SHA-256 ${manifest.sha256.slice(0, 16)}… (${res.frames} frames, ${res.crcRetries} CRC retries, ${(res.elapsedMs / 1000).toFixed(1)} s).`,
        "ok",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFlashError(msg);
      appendLog(`Flash backup failed: ${msg}`, "err");
    } finally {
      setFlashProgress(null);
      setBusy(false);
    }
  };

  const handleInspectOfflineFlash = async (file: File): Promise<void> => {
    setFlashError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const dump = parseZwFlash(bytes);
      const manifest = await buildPersistManifest(dump);
      setFlashBackup({ dump, rawContainer: bytes, manifest });
      const gal = extractGallerySlotsFromZwFlash(dump, file.name, settings.deviceVariant);
      if (gal.slotsScanned > 0) setGalleryResult(gal);
      appendLog(
        `Loaded offline ZWFLSH ${file.name} (${dump.length.toLocaleString()} B, CRC32 OK, ${gal.slots.length} Gallery image(s)).`,
        "ok",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFlashError(msg);
      appendLog(`Invalid ZWFLSH file ${file.name}: ${msg}`, "err");
    }
  };

  const handleStartGalleryRead = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    setGalleryError(null);
    setGalleryProgress({ received: 0, total: GALLERY_WITH_FPGA_REGION_LEN });
    try {
      const info = await link.hello(2);
      applyScopeInfo(info);
      if (!info.supportsFlashBackup) {
        const msg = `Firmware does not advertise CAP_FLASH (caps=0x${info.caps.toString(16)}).`;
        setGalleryError("The connected firmware does not support reading the Gallery over USB.");
        appendLog(msg, "warn");
        return;
      }
      let lastProgressUi = 0;
      const res = await link.readPersistFlash(
        GALLERY_WITH_FPGA_REGION_ADDR,
        GALLERY_WITH_FPGA_REGION_LEN,
        (received, total) => {
          const now = performance.now();
          if (received >= total || now - lastProgressUi >= 80) {
            lastProgressUi = now;
            setGalleryProgress({ received, total });
          }
        },
      );
      const dump = parseZwFlash(res.data);
      let result = extractGallerySlotsFromZwFlash(
        dump,
        "USB Scope Flash",
        settings.deviceVariant,
        res.elapsedMs,
      );
      let totalFrames = res.frames;
      let totalRetries = res.crcRetries;
      let totalElapsedMs = res.elapsedMs;

      const needsSlot0 = result.slots.some(
        (s) => s.kind === "fpga" && s.fpgaSlot === 0 && !s.fpgaFullData,
      );
      if (needsSlot0) {
        try {
          let lastSlot0Ui = 0;
          const res0 = await link.readPersistFlash(
            FPGA_SLOT_ADDRS[0],
            FPGA_SLOT_SIZE,
            (received, total) => {
              const now = performance.now();
              if (received >= total || now - lastSlot0Ui >= 80) {
                lastSlot0Ui = now;
                setGalleryProgress({
                  received: GALLERY_WITH_FPGA_REGION_LEN + received,
                  total: GALLERY_WITH_FPGA_REGION_LEN + total,
                });
              }
            },
          );
          const slot0Dump = parseZwFlash(res0.data);
          totalFrames += res0.frames;
          totalRetries += res0.crcRetries;
          totalElapsedMs += res0.elapsedMs;
          result = extractGallerySlotsFromFlashRegions(
            [
              { baseAddr: dump.addr, payload: dump.payload },
              { baseAddr: slot0Dump.addr, payload: slot0Dump.payload },
            ],
            "USB Scope Flash",
            settings.deviceVariant,
            totalElapsedMs,
          );
        } catch (slot0Err) {
          if (slot0Err instanceof ScopeProtocolError) {
            appendLog(
              "Firmware does not expose FPGA slot 0 (0x08087000) via 0x17 PERSIST; keeping F1 preview.",
              "info",
            );
          } else {
            throw slot0Err;
          }
        }
      }

      setGalleryResult(result);
      const fpgaSuffix = result.fpgaFullCount > 0 ? `, ${result.fpgaFullCount} full FPGA` : "";
      setStatusText(
        `Scope Gallery: found ${result.slots.length} waveform(s)${fpgaSuffix} in ${(totalElapsedMs / 1000).toFixed(2)} s`,
      );
      appendLog(
        `Bulk Scope Gallery read OK: ${result.slots.length} waveform(s) (${result.fpgaFullCount} full FPGA) across ${result.slotsScanned} Gallery + ${result.fpgaSlotsScanned} FPGA slots (${totalFrames} frames, ${totalRetries} CRC retries, ${(totalElapsedMs / 1000).toFixed(2)} s).`,
        "ok",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGalleryError(msg);
      appendLog(`Bulk Scope Gallery read failed: ${msg}`, "err");
    } finally {
      setGalleryProgress(null);
      setBusy(false);
    }
  };

  const handleInspectOfflineGallery = async (file: File): Promise<void> => {
    setGalleryError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = extractGallerySlotsFromBytes(bytes, file.name, settings.deviceVariant);
      setGalleryResult(result);
      appendLog(
        `Extracted ${result.slots.length} Gallery image(s) from ${file.name} (scanned ${result.slotsScanned} slots).`,
        "ok",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGalleryError(msg);
      appendLog(`Gallery extraction failed (${file.name}): ${msg}`, "err");
    }
  };

  const handleOpenGallerySlot = (slot: FlashGallerySlot): void => {
    const item = { ...slot.capture, id: crypto.randomUUID?.() ?? `${slot.capture.id}_${Date.now()}` };
    addCapture(item, false);
    setPlotMode("yt");
    setToolsTab(null);
    setStatusText(`Opened ${item.title}`);
    appendLog(`Opened Gallery ${item.title} in workbench.`, "ok");
  };

  const handleImportGallerySlots = (slots: readonly FlashGallerySlot[]): void => {
    if (slots.length === 0) return;
    const activeProj = settingsRef.current.activeProject ?? undefined;
    const created = slots.map((slot) => ({
      ...slot.capture,
      project: slot.capture.project ?? activeProj,
      id:
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${slot.capture.id}_${Date.now()}_${slot.slotIndex}`,
    }));
    setReviewFrames(null);
    setLivePreview(null);
    setCaptures((prev) => {
      const next = [...prev, ...created];
      capturesRef.current = next;
      return next;
    });
    const first = created[0];
    if (first) setSelectedId(first.id);
    ensurePersistentStorage();
    for (const item of created) {
      void saveCaptureToDb(item).then((res) => {
        if (!res.ok) {
          const msg = `Failed to save imported capture "${item.title}" to IndexedDB: ${res.error ?? "unknown error"}`;
          setStatusText(msg);
          appendLog(msg, "err");
        }
      });
      mirrorCaptureToFolder(item);
    }
    setPlotMode("yt");
    setToolsTab(null);
    setStatusText(`Imported ${created.length} Gallery waveform(s)`);
    appendLog(`Bulk-imported ${created.length} Gallery waveform(s) into workbench.`, "ok");
  };

  const renderGallerySlotPng = (slot: FlashGallerySlot): Promise<Blob> => {
    const slotScale = resolveCaptureScale(slot.capture, settings.manualScale);
    return renderCapturePngBlob(slot.capture, {
      scale: slotScale,
      ...waveformRenderOptions(resolveWaveformView(settings, "yt")),
      densityCenter,
      densityAreas,
      densityXResolution,
      envelopeStyle: settings.envelopeStyle ?? "band",
      showCh1: true,
      showCh2: Boolean(slot.capture.ch2),
      showScales: true,
      showDeviceX: Boolean(slot.capture.scopeState?.cursorsXEnable),
      showDeviceY: Boolean(slot.capture.scopeState?.cursorsYEnable),
      useVisibleSlice: Boolean(slot.capture.visibleRange),
      timeZeroMode: settings.timeZeroMode ?? "trigger",
      cursors: {
        xEnabled: false,
        yEnabled: false,
        x1: 0.25,
        x2: 0.75,
        y1: 0.25,
        y2: 0.75,
      },
      theme: effectiveTheme,
      ch1Color,
      ch2Color,
      mathTraces: [],
    });
  };

  const handleSaveGallerySlotPng = async (slot: FlashGallerySlot): Promise<void> => {
    setGalleryExporting(true);
    try {
      const blob = await renderGallerySlotPng(slot);
      downloadBlob(blob, gallerySlotFilename(slot));
      appendLog(`Saved ${gallerySlotFilename(slot)}.`, "ok");
    } catch (err) {
      appendLog(
        `Save Gallery PNG failed: ${err instanceof Error ? err.message : String(err)}`,
        "err",
      );
    } finally {
      setGalleryExporting(false);
    }
  };

  const handleSaveGallerySlotsPngZip = async (slots: readonly FlashGallerySlot[]): Promise<void> => {
    if (slots.length === 0) return;
    if (slots.length === 1) {
      await handleSaveGallerySlotPng(slots[0]!);
      return;
    }
    setGalleryExporting(true);
    try {
      const entries: { name: string; data: Uint8Array }[] = [];
      for (const slot of slots) {
        const blob = await renderGallerySlotPng(slot);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        entries.push({ name: gallerySlotFilename(slot), data: bytes });
      }
      const zipBytes = buildZipArchive(entries);
      const filename = `zeebench_gallery_${entries.length}_images_${timestampSlug()}.zip`;
      downloadBlob(new Blob([new Uint8Array(zipBytes)], { type: "application/zip" }), filename);
      appendLog(`Saved ${entries.length} Gallery PNG image(s) to ${filename}.`, "ok");
    } catch (err) {
      appendLog(
        `Bulk PNG export failed: ${err instanceof Error ? err.message : String(err)}`,
        "err",
      );
    } finally {
      setGalleryExporting(false);
    }
  };

  const handleSaveGallerySlotsZwCap = (slots: readonly FlashGallerySlot[]): void => {
    if (slots.length === 0) return;
    const records = capturesToZwCapRecords(slots.map((s) => s.capture));
    if (records.length === 0) return;
    const bytes = serializeZwCap(records);
    const filename = `zeebench_gallery_${records.length}_${timestampSlug()}.zwcap`;
    downloadBlob(new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }), filename);
    appendLog(`Saved ${records.length} Gallery waveform(s) to ${filename}.`, "ok");
  };

  const handleSaveGallerySlotZwDump = (slot: FlashGallerySlot): void => {
    if (slot.kind !== "fpga" || !slot.fpgaFullData) return;
    const filename = gallerySlotFilename(slot, "zwdump");
    downloadBlob(new Blob([new Uint8Array(slot.rawBytes)], { type: "application/octet-stream" }), filename);
    appendLog(`Saved ${filename} (${slot.rawBytes.length.toLocaleString()} B).`, "ok");
  };

  const handleInspectFlsFile = async (file: File, bytes?: Uint8Array): Promise<void> => {
    if (firmware.isFlashing) return;
    setToolsTab("firmware");
    setFlsFlashError(null);
    setFlsFlashProgress(null);
    const result = await firmware.inspectDirect(file, bytes);
    if (!result || firmware.state !== result) return;
    if ("report" in result) {
      const report = result.report;
      const status = report.safeToFlash ? "SAFE TO FLASH" : `REFUSED (${report.errors.join("; ")})`;
      appendLog(`Validated ${report.fileName}: ${report.records.length} record(s), ${status}`, report.safeToFlash ? "ok" : "warn");
    } else if (result.status === "error") {
      appendLog(`Failed reading ${file.name}: ${result.message}`, "err");
    }
  };

  const handleRetryFirmwareBaudRestore = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link?.dmmBaudRestoreError || busyRef.current || firmware.isFlashing) return;
    setBusy(true);
    try {
      await link.retryDmmBaudRestore();
      if (linkRef.current === link) {
        setCurrentBaud(link.baudRate);
        setStatusText(`Scope connection restored at ${link.baudRate.toLocaleString()} baud.`);
      }
    } catch (error) {
      if (linkRef.current === link) {
        const message = error instanceof Error ? error.message : String(error);
        setStatusText(message);
        appendLog(message, "err");
      }
    } finally {
      setBusy(false);
      setFirmwareTransportBlock(getFirmwareTransportBlock());
    }
  };

  const handleStartFirmwareFlash = async (
    targetBaud: number,
    autoResetPulse: boolean,
    confirmation: FirmwareConfirmation,
  ): Promise<void> => {
    const transport = transportRef.current;
    const link = linkRef.current;
    const identity = sessionRef.current?.identity;
    const expectedTab = confirmation.selection.match ? "patch" : "firmware";
    if (!transport?.isConnected || !link || flashAbortRef.current || identity?.family === "openosc" ||
        toolsTabRef.current !== expectedTab) return;
    const blocked = getFirmwareTransportBlock();
    setFirmwareTransportBlock(blocked);
    const selection = firmware.beginFlash(confirmation, firmwareConnectionRef.current, blocked === null);
    if (!selection) return;
    const flsReport = selection.report;

    const ac = new AbortController();
    flashAbortRef.current = ac;
    setBusy(true);
    setFlsFlashError(null);
    setFlsFlashProgress(null);

    // Temporarily detach ZeeTweakLink so passive push parser ignores bootloader bytes
    link.dispose();
    linkRef.current = null;
    sessionRef.current = null;
    applyScopeInfo(null);

    let flashError: string | undefined;
    let transferCompleted = false;
    let progressAt = -Infinity;
    try {
      await flashW806AppImage(transport, flsReport, {
        targetBaud,
        autoResetPulse,
        signal: ac.signal,
        onProgress: (p) => {
          const now = performance.now();
          if (p.phase === "transferring" && p.blocksSent < p.totalBlocks && now - progressAt < 50) return;
          progressAt = now;
          setFlsFlashProgress(p);
          setCurrentBaud(p.baud);
        },
        onLog: (msg, level) => appendLog(msg, level),
      });
      transferCompleted = true;
      setStatusText("Transfer completed. Detecting the rebooted scope...");
      setFlsFlashProgress((progress) => progress && {
        ...progress,
        message: "Transfer completed. Detecting the rebooted scope…",
      });

      const restored = transportRef.current === transport && transport.isConnected
        ? await syncScopeLink(attachScopeLink(transport), true)
        : null;
      if (restored?.info) {
        setFlsFlashProgress((progress) => progress && {
          ...progress,
          message: "Transfer completed and ZeeTweak responded after reboot.",
        });
      } else {
        if (restored && selection.match) await disconnect();
        const message = restored
          ? "Transfer completed. No ZeeTweak reply. If ZeeTweak is installed, restart the scope and reconnect."
          : "Transfer completed. Reconnect once the scope has restarted.";
        setStatusText(message);
        setFlsFlashProgress((progress) => progress && { ...progress, message });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (transportRef.current === transport) {
        await disconnect().catch((error: unknown) => appendLog(`Could not close the scope connection: ${String(error)}`, "warn"));
      }
      if (transferCompleted) {
        const message = "Transfer completed. Restart the scope if needed, then reconnect.";
        setStatusText(message);
        setFlsFlashProgress((progress) => progress && { ...progress, message });
        appendLog(`Post-flash connection check failed: ${msg}`, "warn");
      } else {
        flashError = msg;
        setFlsFlashError(msg);
        setStatusText("Firmware transfer stopped. Reconnect the scope before trying again.");
        appendLog(`Firmware flash error: ${msg}`, "err");
      }
    } finally {
      flashAbortRef.current = null;
      setBusy(false);
      firmware.finishFlash(selection, flashError);
    }
  };

  const handleCancelFirmwareFlash = (): void => {
    flashAbortRef.current?.abort();
  };

  const handleLoadPhosphorDemo = (): void => {
    const item = createPhosphorDemoCapture();
    addCapture(item, false);
    setPlotMode("yt");
    setSettings((s) => ({ ...s, ...waveformViewSettings(s, "phosphor", "yt") }));
    setToolsTab(null);
    setStatusText("Loaded 60k Phosphor demo (try toggling Line vs Phosphor)");
    appendLog("Loaded 60k noisy AM + glitch Phosphor demo trace.", "ok");
  };

  const handleLoadSincDemo = (): void => {
    const item = createSincDemoCapture();
    addCapture(item, false);
    setPlotMode("yt");
    setSettings((s) => ({ ...s, ...waveformViewSettings(s, "sinc", "yt") }));
    setToolsTab(null);
    setStatusText("Loaded 48-pt Sinc demo (try toggling Line vs Sinc)");
    appendLog("Loaded 48-sample 50 ns/div Sinc demo trace.", "ok");
  };

  const handleLoadXyDemo = (): void => {
    const item = createXyLissajousDemoCapture();
    addCapture(item, false);
    setPlotMode("xy");
    setXySwapAxes(false);
    setSettings((s) => ({ ...s, ...waveformViewSettings(s, "phosphor", "xy") }));
    setToolsTab(null);
    setStatusText("Loaded XY Lissajous demo (1 kHz · 60° phase shift)");
    appendLog("Loaded 12k 60° phase-shift XY Lissajous demo trace.", "ok");
  };

  const handleLoadUartDemo = (): void => {
    const item = createUartDemoCapture();
    addCapture(item, false);
    setPlotMode("yt");
    setSettings((s) => ({
      ...s,
      ...waveformViewSettings(s, "line", "yt"),
      protocol: {
        ...normalizeProtocolConfig(s.protocol),
        enabled: true,
        protocol: "uart",
        channel: "ch1",
        uartAutoBaud: true,
        autoThreshold: true,
      },
    }));
    setToolsTab(null);
    setStatusText("Loaded UART 115.2k + PWM demo (try switching Decoder to PWM on CH2!)");
    appendLog("Loaded UART 115200 ('ZeeBench!') + PWM demo trace.", "ok");
  };

  const handleLoadI2cDemo = (): void => {
    const item = createI2cDemoCapture();
    addCapture(item, false);
    setPlotMode("yt");
    setSettings((s) => ({
      ...s,
      ...waveformViewSettings(s, "line", "yt"),
      protocol: {
        ...normalizeProtocolConfig(s.protocol),
        enabled: true,
        protocol: "i2c",
        channel: "ch1",
        autoThreshold: true,
      },
    }));
    setToolsTab(null);
    setStatusText("Loaded I²C 100 kHz demo (CH1=SCL, CH2=SDA, Write 0x3C)");
    appendLog("Loaded I²C 100 kHz demo trace (W 0x3C: 0x00 0xAF 0x42).", "ok");
  };

  const handleLoadFftDemo = (): void => {
    const item = createFftDemoCapture();
    addCapture(item, false);
    setPlotMode("fft");
    setFftViewState({ captureId: item.id, view: UNIT_VIEW });
    setSettings((s) => ({
      ...s,
      fft: {
        ...normalizeFftConfig(s.fft),
        window: "blackman",
        unit: "dbv",
        freqScale: "linear",
        analysisChannel: "ch1",
        showPeaks: true,
        showHarmonics: true,
      },
    }));
    setToolsTab(null);
    setStatusText("Loaded 60k FFT demo (CH1: 10 kHz · ~5.1% THD + 137.5 kHz spur)");
    appendLog("Loaded 60k 500 kSa/s FFT Spectrum & Harmonics demo trace.", "ok");
  };

  const loadSerialBusDemo = (item: CaptureItem, config: Partial<ProtocolDecodeConfig>): void => {
    addCapture(item, false);
    setPlotMode("yt");
    setShowCh1(true);
    if (item.ch2) setShowCh2(true);
    setSettings((s) => ({
      ...s,
      ...waveformViewSettings(s, "line", "yt"),
      protocol: {
        ...normalizeProtocolConfig(s.protocol), enabled: true, channel: "ch1", autoThreshold: true, ...config,
      },
    }));
    setToolsTab(null);
    setStatusText(item.title);
    appendLog(`Loaded ${item.title.slice("Demo: ".length)} demo trace.`, "ok");
  };

  const handleTogglePinnedMetric = useCallback((key: MetricKey) => {
    setSettings((s) => {
      const current = s.pinnedMetrics ?? [...DEFAULT_PINNED_METRICS];
      const next = current.includes(key)
        ? current.filter((k) => k !== key)
        : [...current, key];
      return { ...s, pinnedMetrics: next };
    });
  }, []);

  const handleCopyLog = async (): Promise<void> => {
    try {
      const text = logs.map((l) => `[${l.time}] ${l.message}`).join("\n");
      await navigator.clipboard.writeText(text);
    } catch (err) {
      appendLog(`Copy log failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
  };

  const handleStartTour = useCallback(() => {
    if (flashingActive) return;
    setToolsTab(null);
    setLegalTab(null);
    setShortcutsModalOpen(false);
    if (dmmViewOpen && !dmmStreaming) {
      setDmmViewOpen(false);
    }
    setSettings((s) => (s.tourSeen ? s : { ...s, tourSeen: true }));
    setTourOpen(true);
  }, [dmmStreaming, dmmViewOpen, flashingActive]);

  const handleClearLocalData = useCallback(async () => {
    const res = await clearAllCapturesFromDb();
    if (!res.ok) {
      const msg = `Failed to clear IndexedDB captures: ${res.error ?? "unknown error"}`;
      setStatusText(msg);
      appendLog(msg, "err");
    }
    await clearGalleryFolderHandle();
    galleryFolderHandleRef.current = null;
    galleryFolderStatusRef.current = "unlinked";
    setGalleryFolderStatus("unlinked");
    setGalleryFolderName(null);
    setGalleryFolderError(null);
    setFolderProjects([]);
    clearSavedSettings();
    cancelPendingLivePreview();
    resetWaveformHistory();
    setCaptures([]);
    setSelectedId(null);
    setLivePreview(null);
    setDeletedUndo(null);
    setSettings({ ...DEFAULT_SETTINGS });
    setStatusText("Cleared local browser settings and saved captures");
    appendLog("Cleared localStorage settings and IndexedDB saved captures.", "info");
  }, [appendLog, cancelPendingLivePreview, resetWaveformHistory]);

  const miniDmmVisible =
    connected &&
    supportsDmm &&
    !dmmViewOpen &&
    !dmmStreaming &&
    (miniDmmUserPref === "show" || (miniDmmUserPref === "auto" && miniDmmEnabledOnScope));

  const remoteControlVisible =
    connected && supportsControl && !dmmViewOpen && !dmmStreaming && remoteControlOpen;

  const handleToggleMiniDmm = (): void => {
    setMiniDmmUserPref((prev) => {
      const currentlyVisible =
        prev === "show" || (prev === "auto" && miniDmmEnabledOnScope);
      return currentlyVisible ? "hide" : "show";
    });
  };

  const handleDeviceFamilyChange = (deviceFamily: DeviceFamily): void => {
    setSettings((s) => ({ ...s, deviceFamily }));
  };

  const handleTransportModeChange = (transportMode: TransportMode): void => {
    setSettings((s) => ({ ...s, transportMode }));
  };

  const zoomActivePlot = (scale: number): void => {
    if (plotMode === "xy") {
      const next: PlotView = {
        x: zoomAxisAt(activeXyView.x, 0.5, scale, 8 / 200, Y_LIMITS),
        y: zoomAxisAt(activeXyView.y, 0.5, scale, 8 / 200, Y_LIMITS),
      };
      handlePlotViewChange("xy", isUnitView(next) ? UNIT_VIEW : next);
      return;
    }
    if (plotMode === "fft") {
      const bins = fftResult?.primary?.binCount ?? 20;
      const minSpan = Math.min(1, 10 / Math.max(20, bins));
      const next: PlotView = {
        ...activeFftView,
        x: zoomAxisAt(activeFftView.x, 0.5, scale, minSpan, X_LIMITS),
      };
      handlePlotViewChange("fft", isUnitView(next) ? UNIT_VIEW : next);
      return;
    }
    const totalSamples = Math.max(10, activeCapture ? getSampleCount(activeCapture) : 60_000);
    const minSpan = Math.min(1, 10 / totalSamples);
    const next: PlotView = {
      ...activeView,
      x: zoomAxisAt(activeView.x, 0.5, scale, minSpan, X_LIMITS),
    };
    handlePlotViewChange("yt", isUnitView(next) ? UNIT_VIEW : next);
  };

  const panActivePlot = (dir: -1 | 1): void => {
    const view =
      plotMode === "xy" ? activeXyView : plotMode === "fft" ? activeFftView : activeView;
    const step = dir * 0.15 * axisSpan(view.x);
    if (step === 0) return;
    handlePlotViewChange(plotMode, {
      ...view,
      x: panAxis(view.x, step, X_LIMITS),
    });
  };

  const stepSavedCapture = (dir: -1 | 1): void => {
    if (captures.length === 0) return;
    const curIdx = activeCapture ? captures.findIndex((c) => c.id === activeCapture.id) : -1;
    const nextIdx =
      curIdx < 0
        ? dir > 0
          ? 0
          : captures.length - 1
        : Math.max(0, Math.min(captures.length - 1, curIdx + dir));
    const target = captures[nextIdx];
    if (!target) return;
    setReviewFrames(null);
    setLivePreview(null);
    setSelectedId(target.id);
  };

  const dispatchShortcutAction = (actionId: ShortcutActionId): void => {
    switch (actionId) {
      case "openShortcuts":
        setShortcutsModalOpen(true);
        return;
      case "cycleTheme":
        handleCycleTheme();
        return;
      case "toggleLog":
        if (focusMode) {
          void leaveFocusMode();
          toggleDiagnosticLog(true);
        } else toggleDiagnosticLog();
        return;
      case "toggleInspector":
        if (!dmmViewOpen) {
          if (focusMode) {
            void leaveFocusMode().then(() => {
              if (narrow) setDrawerOpen(true);
              else setSettings((s) => ({ ...s, inspectorOpen: true }));
            });
          } else toggleInspector();
        }
        return;
      case "toggleFocusMode":
        toggleFocusMode();
        return;
      case "toggleDmm":
        if (!busy || dmmViewOpen) handleToggleDmm();
        return;
      case "toggleMiniDmm":
        if (connected && supportsDmm && !dmmViewOpen && !dmmStreaming) {
          handleToggleMiniDmm();
        }
        return;
      case "captureOrFreeze":
        if (dmmViewOpen) return;
        if (openOscSession && !busy) {
          void handleCaptureFpga();
        } else if (livePreview !== null && reviewedWaveform === null) {
          void handleFreezeLive();
        } else if (connected && !busy && pollMode === null && !dmmStreaming) {
          void handleCaptureFpga();
        }
        return;
      case "toggleLiveWaveform":
        if (
          !dmmViewOpen &&
          connected &&
          !(busy && pollMode !== "fpga") &&
          pollMode !== "lcd" &&
          !dmmStreaming
        ) {
          void handleTogglePoll("fpga");
        }
        return;
      case "captureLcd":
        if (!dmmViewOpen && connected && !busy && pollMode === null && !dmmStreaming) {
          void handleCaptureLcd();
        }
        return;
      case "toggleLiveLcd":
        if (
          !dmmViewOpen &&
          connected &&
          !(busy && pollMode !== "lcd") &&
          pollMode !== "fpga" &&
          !dmmStreaming
        ) {
          void handleTogglePoll("lcd");
        }
        return;
      case "resetZoom":
        if (dmmViewOpen) return;
        handlePlotViewChange(plotMode, UNIT_VIEW);
        return;
      case "zoomIn":
        if (!dmmViewOpen) zoomActivePlot(1 / 1.35);
        return;
      case "zoomOut":
        if (!dmmViewOpen) zoomActivePlot(1.35);
        return;
      case "panLeft":
        if (!dmmViewOpen) panActivePlot(-1);
        return;
      case "panRight":
        if (!dmmViewOpen) panActivePlot(1);
        return;
      case "toggleFft":
        if (!dmmViewOpen && canUseFft) setPlotMode((m) => (m === "fft" ? "yt" : "fft"));
        return;
      case "toggleXy":
        if (!dmmViewOpen && canUseXy) setPlotMode((m) => (m === "xy" ? "yt" : "xy"));
        return;
      case "cycleViewMode":
        if (
          dmmViewOpen || plotMode === "fft" || activeCapture?.kind === "lcd-screenshot" ||
          (plotMode === "yt" && hasOnlyWaveformEnvelopes(activeCapture))
        ) return;
        setSettings((s) => ({ ...s, ...waveformViewSettings(s, nextWaveformView(s, plotMode), plotMode) }));
        return;
      case "toggleCh1":
        if (!dmmViewOpen) setShowCh1((v) => !v);
        return;
      case "toggleCh2":
        if (!dmmViewOpen) setShowCh2((v) => !v);
        return;
      case "toggleCursors":
        if (dmmViewOpen) return;
        setCursors((c) => {
          const next = !(c.xEnabled || c.yEnabled);
          return { ...c, xEnabled: next, yEnabled: next };
        });
        return;
      case "toggleXCursors":
        if (!dmmViewOpen) setCursors((c) => ({ ...c, xEnabled: !c.xEnabled }));
        return;
      case "toggleYCursors":
        if (!dmmViewOpen) setCursors((c) => ({ ...c, yEnabled: !c.yEnabled }));
        return;
      case "toggleProtocol":
        if (dmmViewOpen || calibratedPreview) return;
        setSettings((s) => ({
          ...s,
          protocol: {
            ...normalizeProtocolConfig(s.protocol),
            enabled: !normalizeProtocolConfig(s.protocol).enabled,
          },
        }));
        return;
      case "clearPersistence":
        if (dmmViewOpen) return;
        if (reviewedWaveform) setReviewFrames([reviewedWaveform]);
        else clearPersistence();
        return;
      case "toggleRemoteBar":
        if (connected && supportsControl && !dmmViewOpen && !dmmStreaming) {
          setSettings((s) => ({
            ...s,
            remoteControlOpen: !(s.remoteControlOpen ?? DEFAULT_SETTINGS.remoteControlOpen),
          }));
        }
        return;
      case "remoteRunStop":
        if (remoteControlCanvasActive && !remoteControlBusy && remoteControlState) {
          const nextRunState = remoteControlState.runState === 0 ? 1 : 0;
          void runRemoteControl((l) => l.setScopeRunState(nextRunState), "Set run state");
        }
        return;
      case "remoteSingle":
        if (
          remoteControlCanvasActive &&
          !remoteControlBusy &&
          remoteControlState &&
          !remoteControlState.rollActive
        ) {
          void runRemoteControl((l) => l.setScopeRunState(2), "Set run state");
        }
        return;
      case "remoteAuto":
        if (remoteControlCanvasActive && !remoteControlBusy && remoteControlState) {
          void runRemoteControl((l) => l.runScopeAction(SCOPE_ACT_AUTO), "Scope action", true);
        }
        return;
      case "remoteTimebaseFaster":
        if (remoteControlCanvasActive && !remoteControlBusy && remoteControlState) {
          const minTb = remoteControlState.ch2Enabled ? 3 : 2;
          if (remoteControlState.timebaseIndex > minTb) {
            const target = Math.max(minTb, remoteControlState.timebaseIndex - 1);
            void runRemoteControl((l) => l.setScopeTimebase(target), "Set timebase");
          }
        }
        return;
      case "remoteTimebaseSlower":
        if (remoteControlCanvasActive && !remoteControlBusy && remoteControlState) {
          if (remoteControlState.timebaseIndex < 30) {
            const target = Math.min(30, remoteControlState.timebaseIndex + 1);
            void runRemoteControl((l) => l.setScopeTimebase(target), "Set timebase");
          }
        }
        return;
      case "prevCapture":
        stepSavedCapture(-1);
        return;
      case "nextCapture":
        stepSavedCapture(1);
        return;
      case "savePng":
        if (activeCapture) void handleSavePng();
        return;
      case "copyPng":
        if (activeCapture) void handleCopyPng();
        return;
    }
  };

  const shortcutDispatchRef = useRef(dispatchShortcutAction);
  shortcutDispatchRef.current = dispatchShortcutAction;

  const criticalOperation = busy || flashingActive || genWaveBusy || remoteControlBusy ||
    pollMode !== null || dmmStreaming || pendingImports > 0 ||
    firmwareState.status === "inspecting" || firmwareState.status === "preparing";
  const showFocusMode = focusMode && !dmmViewOpen;
  const dialogOpen =
    connectionModalMode !== null ||
    toolsTab !== null ||
    legalTab !== null ||
    whatsNewOpen ||
    tourOpen ||
    shortcutsModalOpen ||
    flashingActive;
  const update = useAppUpdate(connected, criticalOperation, dialogOpen || showFocusMode);
  const modalOrTourOpen = dialogOpen || update.updating || update.windowCount > 0;

  useEffect(() => {
    if (!modalOrTourOpen && !focusMode) return;
    document.querySelectorAll<HTMLElement>(".viewport-popover:popover-open").forEach((panel) => panel.hidePopover());
  }, [modalOrTourOpen, focusMode]);

  useEffect(() => {
    const onHelpKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== "F1" || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      e.preventDefault();
      if (e.shiftKey) {
        setHelpMode(false);
        openHelpTopic(HELP_TOPICS.index);
      } else {
        setHelpMode((v) => !v);
      }
    };
    window.addEventListener("keydown", onHelpKeyDown);
    return () => window.removeEventListener("keydown", onHelpKeyDown);
  }, []);

  useEffect(() => {
    if (modalOrTourOpen) return;

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") {
        if (document.querySelector(".viewport-popover:popover-open")) return;
        if (drawerOpen || focusMode) {
          e.preventDefault();
          if (drawerOpen) closeDrawer();
          else void leaveFocusMode();
          return;
        }
      }
      if (!shortcutsConfig.enabled || isEditableEventTarget(e.target)) return;
      const binding = eventToShortcut(e);
      if (!binding) return;
      if (binding === "Space" && e.target instanceof Element && e.target.closest(".focus-controls button, .bottom-bar button")) return;
      const action = matchShortcutAction(shortcutsConfig, binding);
      if (!action) return;
      e.preventDefault();
      if (e.repeat && !action.allowRepeat) return;
      shortcutDispatchRef.current(action.id);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shortcutsConfig, modalOrTourOpen, drawerOpen, focusMode, closeDrawer, leaveFocusMode]);

  const focusShortcut = shortcutsConfig.enabled ? getEffectiveBinding(shortcutsConfig, "toggleFocusMode") : "";
  const canFocusCapture = openOscSession
    ? openOscSession.capabilities.waveform && !busy
    : connected && !busy && pollMode === null && !dmmStreaming;
  const canFocusFreeze = !openOscSession && livePreview !== null && !livePreview.timing && reviewedWaveform === null;
  const focusLiveMode = pollMode === "lcd" ? "lcd" : "fpga";
  const canFocusLive = connected && !dmmStreaming && (!busy || pollMode === focusLiveMode) &&
    (!openOscSession || openOscSession.capabilities.preview);
  const focusLiveLabel = pollMode === "lcd" ? "Stop Live LCD" : pollMode === "fpga" ? "Stop Live" : "Live";

  const pip = useDocumentPip({
    theme: effectiveTheme,
    ch1Color,
    ch2Color,
    primaryMathColor,
    title: "zeebench",
  });
  const [pipPanes, setPipPanes] = useState<PipPaneState>({
    showWave: true,
    showMetrics: true,
    showDmm: false,
  });
  const pipActive = Boolean(pip.pipContainer);

  const handleOpenPip = useCallback(() => {
    if (focusMode) {
      void leaveFocusMode();
    }
    const nextPanes = initialPipPaneState({
      dmmViewOpen,
      showBigReadouts: settings.showBigReadouts ?? true,
      miniDmmVisible,
    });
    setPipPanes(nextPanes);
    void pip.openPip(initialPipDimensions(nextPanes));
  }, [focusMode, leaveFocusMode, dmmViewOpen, settings.showBigReadouts, miniDmmVisible, pip]);

  const handleReturnFromPip = useCallback(() => {
    pip.closePip();
    window.focus();
  }, [pip]);

  const handleTogglePipPane = useCallback((pane: PipPaneKey) => {
    setPipPanes((prev) => togglePipPane(prev, pane));
  }, []);

  const currentPipPlotView =
    plotMode === "xy" ? activeXyView : plotMode === "fft" ? activeFftView : activeView;
  const canResetPipZoom = Boolean(displayCapture && !isUnitView(currentPipPlotView));
  const handleResetPipZoom = useCallback(() => {
    handlePlotViewChange(plotMode, UNIT_VIEW);
  }, [handlePlotViewChange, plotMode]);

  const scopeViewportProps: ScopeViewportProps = {
    inert: drawerOpen && !showFocusMode,
    focusMode: showFocusMode,
    focusShortcut,
    onToggleFocusMode: toggleFocusMode,
    fullscreen,
    fullscreenAvailable,
    fullscreenError,
    onToggleFullscreen: () => void toggleFullscreen(),
    pipAvailable: pip.supported,
    onOpenPip: handleOpenPip,
    focusLiveStatus: pollMode === "fpga" && liveWaveformStatus && (
      <>
        {LIVE_ACQUISITION_LABELS[liveWaveformStatus.acquisition]}
        {liveWaveformStatus.fps !== null && ` · ${liveWaveformStatus.fps.toFixed(1)} FPS`}
      </>
    ),
    focusActions: showFocusMode && (
      <>
        <button
          type="button"
          aria-pressed={pollMode !== null}
          disabled={!canFocusLive}
          onClick={() => void handleTogglePoll(focusLiveMode)}
        >
          {focusLiveLabel}
        </button>
        <button
          type="button"
          disabled={!canFocusCapture && !canFocusFreeze}
          onClick={() => void (canFocusFreeze ? handleFreezeLive() : handleCaptureFpga())}
        >
          {canFocusFreeze ? "Freeze" : "Capture"}
        </button>
      </>
    ),
    openOscConnected: openOscSession !== null,
    waveformHistory:
      waveformHistory.length > 0
        ? {
            frames: waveformHistory,
            reviewedFrame: reviewedWaveform,
            streaming: pollMode === "fpga",
            rebuildingPersistence: historyReplay !== null && historyPersistence?.replay !== historyReplay,
            onReview: handleReviewWaveform,
            onSave: handleSaveHistoryFrame,
            onSaveHistory: handleSaveWaveformHistory,
          }
        : null,
    miniDmmSlot:
      miniDmmVisible ? (
        <MiniDmmBar
          enabledOnScope={miniDmmEnabledOnScope}
          valid={miniDmmValid}
          fullscreenOnScope={miniDmmFullscreenOnScope}
          latest={dmmLatest}
          history={dmmHistory}
          uiHold={dmmUiHold}
          tare={dmmTare}
          shunt={dmmShunt}
          onToggleUiHold={() => setDmmUiHold((v) => !v)}
          onTareChange={setDmmTare}
          onShuntChange={(next: DmmShuntConfig) =>
            setSettings((s) => ({ ...s, dmmShunt: next }))
          }
          onClearHistory={() => {
            setDmmHistory([]);
            setDmmLatest(null);
          }}
          onExportCsv={handleExportDmmCsv}
          onOpenFullView={handleOpenFramedDmmView}
          onHide={() => setMiniDmmUserPref("hide")}
        />
      ) : null,
    remoteControlSlot:
      remoteControlVisible ? (
        <ScopeControlBar
          state={remoteControlState}
          busy={remoteControlBusy}
          error={remoteControlError}
          onRefresh={() =>
            void runRemoteControl((l) => l.queryScopeState(), "State query", true)
          }
          onSetTimebase={(idx) =>
            void runRemoteControl((l) => l.setScopeTimebase(idx), "Set timebase")
          }
          onSetVdiv={(ch, idx) =>
            void runRemoteControl((l) => l.setScopeVdiv(ch, idx), `Set CH${ch + 1} V/div`)
          }
          onSetChannel={(ch, opts: SetChannelOptions) =>
            void runRemoteControl(
              (l) => l.setScopeChannel(ch, opts),
              `Set CH${ch + 1} mode`,
            )
          }
          onSetVertOffset={(ch, px) =>
            void runRemoteControl(
              (l) => l.setScopeVertOffset(ch, px),
              `Set CH${ch + 1} offset`,
            )
          }
          onSetTrigger={(opts: SetTriggerOptions) =>
            void runRemoteControl((l) => l.setScopeTrigger(opts), "Set trigger")
          }
          onSetTriggerLevelPx={(px) =>
            void runRemoteControl(
              (l) => l.setScopeTriggerLevel(px, "pixels"),
              "Set trigger level",
            )
          }
          onSetRunState={(st) =>
            void runRemoteControl((l) => l.setScopeRunState(st), "Set run state")
          }
          onRunAction={(act) =>
            void runRemoteControl((l) => l.runScopeAction(act), "Scope action", true)
          }
          onSetSiggen={(opts: SetSiggenOptions) =>
            void runRemoteControl((l) => l.setScopeSiggen(opts), "Set SigGen")
          }
          onHide={() => setSettings((s) => ({ ...s, remoteControlOpen: false }))}
        />
      ) : null,
    remoteControlState: remoteControlOpen && !reviewedWaveform ? remoteControlState : null,
    remoteControlEditable: remoteControlCanvasActive,
    remoteControlLive: remoteControlLiveActive,
    localCh1ShiftPx: activeLocalCh1ShiftPx,
    localCh2ShiftPx: activeLocalCh2ShiftPx,
    onLocalTraceShiftChange: (ch, deltaPx) => {
      if (reviewingHistory) {
        setHistoryView((previous) => ({
          ...previous,
          [ch === 0 ? "ch1ShiftPx" : "ch2ShiftPx"]: deltaPx,
        }));
        return;
      }
      const capId = activeCaptureId;
      if (!capId) return;
      setLocalTraceOffsetState((prev) => {
        const same = prev.captureId === capId;
        return {
          captureId: capId,
          ch1DeltaPx: ch === 0 ? deltaPx : same ? prev.ch1DeltaPx : 0,
          ch2DeltaPx: ch === 1 ? deltaPx : same ? prev.ch2DeltaPx : 0,
        };
      });
    },
    onRemoteSetVertOffset: (ch, px) =>
      void runRemoteControl(
        (l) => l.setScopeVertOffset(ch, px),
        `Set CH${ch + 1} offset`,
      ),
    onRemoteSetTriggerLevelPx: (px) =>
      void runRemoteControl(
        (l) => l.setScopeTriggerLevel(px, "pixels"),
        "Set trigger level",
      ),
    onRemoteRunAction: (act) =>
      void runRemoteControl((l) => l.runScopeAction(act), "Scope action", true),
    capture: displayCapture,
    rawCapture: activeCapture,
    measurementCapture,
    scale: resolvedScale,
    plotMode,
    xySwapAxes,
    xyData,
    fftConfig,
    fftResult,
    view: activeView,
    xyView: activeXyView,
    fftView: activeFftView,
    waveformView,
    previewFeaturesEnabled,
    densityCenter,
    densityAreas,
    densityXResolution,
    envelopeStyle: settings.envelopeStyle ?? "band",
    persistenceMode,
    persistence: activePersistence,
    persistenceFrameCount: reviewedWaveform ? activePersistence?.frameCount ?? 0 : persistenceFrameCount,
    persistenceRevision: reviewedWaveform ? 0 : persistenceRevision,
    canvasFontScale: settings.canvasFontScale ?? 1,
    showCh1,
    showCh2,
    showScales: settings.showScales,
    showHoverProbe: settings.showHoverProbe ?? true,
    showBigReadouts: settings.showBigReadouts ?? true,
    pinnedMetrics: settings.pinnedMetrics ?? DEFAULT_PINNED_METRICS,
    showDeviceX,
    showDeviceY,
    useVisibleSlice: settings.useVisibleSlice,
    timeZeroMode: settings.timeZeroMode ?? "trigger",
    theme: effectiveTheme,
    ch1Color,
    ch2Color,
    mathChannels,
    mathTraces,
    eresConfig,
    eresBadge,
    protocolConfig,
    protocolResult,
    cursors,
    capturesLoaded,
    transportMode: activeTransportMode,
    transportAvailable,
    connected,
    busy: busy || pollMode !== null || dmmStreaming,
    tourOpen,
    tourSeen: settings.tourSeen ?? false,
    onConnect: handleRequestConnect,
    onCaptureFpga: () => void handleCaptureFpga(),
    onCaptureLcd: () => void handleCaptureLcd(),
    onStartTour: handleStartTour,
    onOpenDemos: () => setToolsTab("demos"),
    onOpenLegal: (tab) => setLegalTab(tab),
    onPlotModeChange: setPlotMode,
    onToggleXySwapAxes: () => setXySwapAxes((v) => !v),
    onFftConfigChange: (fft) => setSettings((s) => ({ ...s, fft })),
    onToggleProtocol: (enabled) =>
      setSettings((s) => ({
        ...s,
        protocol: { ...normalizeProtocolConfig(s.protocol), enabled },
      })),
    onEresConfigChange: (eres: EresConfig) =>
      setSettings((s) => ({ ...s, eres })),
    onViewChange: (view) => handlePlotViewChange("yt", view),
    onXyViewChange: (view) => handlePlotViewChange("xy", view),
    onFftViewChange: (view) => handlePlotViewChange("fft", view),
    onCursorsChange: setCursors,
    onToggleCh1: setShowCh1,
    onToggleCh2: setShowCh2,
    onToggleMathChannel: (id, enabled) => {
      const target = mathChannels.find((c) => c.id === id);
      if (target) handleUpdateMathChannel(id, { ...target, enabled });
    },
    onCh1ColorChange: (next) => setSettings((s) => ({ ...s, ch1Color: next })),
    onCh2ColorChange: (next) => setSettings((s) => ({ ...s, ch2Color: next })),
    onMathChannelColorChange: (id, color) => {
      const target = mathChannels.find((c) => c.id === id);
      if (target) handleUpdateMathChannel(id, { ...target, color });
    },
    onToggleDeviceX: setShowDeviceX,
    onToggleDeviceY: setShowDeviceY,
    onWaveformViewChange: (selection) => setSettings((s) => ({ ...s, ...waveformViewSettings(s, selection, plotMode) })),
    onDensityCenterChange: (densityCenter) => setSettings((s) => ({ ...s, densityCenter })),
    onDensityAreasChange: (densityAreas) => setSettings((s) => ({ ...s, densityAreas })),
    onDensityXResolutionChange: (densityXResolution) => setSettings((s) => ({ ...s, densityXResolution })),
    onEnvelopeStyleChange: (envelopeStyle) => setSettings((s) => ({ ...s, envelopeStyle })),
    onPersistenceModeChange: handlePersistenceModeChange,
    onClearPersistence: () => {
      if (reviewedWaveform) setReviewFrames([reviewedWaveform]);
      else clearPersistence();
    },
    onCanvasFontScaleChange: (canvasFontScale) =>
      setSettings((s) => ({ ...s, canvasFontScale })),
    onToggleScales: (showScales) => setSettings((s) => ({ ...s, showScales })),
    onToggleHoverProbe: (showHoverProbe) =>
      setSettings((s) => ({ ...s, showHoverProbe })),
    onToggleBigReadouts: (showBigReadouts) =>
      setSettings((s) => ({ ...s, showBigReadouts })),
    onTogglePinnedMetric: handleTogglePinnedMetric,
    onToggleVisibleSlice: (useVisibleSlice) =>
      setSettings((s) => ({ ...s, useVisibleSlice })),
    onTimeZeroModeChange: (timeZeroMode) =>
      setSettings((s) => ({ ...s, timeZeroMode })),
    onFilesDropped: (files) => void handleOpenFiles(files),
  };

  return (
    <>
      {update.windowCount > 0 && (
        <UpdateWindowsDialog count={update.windowCount} onConfirm={update.confirm} onCancel={update.cancel} />
      )}
      {(update.updating || update.showPrompt) && (
        <aside className="app-update" role="status">
          {update.updating ? "Updating ZeeBench…" : <>
            <strong>{update.failed ? "Couldn’t apply the update. Try again." : "A new version of ZeeBench is ready."}</strong>
            <button type="button" className="primary" onClick={update.apply}>Update and reload</button>
            <button type="button" onClick={update.later}>Later</button>
          </>}
        </aside>
      )}
    <div ref={appShellRef} inert={update.updating} className={`app-shell ${showFocusMode ? "focus-mode" : ""}`}>
      {!showFocusMode && <ConnectionBar
        updateAvailable={update.available}
        updateBlockedReason={update.blockedReason}
        onUpdate={update.apply}
        openOscCapabilities={openOscSession?.capabilities ?? null}
        deviceFamily={activeDeviceFamily}
        transportMode={activeTransportMode}
        transportRemembered={Boolean(settings.hasConnectedOnce)}
        canReconnect={canReconnect}
        webUsbAvailable={webUsbAvailable}
        webSerialAvailable={webSerialAvailable}
        connected={connected}
        busy={busy}
        deviceLabel={deviceLabel}
        currentBaud={currentBaud}
        targetBaud={settings.targetBaud}
        autoBaudOnConnect={settings.autoBaudOnConnect ?? true}
        ackWindow={settings.ackWindow ?? 4}
        supportsEnvelope={supportsEnvelope}
        supportsDmm={supportsDmm}
        supportsControl={supportsControl}
        liveWaveformMode={settings.liveWaveformMode ?? "fast"}
        liveActiveSubmode={liveActiveSubmode}
        miniDmmVisible={miniDmmVisible}
        miniDmmEnabledOnScope={miniDmmEnabledOnScope}
        remoteControlVisible={remoteControlVisible}
        inspectorOpen={inspectorOpen}
        onToggleInspector={toggleInspector}
        beepEnabled={settings.beepOnCapture}
        previewFeaturesEnabled={previewFeaturesEnabled}
        onToggleBeep={(beepOnCapture) => setSettings((s) => ({ ...s, beepOnCapture }))}
        onTogglePreviewFeatures={(previewFeaturesEnabled) => setSettings((s) => ({ ...s, previewFeaturesEnabled }))}
        onOpenLegal={setLegalTab}
        themeMode={themeMode}
        deviceVariant={settings.deviceVariant}
        pollMode={pollMode}
        liveFps={liveFps}
        liveWaveformStatus={liveWaveformStatus}
        hasLivePreview={livePreview !== null && !livePreview.timing && reviewedWaveform === null}
        dmmViewOpen={dmmViewOpen}
        dmmStreaming={dmmStreaming}
        shortcutsConfig={shortcutsConfig}
        onLiveWaveformModeChange={(liveWaveformMode: LiveWaveformMode) =>
          setSettings((s) => ({ ...s, liveWaveformMode }))
        }
        onCycleTheme={handleCycleTheme}
        onConnect={handleRequestConnect}
        onReconnect={() => void handleReconnect(undefined, undefined, { fallbackToConnect: true })}
        onDisconnect={() => void disconnect()}
        onOpenConnectionSettings={() => {
          setConnectionModalHint(null);
          setConnectionModalMode("settings");
        }}
        onCaptureLcd={() => void handleCaptureLcd()}
        onCaptureFpga={() => void handleCaptureFpga()}
        onTogglePoll={(mode) => void handleTogglePoll(mode)}
        onFreezeLive={() => void handleFreezeLive()}
        onToggleMiniDmm={handleToggleMiniDmm}
        onToggleRemoteControl={() =>
          setSettings((s) => ({
            ...s,
            remoteControlOpen: !(s.remoteControlOpen ?? DEFAULT_SETTINGS.remoteControlOpen),
          }))
        }
        onToggleDmm={handleToggleDmm}
        onOpenTools={(tab) => setToolsTab(tab)}
        onStartTour={handleStartTour}
        hasNewFeatures={hasNewFeatures}
        onOpenWhatsNew={() => {
          if (!flashingActive) setWhatsNewOpen(true);
        }}
        onOpenShortcuts={() => setShortcutsModalOpen(true)}
        helpMode={helpMode}
        onToggleHelpMode={() => setHelpMode((v) => !v)}
      />}

      {dmmViewOpen ? (
        <main className="workspace dmm-workspace">
          {pipActive ? (
            <div className="pip-placeholder">
              <p>Multimeter view is open in a floating Picture-in-Picture window.</p>
              <button type="button" className="primary" onClick={handleReturnFromPip}>
                Return to main window
              </button>
            </div>
          ) : (
            <DmmView
              connected={connected}
              streaming={dmmStreaming || (connected && supportsDmm)}
              probing={dmmProbing}
              sourceMode={!dmmStreaming && connected && supportsDmm ? "framed" : "2400"}
              currentBaud={currentBaud}
              latest={dmmLatest}
              history={dmmHistory}
              uiHold={dmmUiHold}
              tare={dmmTare}
              shunt={dmmShunt}
              theme={effectiveTheme}
              ch1Color={ch1Color}
              canvasFontScale={settings.canvasFontScale ?? 1}
              onToggleUiHold={() => setDmmUiHold((v) => !v)}
              onTareChange={setDmmTare}
              onShuntChange={(next: DmmShuntConfig) =>
                setSettings((s) => ({ ...s, dmmShunt: next }))
              }
              onClearHistory={() => {
                setDmmHistory([]);
                setDmmLatest(null);
              }}
              onExportCsv={handleExportDmmCsv}
              onStartLiveDmm={() => void handleEnterDmm()}
              onBackToScope={() => void handleBackToScope()}
              pipAvailable={pip.supported}
              onOpenPip={handleOpenPip}
            />
          )}
        </main>
      ) : (
        <main className="workspace">
          {pipActive ? (
            <div className="pip-placeholder">
              <p>Waveform view is open in a floating Picture-in-Picture window.</p>
              <button type="button" className="primary" onClick={handleReturnFromPip}>
                Return to main window
              </button>
            </div>
          ) : (
            <ScopeViewport {...scopeViewportProps} />
          )}

          {drawerOpen && !showFocusMode && (
            <div className="inspector-backdrop" aria-hidden="true" onClick={closeDrawer} />
          )}
          <MeasurementPanel
            open={inspectorOpen && !showFocusMode}
            drawer={narrow}
            onClose={closeDrawer}
            capture={measurementCapture}
            scale={resolvedScale}
            manualScale={settings.manualScale}
            plotMode={plotMode}
            xySwapAxes={xySwapAxes}
            xyData={xyData}
            fftConfig={fftConfig}
            fftResult={fftResult}
            useVisibleSlice={settings.useVisibleSlice}
            eresConfig={eresConfig}
            timeZeroMode={settings.timeZeroMode ?? "trigger"}
            theme={effectiveTheme}
            mathChannels={mathChannels}
            mathTraces={mathTraces}
            protocolConfig={protocolConfig}
            protocolResult={protocolResult}
            cursors={cursors}
            localCh1ShiftPx={activeLocalCh1ShiftPx}
            localCh2ShiftPx={activeLocalCh2ShiftPx}
            showBigReadouts={settings.showBigReadouts ?? true}
            onToggleBigReadouts={(showBigReadouts) =>
              setSettings((s) => ({ ...s, showBigReadouts }))
            }
            pinnedMetrics={settings.pinnedMetrics ?? DEFAULT_PINNED_METRICS}
            onTogglePinnedMetric={handleTogglePinnedMetric}
            onManualScaleChange={(manualScale) => setSettings((s) => ({ ...s, manualScale }))}
            onToggleXySwapAxes={() => setXySwapAxes((v) => !v)}
            onFftConfigChange={(fft) => setSettings((s) => ({ ...s, fft }))}
            onFocusFftFreq={handleFocusFftFreq}
            onExportFftCsv={handleExportFftCsv}
            onToggleVisibleSlice={(useVisibleSlice) =>
              setSettings((s) => ({ ...s, useVisibleSlice }))
            }
            onUpdateMathChannel={handleUpdateMathChannel}
            onAddMathChannel={handleAddMathChannel}
            onRemoveMathChannel={handleRemoveMathChannel}
            onProtocolConfigChange={(protocol) => setSettings((s) => ({ ...s, protocol }))}
            onFocusTimeRange={handleFocusTimeRange}
            onCursorsChange={setCursors}
          />
        </main>
      )}

      <GalleryStrip
        hidden={showFocusMode}
        theme={effectiveTheme}
        ch1Color={ch1Color}
        ch2Color={ch2Color}
        captures={captures}
        waveformCount={captures.filter((c) => c.kind !== "lcd-screenshot" && !c.timing && c.ch1 !== null).length}
        selectedId={activeCapture?.id ?? null}
        liveActive={livePreview !== null}
        canExportWaveform={Boolean(activeCapture && activeCapture.kind !== "lcd-screenshot")}
        canExportZwCap={Boolean(activeCapture && activeCapture.ch1 && !activeCapture.timing && activeCapture.kind !== "lcd-screenshot")}
        canExportAny={activeCapture !== null}
        rxBytes={rxBytes}
        statusText={
          pollMode === "fpga" && liveWaveformStatus?.acquisition === "waiting"
            ? "No new waveform · waiting for trigger"
            : pollMode === "fpga" && liveWaveformStatus?.acquisition === "starting"
              ? "Requesting live waveform…"
              : statusText
        }
        logOpen={logOpen}
        unreadFpgaDiagnostics={unreadFpgaDiagnostics}
        undoLabel={deletedUndo?.title ?? null}
        onSelect={(id) => {
          setReviewFrames(null);
          setLivePreview(null);
          setSelectedId(id);
        }}
        onDelete={handleDeleteCapture}
        onUndoDelete={handleUndoDelete}
        onPrevCapture={() => stepSavedCapture(-1)}
        onNextCapture={() => stepSavedCapture(1)}
        onOpenFiles={(files) => void handleOpenFiles(files)}
        defaultSaveFormat={settings.defaultSaveFormat ?? "zbs"}
        onDefaultSaveFormatChange={(defaultSaveFormat) => setSettings((s) => ({ ...s, defaultSaveFormat }))}
        onSaveCapture={handleSaveCapture}
        onSaveAllZwCap={handleSaveAllZwCap}
        onSavePng={() => void handleSavePng()}
        onCopyPng={() => void handleCopyPng()}
        onExportCsv={handleExportCsv}
        onToggleLog={() => toggleDiagnosticLog()}
        folderSupported={galleryFolderSupported}
        folderStatus={galleryFolderStatus}
        folderName={galleryFolderName}
        folderError={galleryFolderError}
        unsyncedLocalCount={captures.filter((c) => !c.folderFilename).length}
        onLinkFolder={() => void handleLinkGalleryFolder()}
        onReconnectFolder={() => void handleReconnectGalleryFolder()}
        onRefreshFolder={() => void handleRefreshGalleryFolder()}
        onPushLocalToFolder={() => void handlePushLocalToFolder()}
        onUnlinkFolder={() => void handleUnlinkGalleryFolder()}
        projects={allProjects}
        activeProject={settings.activeProject ?? null}
        onActiveProjectChange={handleActiveProjectChange}
        onCreateProject={handleCreateProject}
        onRenameCapture={handleRenameCapture}
        onMoveCapture={handleMoveCapture}
      />

      {logOpen && !showFocusMode && (
        <DiagnosticDrawer
          entries={logs}
          rxBytes={rxBytes}
          onClear={() => setLogs([])}
          onCopy={() => void handleCopyLog()}
          onClose={() => toggleDiagnosticLog(false)}
        />
      )}

      {connectionModalMode !== null && (
        <ConnectionModal
          mode={connectionModalMode}
          hostPlatform={hostPlatform}
          deviceFamily={openOscSession ? "openosc" : activeDeviceFamily}
          transportMode={activeTransportMode}
          defaultTransportMode={defaultTransportMode}
          webUsbAvailable={webUsbAvailable}
          webSerialAvailable={webSerialAvailable}
          connected={connected}
          busy={busy}
          canCmd={connected && !busy && pollMode === null && !dmmStreaming && !linkRef.current?.dmmBaudRestoreError}
          deviceLabel={deviceLabel}
          currentBaud={currentBaud}
          targetBaud={settings.targetBaud}
          autoBaudOnConnect={settings.autoBaudOnConnect ?? true}
          ackWindow={settings.ackWindow ?? 4}
          deviceVariant={settings.deviceVariant}
          hintMessage={connectionModalHint}
          onDeviceFamilyChange={handleDeviceFamilyChange}
          onTransportModeChange={handleTransportModeChange}
          onTargetBaudChange={(targetBaud) => setSettings((s) => ({ ...s, targetBaud }))}
          onToggleAutoBaud={(autoBaudOnConnect) =>
            setSettings((s) => ({ ...s, autoBaudOnConnect }))
          }
          onAckWindowChange={(ackWindow) => {
            linkRef.current?.setAckWindow(ackWindow);
            setSettings((s) => ({ ...s, ackWindow }));
          }}
          onVariantChange={(deviceVariant) => setSettings((s) => ({ ...s, deviceVariant }))}
          onConnectWithMode={(mode, family) => {
            handleDeviceFamilyChange(family);
            if (family !== "openosc") {
              handleTransportModeChange(mode);
            }
            setConnectionModalHint(null);
            void handleConnect(mode, family);
          }}
          onReconnectWithMode={(mode, family) => {
            handleDeviceFamilyChange(family);
            if (family !== "openosc") {
              handleTransportModeChange(mode);
            }
            setConnectionModalHint(null);
            void handleReconnect(mode, family);
          }}
          onDisconnect={() => {
            setConnectionModalHint(null);
            void disconnect();
          }}
          onHello={() => void handleHello()}
          onSwitchBaud={() => void handleSwitchBaud()}
          onAutoBaud={() => void handleAutoBaud()}
          onClose={() => {
            setConnectionModalHint(null);
            setConnectionModalMode(null);
          }}
        />
      )}

      {toolsTab !== null && (
        <ToolsModal
          tab={toolsTab}
          onTabChange={setToolsTab}
          openOscConnected={openOscSession !== null}
          connected={connected}
          busy={busy}
          arbBusy={flashingActive || dmmStreaming || (busy && pollMode !== "fpga")}
          currentBaud={currentBaud}
          transportMode={activeTransportMode}
          hostPlatform={hostPlatform}
          theme={effectiveTheme}
          previewFeaturesEnabled={previewFeaturesEnabled}
          ch1Color={ch1Color}
          ch2Color={ch2Color}
          supportsFlashBackup={supportsFlashBackup}
          supportsGenWave={supportsGenWave}
          activeCapture={activeCapture}
          useVisibleSlice={settings.useVisibleSlice}
          cursorXRange={
            cursors.xEnabled
              ? { start: Math.min(cursors.x1, cursors.x2), end: Math.max(cursors.x1, cursors.x2) }
              : null
          }
          genWaveStatus={genWaveStatus}
          genWaveBusy={genWaveBusy}
          genWaveProgress={genWaveProgress}
          genWaveError={genWaveError}
          flashProgress={flashProgress}
          flashBackup={flashBackup}
          flashError={flashError}
          galleryProgress={galleryProgress}
          galleryResult={galleryResult}
          galleryError={galleryError}
          galleryExporting={galleryExporting}
          firmwareState={firmwareState}
          firmwareFile={firmware.fileSelection}
          onSelectFirmwareEntry={(name) => {
            setFlsFlashProgress(null);
            setFlsFlashError(null);
            void firmware.selectEntry(name);
          }}
          firmwareConnection={firmwareConnectionRef.current}
          firmwareTransportBlock={firmwareTransportBlock}
          legacySlotStatus={overlapsSlot && typeof legacySlot === "string" ? legacySlot : null}
          downloadLegacySlot={overlapsSlot && legacySlot instanceof Uint8Array ? () =>
            downloadBlob(new Blob([new Uint8Array(legacySlot)], { type: "application/octet-stream" }),
              `fpga_legacy_slot_0_${timestampSlug()}.zwdump`) : undefined}
          firmwareBaudRestoreFailed={!!linkRef.current?.dmmBaudRestoreError}
          onRetryFirmwareBaudRestore={() => void handleRetryFirmwareBaudRestore()}
          suspended={connectionModalMode !== null}
          onConnectFirmware={handleRequestConnect}
          onChangeFirmwareConnection={() => {
            setConnectionModalHint(null);
            setConnectionModalMode("settings");
          }}
          onInspectPatchBase={(file, release) => {
            setFlsFlashProgress(null);
            setFlsFlashError(null);
            void firmware.inspectBase(file, release);
          }}
          onClearFirmware={() => {
            firmware.clear();
            setFlsFlashProgress(null);
            setFlsFlashError(null);
          }}
          onRetryPreparation={() => {
            setFlsFlashProgress(null);
            setFlsFlashError(null);
            void firmware.retryPreparation();
          }}
          onCancelPreparation={() => firmware.cancelPreparation()}
          flsFlashProgress={flsFlashProgress}
          flsFlashError={flsFlashError}
          flashingActive={flashingActive}
          onClose={() => setToolsTab(null)}
          onQueryGenWaveStatus={() => void handleQueryGenWaveStatus()}
          onUploadGenWave={(samples, opts) => void handleUploadGenWave(samples, opts)}
          onSetGenWaveOutput={(enabled) => void handleSetGenWaveOutput(enabled)}
          onRestoreBuiltinGenWave={() => void handleRestoreBuiltinGenWave()}
          onDownloadArbWaveBin={(samples) => {
            downloadBlob(
              new Blob([new Uint8Array(samples)], { type: "application/octet-stream" }),
              `zeebench_arb_${timestampSlug()}.bin`,
            );
            appendLog("Exported 256-byte arbitrary waveform (.bin).", "ok");
          }}
          onDownloadArbWaveCsv={(csv) => {
            downloadBlob(
              new Blob([csv], { type: "text/csv;charset=utf-8" }),
              `zeebench_arb_${timestampSlug()}.csv`,
            );
            appendLog("Exported 256-sample arbitrary waveform (.csv).", "ok");
          }}
          onStartGalleryRead={() => void handleStartGalleryRead()}
          onInspectOfflineGallery={(file) => void handleInspectOfflineGallery(file)}
          onOpenGallerySlot={handleOpenGallerySlot}
          onImportGallerySlots={handleImportGallerySlots}
          onSaveGallerySlotPng={(slot) => void handleSaveGallerySlotPng(slot)}
          onSaveGallerySlotZwDump={handleSaveGallerySlotZwDump}
          onSaveGallerySlotsPngZip={(slots) => void handleSaveGallerySlotsPngZip(slots)}
          onSaveGallerySlotsZwCap={handleSaveGallerySlotsZwCap}
          onStartFlashBackup={() => void handleStartFlashBackup()}
          onInspectOfflineFlash={(file) => void handleInspectOfflineFlash(file)}
          onDownloadFlashBin={() => {
            if (!flashBackup) return;
            downloadBlob(
              new Blob([new Uint8Array(flashBackup.dump.payload)], {
                type: "application/octet-stream",
              }),
              `Zeeweii_Backup_${timestampSlug()}.bin`,
            );
          }}
          onDownloadFlashContainer={() => {
            if (!flashBackup) return;
            downloadBlob(
              new Blob([new Uint8Array(flashBackup.rawContainer)], {
                type: "application/octet-stream",
              }),
              `Zeeweii_Backup_${timestampSlug()}.zwflsh`,
            );
          }}
          onDownloadFlashManifest={() => {
            if (!flashBackup) return;
            downloadBlob(
              new Blob([JSON.stringify(flashBackup.manifest, null, 2) + "\n"], {
                type: "application/json",
              }),
              `Zeeweii_Backup_${timestampSlug()}.manifest.json`,
            );
          }}
          onInspectFlsFile={(file) => void handleInspectFlsFile(file)}
          onStartFirmwareFlash={(baud, resetPulse, confirmation) =>
            void handleStartFirmwareFlash(baud, resetPulse, confirmation)
          }
          onCancelFirmwareFlash={handleCancelFirmwareFlash}
          onLoadPhosphorDemo={handleLoadPhosphorDemo}
          onLoadSincDemo={handleLoadSincDemo}
          onLoadXyDemo={handleLoadXyDemo}
          onLoadUartDemo={handleLoadUartDemo}
          onLoadI2cDemo={handleLoadI2cDemo}
          onLoadOneWireDemo={() => loadSerialBusDemo(createOneWireDemoCapture(), {
            protocol: "onewire", oneWireDs18b20: true,
          })}
          onLoadLedDemo={() => loadSerialBusDemo(createAddressableLedDemoCapture(), {
            protocol: "ws2812", ledColorOrder: "GRB",
          })}
          onLoadModbusDemo={() => loadSerialBusDemo(createModbusDemoCapture(), {
            protocol: "modbus", modbusDifferential: true, modbusIdleHigh: true,
            modbusAutoBaud: false, modbusBaud: 19200, modbusFraming: "8E1",
          })}
          onLoadFftDemo={handleLoadFftDemo}
        />
      )}

      {legalTab !== null && (
        <LegalModal
          initialTab={legalTab}
          savedCaptureCount={captures.length}
          onClose={() => setLegalTab(null)}
          onClearLocalData={handleClearLocalData}
        />
      )}

      {shortcutsModalOpen && (
        <ShortcutsModal
          config={shortcutsConfig}
          onChange={(shortcuts) => setSettings((s) => ({ ...s, shortcuts }))}
          onClose={() => setShortcutsModalOpen(false)}
        />
      )}

      {whatsNewOpen && (
        <WhatsNewModal
          enabledDevices={enabledReleaseDevices}
          available={availableReleases}
          relevant={relevantReleases}
          seen={seenFeatureIds}
          onToggleDevice={toggleWhatsNewDevice}
          onSeen={markFeaturesSeen}
          onClose={() => setWhatsNewOpen(false)}
        />
      )}

      <UiTour
        open={tourOpen}
        previewFeaturesEnabled={previewFeaturesEnabled}
        hasCapture={activeCapture !== null}
        onClose={() => setTourOpen(false)}
        onLoadDemoTrace={handleLoadPhosphorDemo}
      />

      <HelpModeOverlay active={helpMode} onExit={() => setHelpMode(false)} />
    </div>
    {pip.pipContainer &&
      createPortal(
        <PipWindowContent
          panes={pipPanes}
          onTogglePane={handleTogglePipPane}
          onReturnToMain={handleReturnFromPip}
          canLive={canFocusLive}
          liveActive={pollMode !== null}
          liveLabel={focusLiveLabel}
          liveStatus={
            pollMode === "fpga" && liveWaveformStatus ? (
              <>
                {LIVE_ACQUISITION_LABELS[liveWaveformStatus.acquisition]}
                {liveWaveformStatus.fps !== null && ` · ${liveWaveformStatus.fps.toFixed(1)} FPS`}
              </>
            ) : null
          }
          onToggleLive={() => void handleTogglePoll(focusLiveMode)}
          canCaptureOrFreeze={canFocusCapture || canFocusFreeze}
          captureLabel={canFocusFreeze ? "Freeze" : "Capture"}
          onCaptureOrFreeze={() =>
            void (canFocusFreeze ? handleFreezeLive() : handleCaptureFpga())
          }
          canResetZoom={canResetPipZoom}
          onResetZoom={handleResetPipZoom}
          waveformSlot={pipPanes.showWave ? <ScopeViewport {...scopeViewportProps} pipMode /> : null}
          metricsSlot={
            displayCapture ? (
              <PinnedMetricsBar
                capture={measurementCapture ?? displayCapture}
                scale={resolvedScale}
                plotMode={plotMode}
                xyData={xyData}
                fftResult={fftResult}
                showCh1={showCh1}
                showCh2={showCh2}
                useVisibleSlice={settings.useVisibleSlice}
                eresConfig={eresConfig}
                theme={effectiveTheme}
                mathTraces={mathTraces}
                cursors={cursors}
                pinnedMetrics={settings.pinnedMetrics ?? DEFAULT_PINNED_METRICS}
                onToggleMetric={handleTogglePinnedMetric}
              />
            ) : null
          }
          connected={connected}
          dmmStreaming={dmmStreaming}
          dmmEnabledOnScope={miniDmmEnabledOnScope}
          dmmValid={miniDmmValid}
          dmmFullscreenOnScope={miniDmmFullscreenOnScope}
          dmmLatest={dmmLatest}
          dmmHistory={dmmHistory}
          dmmUiHold={dmmUiHold}
          dmmTare={dmmTare}
          dmmShunt={dmmShunt}
          onToggleDmmHold={() => setDmmUiHold((v) => !v)}
          onDmmTareChange={setDmmTare}
        />,
        pip.pipContainer,
      )}
    </>
  );
}
