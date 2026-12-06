import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createFftDemoCapture,
  createI2cDemoCapture,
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
  captureFromZwShot,
  capturesToZwCapRecords,
  exportCaptureCsv,
  resolveCaptureScale,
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
import { detectAndParse } from "./parsers/detect.ts";
import {
  FS9922_BAUD_RATE,
  exportDmmCsv,
  looksLikeLowBaudDmmBurst,
  type DmmReading,
} from "./parsers/fs9922.ts";
import {
  isFlsContainer,
  validateFlsFirmware,
  type FlsValidationReport,
} from "./parsers/fls.ts";
import {
  GALLERY_REGION_ADDR,
  GALLERY_REGION_LEN,
  extractGallerySlotsFromBytes,
  extractGallerySlotsFromZwFlash,
  gallerySlotFilename,
  type FlashGalleryResult,
  type FlashGallerySlot,
} from "./parsers/flash-gallery.ts";
import { buildZipArchive } from "./parsers/zip.ts";
import { serializeZwCap } from "./parsers/zwcap.ts";
import { parseZwDump } from "./parsers/zwdump.ts";
import { buildPersistManifest, parseZwFlash } from "./parsers/zwflsh.ts";
import { parseZwShot } from "./parsers/zwshot.ts";
import { UNIT_VIEW, type PlotView } from "./plot/decimate.ts";
import { renderCapturePngBlob, type CursorState } from "./plot/scope-canvas.ts";
import { toHex } from "./protocol/bytes.ts";
import { playCaptureBeep } from "./storage/audio.ts";
import {
  DEFAULT_SETTINGS,
  clearAllCapturesFromDb,
  clearSavedSettings,
  deleteCaptureFromDb,
  loadCapturesFromDb,
  loadSettings,
  saveCaptureToDb,
  saveSettings,
  type AppSettings,
  type ThemeMode,
} from "./storage/db.ts";
import { Ch340WebUsbTransport, isWebUsbSupported } from "./transport/ch340.ts";
import {
  flashW806AppImage,
  type FlashProgress,
} from "./transport/w806-flasher.ts";
import { ZeeTweakLink } from "./transport/zeetweak-link.ts";
import { ConnectionBar, type PollMode } from "./ui/ConnectionBar.tsx";
import { DiagnosticDrawer, type LogEntry } from "./ui/DiagnosticDrawer.tsx";
import { DmmView } from "./ui/DmmView.tsx";
import { GalleryStrip } from "./ui/GalleryStrip.tsx";
import { LegalModal, type LegalTab } from "./ui/LegalModal.tsx";
import { MeasurementPanel } from "./ui/MeasurementPanel.tsx";
import { ScopeViewport } from "./ui/ScopeViewport.tsx";
import {
  ToolsModal,
  type FlashBackupState,
  type ToolsTab,
} from "./ui/ToolsModal.tsx";
import { UiTour } from "./ui/UiTour.tsx";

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

function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [captures, setCaptures] = useState<CaptureItem[]>([]);
  const [capturesLoaded, setCapturesLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [livePreview, setLivePreview] = useState<CaptureItem | null>(null);
  const [deletedUndo, setDeletedUndo] = useState<CaptureItem | null>(null);

  // Connection state
  const webUsbAvailable = useMemo(() => isWebUsbSupported(), []);
  const transportRef = useRef<Ch340WebUsbTransport | null>(null);
  const linkRef = useRef<ZeeTweakLink | null>(null);
  const pollActiveRef = useRef<PollMode>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const [deviceLabel, setDeviceLabel] = useState("—");
  const [currentBaud, setCurrentBaud] = useState(115200);
  const [pollMode, setPollMode] = useState<PollMode>(null);
  const [liveFps, setLiveFps] = useState<number | null>(null);

  // Multimeter (FS9922 @ 2400 baud) state
  const [dmmViewOpen, setDmmViewOpen] = useState(false);
  const [dmmStreaming, setDmmStreaming] = useState(false);
  const [dmmProbing, setDmmProbing] = useState(false);
  const [dmmLatest, setDmmLatest] = useState<DmmReading | null>(null);
  const [dmmHistory, setDmmHistory] = useState<DmmReading[]>([]);
  const [dmmUiHold, setDmmUiHold] = useState(false);
  const [dmmTare, setDmmTare] = useState<DmmTareState>(DEFAULT_DMM_TARE_STATE);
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
  const [showWinUsbHelp, setShowWinUsbHelp] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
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

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent): void => setSystemLight(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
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
  const [toolsTab, setToolsTab] = useState<ToolsTab | null>(null);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const [supportsFlashBackup, setSupportsFlashBackup] = useState<boolean | null>(null);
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
  const [flsReport, setFlsReport] = useState<FlsValidationReport | null>(null);
  const [flsFlashProgress, setFlsFlashProgress] = useState<FlashProgress | null>(null);
  const [flsFlashError, setFlsFlashError] = useState<string | null>(null);
  const [flashingActive, setFlashingActive] = useState(false);
  const flashAbortRef = useRef<AbortController | null>(null);
  const initLoggedRef = useRef(false);

  // Display / cursor / zoom state (view tied to capture id)
  const [plotMode, setPlotMode] = useState<PlotMode>("yt");
  const [xySwapAxes, setXySwapAxes] = useState(false);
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
  const appendLog = useCallback((message: string, level: LogEntry["level"] = "info") => {
    const time = new Date().toTimeString().slice(0, 8);
    const id = logIdRef.current++;
    setLogs((prev) => [...prev.slice(-399), { id, time, level, message }]);
  }, []);

  // Persist settings
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Hydrate captures from IndexedDB on mount
  useEffect(() => {
    let active = true;
    void loadCapturesFromDb().then((loaded) => {
      if (!active) return;
      if (loaded.length > 0) {
        setCaptures(loaded);
        const last = loaded[loaded.length - 1];
        if (last) setSelectedId(last.id);
      }
      setCapturesLoaded(true);
    });
    if (!initLoggedRef.current) {
      initLoggedRef.current = true;
      appendLog(
        webUsbAvailable
          ? "Ready. Connect via WebUSB (CH340 + WinUSB on Windows) or drop capture files."
          : "WebUSB unavailable in this browser. Offline viewing and export are fully enabled.",
        webUsbAvailable ? "ok" : "warn",
      );
    }
    return () => {
      active = false;
    };
  }, [appendLog, webUsbAvailable]);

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
      pollActiveRef.current = null;
      linkRef.current?.dispose();
      void transportRef.current?.close();
    };
  }, []);

  const activeCapture = useMemo(() => {
    if (livePreview) return livePreview;
    return captures.find((c) => c.id === selectedId) ?? captures[captures.length - 1] ?? null;
  }, [livePreview, captures, selectedId]);

  const activeView =
    activeCapture && viewState.captureId === activeCapture.id ? viewState.view : UNIT_VIEW;
  const activeXyView =
    activeCapture && xyViewState.captureId === activeCapture.id ? xyViewState.view : UNIT_VIEW;
  const activeFftView =
    activeCapture && fftViewState.captureId === activeCapture.id ? fftViewState.view : UNIT_VIEW;

  const resolvedScale = useMemo(
    () => resolveCaptureScale(activeCapture, settings.manualScale),
    [activeCapture, settings.manualScale],
  );

  const xyData = useMemo(
    () =>
      plotMode === "xy"
        ? extractXyData(activeCapture, resolvedScale, settings.useVisibleSlice, xySwapAxes)
        : null,
    [plotMode, activeCapture, resolvedScale, settings.useVisibleSlice, xySwapAxes],
  );

  const fftResult = useMemo(
    () =>
      plotMode === "fft"
        ? computeCaptureFft(
            activeCapture,
            resolvedScale,
            fftConfig,
            settings.useVisibleSlice,
            showCh1,
            showCh2,
          )
        : null,
    [plotMode, activeCapture, resolvedScale, fftConfig, settings.useVisibleSlice, showCh1, showCh2],
  );

  const mathTraces = useMemo(
    () => computeMathTraces(activeCapture, resolvedScale, mathChannels, settings.useVisibleSlice),
    [activeCapture, resolvedScale, mathChannels, settings.useVisibleSlice],
  );

  const protocolResult = useMemo(
    () =>
      plotMode === "yt"
        ? decodeCaptureProtocol(
            activeCapture,
            resolvedScale,
            protocolConfig,
            settings.useVisibleSlice,
          )
        : null,
    [plotMode, activeCapture, resolvedScale, protocolConfig, settings.useVisibleSlice],
  );

  const handleFocusFftFreq = useCallback(
    (freqHz: number) => {
      if (!activeCapture || !fftResult) return;
      const centerU = fftFreqToUnitX(freqHz, fftResult);
      const targetSpan = fftConfig.freqScale === "log" ? 0.2 : 0.14;
      const lo = Math.max(0, Math.min(1 - targetSpan, centerU - targetSpan / 2));
      const hi = Math.min(1, lo + targetSpan);
      setPlotMode("fft");
      setFftViewState({
        captureId: activeCapture.id,
        view: { x: { lo, hi }, y: activeFftView.y },
      });
    },
    [activeCapture, fftResult, fftConfig.freqScale, activeFftView.y],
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
      setViewState({
        captureId: activeCapture.id,
        view: { x: { lo, hi }, y: activeView.y },
      });
    },
    [activeCapture, activeView.y],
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

  const addCapture = useCallback(
    (item: CaptureItem, beep = false) => {
      setLivePreview(null);
      setCaptures((prev) => [...prev, item]);
      setSelectedId(item.id);
      void saveCaptureToDb(item);
      if (beep && settingsRef.current.beepOnCapture) {
        playCaptureBeep();
      }
    },
    [],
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
        setSupportsFlashBackup(sync.info.supportsFlashBackup);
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
  }, [appendLog]);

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

  const probeForAutoDmm = useCallback(async () => {
    const link = linkRef.current;
    if (
      !link ||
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
    } finally {
      dmmProbeInFlightRef.current = false;
      setDmmProbing(false);
    }
  }, [appendLog, handleDmmReading]);

  // Passive push handler (2048 B Gallery screenshot or stock ASCII dump)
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
    clearDmmSilenceTimer();
    pollActiveRef.current = null;
    dmmHasPacketInSessionRef.current = false;
    setPollMode(null);
    setLiveFps(null);
    setDmmStreaming(false);
    setDmmProbing(false);
    linkRef.current?.dispose();
    linkRef.current = null;
    const t = transportRef.current;
    transportRef.current = null;
    if (t) {
      await t.close();
    }
    setConnected(false);
    setDeviceLabel("—");
    setSupportsFlashBackup(null);
    setStatusText("Disconnected");
    appendLog("Disconnected.", "dim");
  }, [appendLog, clearDmmSilenceTimer]);

  const attachDevice = useCallback(
    async (dev: USBDevice) => {
      const t0 = performance.now();
      const { transport, divisor } = await Ch340WebUsbTransport.open(dev, {
        initialBaud: settingsRef.current.initialBaud,
        sendModemOff: true,
        onError: (err) => appendLog(`USB read error: ${err.message}`, "err"),
      });

      transport.onDisconnect((reason) => {
        if (reason) appendLog(reason, "warn");
        clearDmmSilenceTimer();
        pollActiveRef.current = null;
        dmmHasPacketInSessionRef.current = false;
        setPollMode(null);
        setLiveFps(null);
        setDmmStreaming(false);
        setDmmProbing(false);
        linkRef.current?.dispose();
        linkRef.current = null;
        transportRef.current = null;
        setConnected(false);
        setDeviceLabel("—");
        setStatusText("Disconnected");
      });

      const link = new ZeeTweakLink(transport, {
        onPassiveData: handlePassivePayload,
        onDmmReading: handleDmmReading,
        onSuspectedDmmStream: () => void probeForAutoDmm(),
        onRxBytes: handleRxBytes,
        onLog: (msg, level) => appendLog(msg, level),
      });

      transportRef.current = transport;
      linkRef.current = link;
      setConnected(true);
      setDeviceLabel(transport.deviceLabel);
      setCurrentBaud(transport.baudRate);
      setStatusText("Auto-detecting scope baud...");

      const dt = (performance.now() - t0).toFixed(1);
      appendLog(
        `WebUSB connected in ${dt} ms! ${transport.deviceLabel}, chipVer=[${transport.chipVersion}], reg 0x1312=0x${divisor.val.toString(16).padStart(4, "0")}`,
        "ok",
      );

      if ((settingsRef.current.autoBaudOnConnect ?? true) === false) {
        setStatusText(`Connected (${transport.deviceLabel}) @ ${transport.baudRate}`);
        return;
      }

      // Auto-detect current scope baud and upgrade to preferred targetBaud on ZeeTweak 5.x
      const target = settingsRef.current.targetBaud;
      const sync = await link.syncAndUpgradeBaud(target, (rate) => {
        setCurrentBaud(rate);
        setStatusText(`Auto-baud probing ${rate >= 1_000_000 ? `${rate / 1_000_000}M` : rate}...`);
      });
      setCurrentBaud(sync.baud);
      if (sync.detected && sync.info) {
        setSupportsFlashBackup(sync.info.supportsFlashBackup);
        const baudStr = sync.baud >= 1_000_000 ? `${sync.baud / 1_000_000}M` : `${sync.baud}`;
        setStatusText(`Ready · ZeeTweak v${sync.info.version} @ ${baudStr}`);
        appendLog(
          `Auto-baud ready at ${baudStr} baud (proto v${sync.info.version}, caps=0x${sync.info.caps.toString(16)}, flash backup: ${sync.info.supportsFlashBackup ? "YES" : "no"}).`,
          "ok",
        );
      } else {
        // Check if the scope is already in fullscreen DMM mode (FS9922 @ 2400 baud)
        setStatusText("Checking for fullscreen DMM @ 2400 baud...");
        const dmmProbe = await link.probeDmmStream(850);
        if (dmmProbe.detected && dmmProbe.firstReading) {
          setSupportsFlashBackup(null);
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
        setSupportsFlashBackup(null);
        setStatusText(`Connected @ 115200 (passive / stock mode)`);
        appendLog(
          "No ZeeTweak 5.x HELLO or FS9922 DMM stream — staying at 115200 baud for stock/Gallery passive capture.",
          "info",
        );
      }
    },
    [
      appendLog,
      clearDmmSilenceTimer,
      handleDmmReading,
      handlePassivePayload,
      handleRxBytes,
      probeForAutoDmm,
    ],
  );

  const handleConnect = async (): Promise<void> => {
    setBusy(true);
    try {
      const dev = await Ch340WebUsbTransport.requestDevice(true);
      await attachDevice(dev);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`WebUSB connect failed: ${msg}`, "err");
      if (/claim|access|denied|protected/i.test(msg)) {
        setShowWinUsbHelp(true);
        appendLog(
          "Hint: On Windows, use Zadig (Options -> List All Devices -> USB Serial 1A86:7523 -> WinUSB).",
          "warn",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReconnect = async (): Promise<void> => {
    setBusy(true);
    try {
      const known = await Ch340WebUsbTransport.getKnownDevices();
      if (known.length === 0) {
        appendLog("No remembered USB device. Click 'Select & Connect USB' first.", "warn");
        return;
      }
      const first = known[0];
      if (first) await attachDevice(first);
    } catch (err) {
      appendLog(`Reconnect failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleHello = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    try {
      const t0 = performance.now();
      const info = await link.hello(3);
      setSupportsFlashBackup(info.supportsFlashBackup);
      const dt = (performance.now() - t0).toFixed(1);
      setStatusText(`ZeeTweak proto v${info.version} (${dt} ms)`);
      appendLog(
        `HELLO -> INFO OK in ${dt} ms: proto v${info.version}, maxCtrl=${info.maxControl}, maxData=${info.maxData}, caps=0x${info.caps.toString(16)} (flash backup: ${info.supportsFlashBackup ? "YES" : "no"})`,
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
      setSupportsFlashBackup(res.info.supportsFlashBackup);
      setStatusText(`Detected scope at ${res.baud} baud`);
      appendLog(
        `Detected ZeeTweak scope at ${res.baud} baud (proto v${res.info.version}, caps=0x${res.info.caps.toString(16)}).`,
        "ok",
      );
    } catch (err) {
      appendLog(`Auto-baud failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const runLcdCapture = useCallback(
    async (live: boolean): Promise<void> => {
      const link = linkRef.current;
      if (!link) return;
      const res = await link.captureLcdScreenshot();
      const image = parseZwShot(res.data);
      const item = captureFromZwShot(image, res.data);
      const kbps = (res.data.length / 1024 / (res.elapsedMs / 1000)).toFixed(1);
      setStatusText(
        `LCD ${image.width}×${image.height} (${image.mode.toUpperCase()} ${res.data.length} B) in ${res.elapsedMs.toFixed(0)} ms (${kbps} KB/s)`,
      );
      if (live) {
        setLivePreview(item);
      } else {
        addCapture(item, true);
        appendLog(
          `LCD screenshot OK: ${res.data.length} B in ${res.frames} frames (${res.crcRetries} CRC retries), ${res.elapsedMs.toFixed(0)} ms.`,
          "ok",
        );
      }
    },
    [addCapture, appendLog],
  );

  const runFpgaCapture = useCallback(
    async (live: boolean): Promise<void> => {
      const link = linkRef.current;
      if (!link) return;
      const res = await link.captureFpgaWaveform();
      const dump = parseZwDump(res.data);
      if (dump.busy) {
        setStatusText("Scope reports BUSY (waiting for trigger)");
        if (!live) appendLog("FPGA capture: scope reported BUSY.", "warn");
        return;
      }
      const item = captureFromZwDump(dump, res.data);
      setStatusText(
        `FPGA CH1=${dump.rawCh1.length}${dump.rawCh2 ? ` CH2=${dump.rawCh2.length}` : ""} (${dump.scopeState.timebaseLabel}/div) in ${res.elapsedMs.toFixed(0)} ms`,
      );
      if (live) {
        setLivePreview(item);
      } else {
        addCapture(item, true);
        appendLog(
          `FPGA capture OK: ${res.data.length} B in ${res.frames} frames (${res.crcRetries} CRC retries), ${res.elapsedMs.toFixed(0)} ms.`,
          "ok",
        );
      }
    },
    [addCapture, appendLog],
  );

  const handleCaptureLcd = async (): Promise<void> => {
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
    setBusy(true);
    try {
      await runFpgaCapture(false);
    } catch (err) {
      appendLog(`FPGA capture failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePoll = async (mode: "lcd" | "fpga"): Promise<void> => {
    if (pollActiveRef.current === mode) {
      pollActiveRef.current = null;
      setPollMode(null);
      return;
    }
    pollActiveRef.current = mode;
    setPollMode(mode);
    setBusy(true);
    setLiveFps(null);
    appendLog(`Started live ${mode.toUpperCase()} polling at ${currentBaud} baud...`, "info");

    let count = 0;
    const tStart = performance.now();
    try {
      while (pollActiveRef.current === mode && linkRef.current) {
        if (mode === "lcd") await runLcdCapture(true);
        else await runFpgaCapture(true);
        count++;
        const elapsedS = (performance.now() - tStart) / 1000;
        if (elapsedS > 0) setLiveFps(count / elapsedS);
      }
    } catch (err) {
      appendLog(
        `Live ${mode.toUpperCase()} poll stopped: ${err instanceof Error ? err.message : String(err)}`,
        "err",
      );
    } finally {
      const secs = ((performance.now() - tStart) / 1000).toFixed(1);
      appendLog(`Stopped live ${mode.toUpperCase()} poll (${count} frames in ${secs} s).`, "dim");
      pollActiveRef.current = null;
      setPollMode(null);
      setLiveFps(null);
      setBusy(false);
    }
  };

  const handleEnterDmm = async (): Promise<void> => {
    pollActiveRef.current = null;
    setPollMode(null);
    setLiveFps(null);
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
        setSupportsFlashBackup(sync.info.supportsFlashBackup);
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
    if (dmmViewOpen) {
      void handleBackToScope();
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

  const handleFreezeLive = (): void => {
    if (!livePreview) return;
    addCapture({ ...livePreview, createdAt: new Date().toISOString() }, false);
    appendLog(`Saved live ${livePreview.title} into gallery.`, "ok");
  };

  const handleOpenFiles = async (files: FileList): Promise<void> => {
    let added = 0;
    for (const file of Array.from(files)) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isFlsContainer(bytes) || file.name.toLowerCase().endsWith(".fls")) {
          const report = await validateFlsFirmware(bytes, file.name);
          setFlsReport(report);
          setFlsFlashError(null);
          setFlsFlashProgress(null);
          setToolsTab("firmware");
          appendLog(
            `Validated .fls firmware ${file.name}: ${report.safeToFlash ? "SAFE" : `REFUSED (${report.errors.join("; ")})`}`,
            report.safeToFlash ? "ok" : "warn",
          );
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
        appendLog(
          `Failed to open ${file.name}: ${err instanceof Error ? err.message : String(err)}`,
          "err",
        );
      }
    }
    if (added > 0) setStatusText(`Imported ${added} capture(s)`);
  };

  const handleDeleteCapture = (id: string): void => {
    const target = captures.find((c) => c.id === id) ?? null;
    if (!target) return;
    setCaptures((prev) => prev.filter((c) => c.id !== id));
    if (selectedId === id) setSelectedId(null);
    setDeletedUndo(target);
    void deleteCaptureFromDb(id);
  };

  const handleUndoDelete = (): void => {
    if (!deletedUndo) return;
    addCapture(deletedUndo, false);
    setDeletedUndo(null);
  };

  const handleSaveZwCap = (): void => {
    if (!activeCapture || activeCapture.kind === "lcd-screenshot") {
      appendLog("Select a waveform capture to export to .zwcap (LCD images export as PNG).", "warn");
      return;
    }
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
    if (!activeCapture) throw new Error("No active capture");
    return renderCapturePngBlob(activeCapture, {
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
      viewMode: settings.viewMode,
      envelopeStyle: settings.envelopeStyle ?? "band",
      showCh1,
      showCh2,
      showScales: settings.showScales,
      showDeviceX,
      showDeviceY,
      useVisibleSlice: settings.useVisibleSlice,
      cursors,
      theme: effectiveTheme,
      ch1Color,
      ch2Color,
      mathTraces,
      protocolResult,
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
    if (!activeCapture || activeCapture.kind === "lcd-screenshot") return;
    const fullMath = computeMathTraces(activeCapture, resolvedScale, mathChannels, false);
    const csv = exportCaptureCsv(activeCapture, resolvedScale, fullMath);
    if (!csv) return;
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `zeebench_${timestampSlug()}.csv`);
    appendLog(
      fullMath.length > 0
        ? `Exported calibrated CSV (with ${fullMath.length} Math trace(s): ${fullMath.map((m) => m.name).join(", ")}).`
        : "Exported calibrated CSV.",
      "ok",
    );
  };

  const handleStartFlashBackup = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    setFlashError(null);
    setFlashProgress({ received: 0, total: 430_080 });
    try {
      const info = await link.hello(2);
      setSupportsFlashBackup(info.supportsFlashBackup);
      if (!info.supportsFlashBackup) {
        const msg = `Firmware does not advertise CAP_FLASH (caps=0x${info.caps.toString(16)}).`;
        setFlashError(msg);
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
    setGalleryProgress({ received: 0, total: GALLERY_REGION_LEN });
    try {
      const info = await link.hello(2);
      setSupportsFlashBackup(info.supportsFlashBackup);
      if (!info.supportsFlashBackup) {
        const msg = `Firmware does not advertise CAP_FLASH (caps=0x${info.caps.toString(16)}).`;
        setGalleryError(msg);
        appendLog(msg, "warn");
        return;
      }
      let lastProgressUi = 0;
      const res = await link.readPersistFlash(
        GALLERY_REGION_ADDR,
        GALLERY_REGION_LEN,
        (received, total) => {
          const now = performance.now();
          if (received >= total || now - lastProgressUi >= 80) {
            lastProgressUi = now;
            setGalleryProgress({ received, total });
          }
        },
      );
      const dump = parseZwFlash(res.data);
      const result = extractGallerySlotsFromZwFlash(
        dump,
        "USB Scope Flash",
        settings.deviceVariant,
        res.elapsedMs,
      );
      setGalleryResult(result);
      setStatusText(
        `Scope Gallery: found ${result.slots.length} image(s) in ${(res.elapsedMs / 1000).toFixed(2)} s`,
      );
      appendLog(
        `Bulk Scope Gallery read OK: ${result.slots.length} occupied slot(s) across ${result.slotsScanned} slots (${res.frames} frames, ${res.crcRetries} CRC retries, ${(res.elapsedMs / 1000).toFixed(2)} s).`,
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
    const created = slots.map((slot) => ({
      ...slot.capture,
      id:
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${slot.capture.id}_${Date.now()}_${slot.slotIndex}`,
    }));
    setLivePreview(null);
    setCaptures((prev) => [...prev, ...created]);
    const first = created[0];
    if (first) setSelectedId(first.id);
    for (const item of created) {
      void saveCaptureToDb(item);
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
      viewMode: settings.viewMode,
      envelopeStyle: settings.envelopeStyle ?? "band",
      showCh1: true,
      showCh2: Boolean(slot.capture.ch2),
      showScales: true,
      showDeviceX: Boolean(slot.capture.scopeState?.cursorsXEnable),
      showDeviceY: Boolean(slot.capture.scopeState?.cursorsYEnable),
      useVisibleSlice: false,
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

  const handleInspectFlsFile = async (file: File): Promise<void> => {
    setFlsFlashError(null);
    setFlsFlashProgress(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const report = await validateFlsFirmware(bytes, file.name);
      setFlsReport(report);
      appendLog(
        `Validated ${file.name}: ${report.records.length} record(s), ${report.safeToFlash ? "SAFE TO FLASH" : `REFUSED (${report.errors.join("; ")})`}`,
        report.safeToFlash ? "ok" : "warn",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFlsFlashError(msg);
      appendLog(`Failed reading ${file.name}: ${msg}`, "err");
    }
  };

  const handleStartFirmwareFlash = async (
    targetBaud: number,
    autoResetPulse: boolean,
  ): Promise<void> => {
    const transport = transportRef.current;
    if (!transport || !flsReport?.safeToFlash) return;

    const ac = new AbortController();
    flashAbortRef.current = ac;
    setBusy(true);
    setFlashingActive(true);
    setFlsFlashError(null);
    setFlsFlashProgress(null);

    // Temporarily detach ZeeTweakLink so passive push parser ignores bootloader bytes
    linkRef.current?.dispose();
    linkRef.current = null;

    try {
      const res = await flashW806AppImage(transport, flsReport, {
        targetBaud,
        autoResetPulse,
        signal: ac.signal,
        onProgress: (p) => {
          setFlsFlashProgress(p);
          setCurrentBaud(p.baud);
        },
        onLog: (msg, level) => appendLog(msg, level),
      });
      setStatusText(
        `Flashed ${flsReport.fileName} (${res.blocksSent} blocks in ${(res.elapsedMs / 1000).toFixed(1)} s)`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFlsFlashError(msg);
      appendLog(`Firmware flash error: ${msg}`, "err");
    } finally {
      flashAbortRef.current = null;
      setFlashingActive(false);
      setBusy(false);
      // Re-attach ZeeTweakLink if transport is still open
      if (transport.isConnected) {
        linkRef.current = new ZeeTweakLink(transport, {
          onPassiveData: handlePassivePayload,
          onDmmReading: handleDmmReading,
          onSuspectedDmmStream: () => void probeForAutoDmm(),
          onRxBytes: handleRxBytes,
          onLog: (msg, level) => appendLog(msg, level),
        });
      }
    }
  };

  const handleCancelFirmwareFlash = (): void => {
    flashAbortRef.current?.abort();
  };

  const handleLoadPhosphorDemo = (): void => {
    const item = createPhosphorDemoCapture();
    addCapture(item, false);
    setPlotMode("yt");
    setSettings((s) => ({ ...s, viewMode: "phosphor" }));
    setToolsTab(null);
    setStatusText("Loaded 60k Phosphor demo (try toggling Line vs Phosphor)");
    appendLog("Loaded 60k noisy AM + glitch Phosphor demo trace.", "ok");
  };

  const handleLoadSincDemo = (): void => {
    const item = createSincDemoCapture();
    addCapture(item, false);
    setPlotMode("yt");
    setSettings((s) => ({ ...s, viewMode: "sinc" }));
    setToolsTab(null);
    setStatusText("Loaded 48-pt Sinc demo (try toggling Line vs Sinc)");
    appendLog("Loaded 48-sample 50 ns/div Sinc demo trace.", "ok");
  };

  const handleLoadXyDemo = (): void => {
    const item = createXyLissajousDemoCapture();
    addCapture(item, false);
    setPlotMode("xy");
    setXySwapAxes(false);
    setSettings((s) => ({ ...s, viewMode: "phosphor" }));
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
      viewMode: "line",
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
      viewMode: "line",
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
    if (dmmViewOpen && !dmmStreaming) {
      setDmmViewOpen(false);
    }
    setSettings((s) => (s.tourSeen ? s : { ...s, tourSeen: true }));
    setTourOpen(true);
  }, [dmmStreaming, dmmViewOpen, flashingActive]);

  const handleClearLocalData = useCallback(async () => {
    await clearAllCapturesFromDb();
    clearSavedSettings();
    setCaptures([]);
    setSelectedId(null);
    setLivePreview(null);
    setDeletedUndo(null);
    setSettings({ ...DEFAULT_SETTINGS });
    setStatusText("Cleared local browser settings and saved captures");
    appendLog("Cleared localStorage settings and IndexedDB saved captures.", "info");
  }, [appendLog]);

  return (
    <div className="app-shell">
      <ConnectionBar
        webUsbAvailable={webUsbAvailable}
        connected={connected}
        busy={busy}
        deviceLabel={deviceLabel}
        currentBaud={currentBaud}
        targetBaud={settings.targetBaud}
        autoBaudOnConnect={settings.autoBaudOnConnect ?? true}
        themeMode={themeMode}
        deviceVariant={settings.deviceVariant}
        pollMode={pollMode}
        liveFps={liveFps}
        hasLivePreview={livePreview !== null}
        dmmViewOpen={dmmViewOpen}
        dmmStreaming={dmmStreaming}
        showWinUsbHelp={showWinUsbHelp}
        onTargetBaudChange={(targetBaud) => setSettings((s) => ({ ...s, targetBaud }))}
        onToggleAutoBaud={(autoBaudOnConnect) =>
          setSettings((s) => ({ ...s, autoBaudOnConnect }))
        }
        onCycleTheme={handleCycleTheme}
        onVariantChange={(deviceVariant) => setSettings((s) => ({ ...s, deviceVariant }))}
        onConnect={() => void handleConnect()}
        onReconnect={() => void handleReconnect()}
        onDisconnect={() => void disconnect()}
        onHello={() => void handleHello()}
        onSwitchBaud={() => void handleSwitchBaud()}
        onAutoBaud={() => void handleAutoBaud()}
        onCaptureLcd={() => void handleCaptureLcd()}
        onCaptureFpga={() => void handleCaptureFpga()}
        onTogglePoll={(mode) => void handleTogglePoll(mode)}
        onFreezeLive={handleFreezeLive}
        onToggleDmm={handleToggleDmm}
        onOpenTools={(tab) => setToolsTab(tab)}
        onStartTour={handleStartTour}
        onToggleWinUsbHelp={() => setShowWinUsbHelp((v) => !v)}
      />

      {dmmViewOpen ? (
        <main className="workspace dmm-workspace">
          <DmmView
            connected={connected}
            streaming={dmmStreaming}
            probing={dmmProbing}
            currentBaud={currentBaud}
            latest={dmmLatest}
            history={dmmHistory}
            uiHold={dmmUiHold}
            tare={dmmTare}
            shunt={dmmShunt}
            theme={effectiveTheme}
            ch1Color={ch1Color}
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
          />
        </main>
      ) : (
        <main className="workspace">
          <ScopeViewport
            capture={activeCapture}
            scale={resolvedScale}
            plotMode={plotMode}
            xySwapAxes={xySwapAxes}
            xyData={xyData}
            fftConfig={fftConfig}
            fftResult={fftResult}
            view={activeView}
            xyView={activeXyView}
            fftView={activeFftView}
            viewMode={settings.viewMode}
            envelopeStyle={settings.envelopeStyle ?? "band"}
            showCh1={showCh1}
            showCh2={showCh2}
            showScales={settings.showScales}
            showBigReadouts={settings.showBigReadouts ?? true}
            pinnedMetrics={settings.pinnedMetrics ?? DEFAULT_PINNED_METRICS}
            showDeviceX={showDeviceX}
            showDeviceY={showDeviceY}
            useVisibleSlice={settings.useVisibleSlice}
            theme={effectiveTheme}
            ch1Color={ch1Color}
            ch2Color={ch2Color}
            mathChannels={mathChannels}
            mathTraces={mathTraces}
            protocolConfig={protocolConfig}
            protocolResult={protocolResult}
            cursors={cursors}
            rxBytes={rxBytes}
            statusText={statusText}
            capturesLoaded={capturesLoaded}
            webUsbAvailable={webUsbAvailable}
            connected={connected}
            busy={busy || pollMode !== null || dmmStreaming}
            tourOpen={tourOpen}
            tourSeen={settings.tourSeen ?? false}
            onConnect={() => void handleConnect()}
            onCaptureFpga={() => void handleCaptureFpga()}
            onCaptureLcd={() => void handleCaptureLcd()}
            onStartTour={handleStartTour}
            onOpenDemos={() => setToolsTab("demos")}
            onOpenLegal={(tab) => setLegalTab(tab)}
            onPlotModeChange={setPlotMode}
            onToggleXySwapAxes={() => setXySwapAxes((v) => !v)}
            onFftConfigChange={(fft) => setSettings((s) => ({ ...s, fft }))}
            onToggleProtocol={(enabled) =>
              setSettings((s) => ({
                ...s,
                protocol: { ...normalizeProtocolConfig(s.protocol), enabled },
              }))
            }
            onViewChange={(view) =>
              setViewState({ captureId: activeCapture?.id ?? null, view })
            }
            onXyViewChange={(view) =>
              setXyViewState({ captureId: activeCapture?.id ?? null, view })
            }
            onFftViewChange={(view) =>
              setFftViewState({ captureId: activeCapture?.id ?? null, view })
            }
            onCursorsChange={setCursors}
            onToggleCh1={setShowCh1}
            onToggleCh2={setShowCh2}
            onToggleMathChannel={(id, enabled) => {
              const target = mathChannels.find((c) => c.id === id);
              if (target) handleUpdateMathChannel(id, { ...target, enabled });
            }}
            onCh1ColorChange={(next) => setSettings((s) => ({ ...s, ch1Color: next }))}
            onCh2ColorChange={(next) => setSettings((s) => ({ ...s, ch2Color: next }))}
            onMathChannelColorChange={(id, color) => {
              const target = mathChannels.find((c) => c.id === id);
              if (target) handleUpdateMathChannel(id, { ...target, color });
            }}
            onToggleDeviceX={setShowDeviceX}
            onToggleDeviceY={setShowDeviceY}
            onViewModeChange={(viewMode) => setSettings((s) => ({ ...s, viewMode }))}
            onEnvelopeStyleChange={(envelopeStyle) => setSettings((s) => ({ ...s, envelopeStyle }))}
            onToggleScales={(showScales) => setSettings((s) => ({ ...s, showScales }))}
            onToggleBigReadouts={(showBigReadouts) =>
              setSettings((s) => ({ ...s, showBigReadouts }))
            }
            onTogglePinnedMetric={handleTogglePinnedMetric}
            onToggleVisibleSlice={(useVisibleSlice) =>
              setSettings((s) => ({ ...s, useVisibleSlice }))
            }
            onFilesDropped={(files) => void handleOpenFiles(files)}
          />

          <MeasurementPanel
            capture={activeCapture}
            scale={resolvedScale}
            manualScale={settings.manualScale}
            plotMode={plotMode}
            xySwapAxes={xySwapAxes}
            xyData={xyData}
            fftConfig={fftConfig}
            fftResult={fftResult}
            useVisibleSlice={settings.useVisibleSlice}
            theme={effectiveTheme}
            mathChannels={mathChannels}
            mathTraces={mathTraces}
            protocolConfig={protocolConfig}
            protocolResult={protocolResult}
            cursors={cursors}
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
        captures={captures}
        waveformCount={captures.filter((c) => c.kind !== "lcd-screenshot" && c.ch1 !== null).length}
        selectedId={activeCapture?.id ?? null}
        liveActive={livePreview !== null}
        canExportWaveform={Boolean(activeCapture && activeCapture.kind !== "lcd-screenshot")}
        canExportAny={activeCapture !== null}
        beepEnabled={settings.beepOnCapture}
        logOpen={logOpen}
        undoLabel={deletedUndo?.title ?? null}
        onSelect={(id) => {
          setLivePreview(null);
          setSelectedId(id);
        }}
        onDelete={handleDeleteCapture}
        onUndoDelete={handleUndoDelete}
        onOpenFiles={(files) => void handleOpenFiles(files)}
        onSaveZwCap={handleSaveZwCap}
        onSaveAllZwCap={handleSaveAllZwCap}
        onSavePng={() => void handleSavePng()}
        onCopyPng={() => void handleCopyPng()}
        onExportCsv={handleExportCsv}
        onToggleBeep={(beepOnCapture) => setSettings((s) => ({ ...s, beepOnCapture }))}
        onToggleLog={() => setLogOpen((v) => !v)}
        onOpenLegal={(tab) => setLegalTab(tab)}
      />

      {logOpen && (
        <DiagnosticDrawer
          entries={logs}
          rxBytes={rxBytes}
          onClear={() => setLogs([])}
          onCopy={() => void handleCopyLog()}
          onClose={() => setLogOpen(false)}
        />
      )}

      {toolsTab !== null && (
        <ToolsModal
          initialTab={toolsTab}
          connected={connected}
          busy={busy}
          currentBaud={currentBaud}
          theme={effectiveTheme}
          ch1Color={ch1Color}
          ch2Color={ch2Color}
          supportsFlashBackup={supportsFlashBackup}
          flashProgress={flashProgress}
          flashBackup={flashBackup}
          flashError={flashError}
          galleryProgress={galleryProgress}
          galleryResult={galleryResult}
          galleryError={galleryError}
          galleryExporting={galleryExporting}
          flsReport={flsReport}
          flsFlashProgress={flsFlashProgress}
          flsFlashError={flsFlashError}
          flashingActive={flashingActive}
          onClose={() => setToolsTab(null)}
          onStartGalleryRead={() => void handleStartGalleryRead()}
          onInspectOfflineGallery={(file) => void handleInspectOfflineGallery(file)}
          onOpenGallerySlot={handleOpenGallerySlot}
          onImportGallerySlots={handleImportGallerySlots}
          onSaveGallerySlotPng={(slot) => void handleSaveGallerySlotPng(slot)}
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
          onStartFirmwareFlash={(baud, resetPulse) =>
            void handleStartFirmwareFlash(baud, resetPulse)
          }
          onCancelFirmwareFlash={handleCancelFirmwareFlash}
          onLoadPhosphorDemo={handleLoadPhosphorDemo}
          onLoadSincDemo={handleLoadSincDemo}
          onLoadXyDemo={handleLoadXyDemo}
          onLoadUartDemo={handleLoadUartDemo}
          onLoadI2cDemo={handleLoadI2cDemo}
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

      <UiTour
        open={tourOpen}
        hasCapture={activeCapture !== null}
        onClose={() => setTourOpen(false)}
        onLoadDemoTrace={handleLoadPhosphorDemo}
      />
    </div>
  );
}
