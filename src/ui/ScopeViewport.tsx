import { CAPTURE_FILE_ACCEPT } from "../parsers/detect.ts";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { DensityRenderer } from "../plot/density-renderer.ts";
import {
  ERES_LEVELS,
  estimateEresCutoffHz,
  getEresLevel,
  isEresActive,
  normalizeEresBits,
  resolveCaptureSampleRateHz,
  type EresConfig,
} from "../dsp/eres.ts";
import { formatFreq } from "../parsers/units.ts";
import {
  FFT_WINDOWS,
  type FftConfig,
  type FftResult,
  type FftUnit,
  type FftWindowKind,
} from "../dsp/fft.ts";
import {
  getDefaultMathColor,
  getMathOpDef,
  type ComputedMathTrace,
  type MathChannelConfig,
} from "../dsp/math.ts";
import {
  PROTOCOL_LABELS,
  type ProtocolDecodeConfig,
  type ProtocolDecodeResult,
} from "../dsp/protocol-decode.ts";
import type { PlotMode, XyData } from "../dsp/xy.ts";
import type { TransportMode } from "../transport/platform.ts";
import {
  captureTriggerUnitX,
  captureZeroOffsetPx,
  getSampleCount,
  type CaptureItem,
  type ResolvedScale,
  type TimeZeroMode,
} from "../model/capture.ts";
import type { MetricKey } from "../model/metrics.ts";
import {
  hasOnlyWaveformEnvelopes,
  waveformRenderOptions,
  waveformViewChoices,
  type WaveformView,
} from "../model/waveform-view.ts";
import {
  UNIT_AXIS,
  UNIT_VIEW,
  X_LIMITS,
  Y_LIMITS,
  axisSpan,
  axisSpanToSlider,
  axisToData,
  axisToScreen,
  isUnitAxis,
  isUnitView,
  panAxis,
  setAxisSpanCentered,
  sliderToAxisSpan,
  zoomAxisAt,
  type AxisView,
  type PlotView,
} from "../plot/decimate.ts";
import {
  PERSISTENCE_MODE_OPTIONS,
  type PersistenceMode,
  type PersistenceRenderData,
} from "../plot/persistence.ts";
import {
  DENSITY_X_RESOLUTIONS,
  normalizeDensityCenter,
  normalizeDensityXResolution,
  type DensityCenter,
  type DensityXResolution,
} from "../plot/sample-density.ts";
import {
  CANVAS_FONT_SCALE_OPTIONS,
  computePlotRect,
  getScopePalette,
  gridPxToUnitY,
  isChannelDensityEligible,
  normalizeCanvasFontScale,
  renderFftCanvas,
  renderScopeCanvas,
  renderXyCanvas,
  unitYToGridPx,
  type CursorState,
  type EnvelopeStyle,
  type HoverProbePoint,
  type HoveredCursor,
  type PlotRect,
  type RemoteCanvasOverlay,
  type RemoteHandleKind,
} from "../plot/scope-canvas.ts";
import {
  SCOPE_ACT_CENTER_CH1,
  SCOPE_ACT_CENTER_CH2,
  SCOPE_ACT_TRIG_50PCT,
} from "../protocol/frame.ts";
import type { ScopeControlState } from "../transport/zeetweak-link.ts";
import { ChannelColorPicker } from "./ChannelColorPicker.tsx";
import type { LegalTab } from "./LegalModal.tsx";
import { PinnedMetricsBar } from "./PinnedMetricsBar.tsx";
import { RemoteAxisRail } from "./RemoteAxisRail.tsx";
import { ViewportPopover } from "./ViewportPopover.tsx";
import {
  WaveformHistoryBar,
  formatHistoryToggleLabel,
  shouldInlineWaveformHistory,
  type WaveformHistoryBarProps,
} from "./WaveformHistoryBar.tsx";
import { ZoomMinimap } from "./ZoomMinimap.tsx";

export interface ScopeViewportProps {
  inert: boolean;
  focusMode: boolean;
  focusShortcut: string;
  onToggleFocusMode: () => void;
  focusActions: ReactNode;
  focusLiveStatus: ReactNode;
  fullscreen: boolean;
  fullscreenAvailable: boolean;
  fullscreenError: string;
  onToggleFullscreen: () => void;
  pipMode?: boolean;
  pipAvailable?: boolean;
  onOpenPip?: () => void;
  capture: CaptureItem | null;
  rawCapture: CaptureItem | null;
  measurementCapture: CaptureItem | null;
  scale: ResolvedScale;
  plotMode: PlotMode;
  xySwapAxes: boolean;
  xyData: XyData | null;
  fftConfig: FftConfig;
  fftResult: FftResult | null;
  view: PlotView;
  xyView: PlotView;
  fftView: PlotView;
  waveformView: WaveformView;
  previewFeaturesEnabled: boolean;
  densityCenter: DensityCenter;
  densityAreas: boolean;
  densityXResolution: DensityXResolution;
  envelopeStyle: EnvelopeStyle;
  persistenceMode: PersistenceMode;
  persistence: PersistenceRenderData | null;
  persistenceFrameCount: number;
  persistenceRevision: number;
  canvasFontScale: number;
  showCh1: boolean;
  showCh2: boolean;
  showScales: boolean;
  showHoverProbe: boolean;
  showBigReadouts: boolean;
  pinnedMetrics: readonly MetricKey[];
  showDeviceX: boolean;
  showDeviceY: boolean;
  useVisibleSlice: boolean;
  timeZeroMode: TimeZeroMode;
  theme: "dark" | "light";
  ch1Color: string | null;
  ch2Color: string | null;
  mathChannels: readonly MathChannelConfig[];
  mathTraces: readonly ComputedMathTrace[];
  eresConfig: EresConfig;
  eresBadge: string | null;
  protocolConfig: ProtocolDecodeConfig;
  protocolResult: ProtocolDecodeResult | null;
  cursors: CursorState;
  capturesLoaded: boolean;
  transportMode: TransportMode;
  transportAvailable: boolean;
  connected: boolean;
  busy: boolean;
  tourOpen: boolean;
  tourSeen: boolean;
  miniDmmSlot?: ReactNode;
  remoteControlSlot?: ReactNode;
  waveformHistory?: WaveformHistoryBarProps | null;
  remoteControlState?: ScopeControlState | null;
  remoteControlEditable?: boolean;
  remoteControlLive?: boolean;
  localCh1ShiftPx?: number;
  localCh2ShiftPx?: number;
  onLocalTraceShiftChange?: (ch: 0 | 1, deltaPx: number) => void;
  onRemoteSetVertOffset?: (ch: 0 | 1, px: number) => void;
  onRemoteSetTriggerLevelPx?: (px: number) => void;
  onRemoteRunAction?: (actionId: number) => void;
  onConnect: () => void;
  openOscConnected: boolean;
  onCaptureFpga: () => void;
  onCaptureLcd: () => void;
  onStartTour: () => void;
  onOpenDemos: () => void;
  onOpenLegal: (tab: LegalTab) => void;
  onPlotModeChange: (mode: PlotMode) => void;
  onToggleXySwapAxes: () => void;
  onFftConfigChange: (next: FftConfig) => void;
  onToggleProtocol: (enabled: boolean) => void;
  onEresConfigChange: (next: EresConfig) => void;
  onViewChange: (next: PlotView) => void;
  onXyViewChange: (next: PlotView) => void;
  onFftViewChange: (next: PlotView) => void;
  onCursorsChange: (next: CursorState) => void;
  onToggleCh1: (val: boolean) => void;
  onToggleCh2: (val: boolean) => void;
  onToggleMathChannel: (id: string, enabled: boolean) => void;
  onCh1ColorChange: (color: string | null) => void;
  onCh2ColorChange: (color: string | null) => void;
  onMathChannelColorChange: (id: string, color: string | null) => void;
  onToggleDeviceX: (val: boolean) => void;
  onToggleDeviceY: (val: boolean) => void;
  onWaveformViewChange: (mode: WaveformView) => void;
  onDensityCenterChange: (center: DensityCenter) => void;
  onDensityAreasChange: (enabled: boolean) => void;
  onDensityXResolutionChange: (resolution: DensityXResolution) => void;
  onEnvelopeStyleChange: (style: EnvelopeStyle) => void;
  onPersistenceModeChange: (mode: PersistenceMode) => void;
  onClearPersistence: () => void;
  onCanvasFontScaleChange: (scale: number) => void;
  onToggleScales: (val: boolean) => void;
  onToggleHoverProbe: (val: boolean) => void;
  onToggleBigReadouts: (val: boolean) => void;
  onTogglePinnedMetric: (key: MetricKey) => void;
  onToggleVisibleSlice: (val: boolean) => void;
  onTimeZeroModeChange: (mode: TimeZeroMode) => void;
  onFilesDropped: (files: FileList) => void;
}

type DragTarget =
  | { kind: "pan"; startX: number; startY: number; startView: PlotView }
  | { kind: "cursor"; xWhich?: "x1" | "x2"; yWhich?: "y1" | "y2" }
  | {
      kind: "remote";
      mode: "remote" | "local";
      handle: RemoteHandleKind;
      startY: number;
      basePx: number;
      lastPx: number;
      moved: boolean;
    };

function normalizeWheelPx(delta: number, deltaMode: number): number {
  if (deltaMode === 1) return delta * 32; // DOM_DELTA_LINE
  if (deltaMode === 2) return delta * 300; // DOM_DELTA_PAGE
  return delta; // DOM_DELTA_PIXEL
}

function VertScaleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="2" y1="1.5" x2="12" y2="1.5" />
      <line x1="2" y1="12.5" x2="12" y2="12.5" />
      <line x1="7" y1="3.5" x2="7" y2="10.5" />
      <polyline points="4.5 5.5 7 3.2 9.5 5.5" />
      <polyline points="4.5 8.5 7 10.8 9.5 8.5" />
    </svg>
  );
}

export function ScopeViewport(props: ScopeViewportProps) {
  const {
    capture,
    scale,
    plotMode,
    xySwapAxes,
    xyData,
    fftConfig,
    fftResult,
    view,
    xyView,
    fftView,
    waveformView,
    previewFeaturesEnabled,
    densityCenter,
    densityAreas,
    densityXResolution,
    envelopeStyle,
    persistenceMode,
    persistence,
    persistenceFrameCount,
    persistenceRevision,
    canvasFontScale,
    showCh1,
    showCh2,
    showScales,
    showHoverProbe,
    showDeviceX,
    showDeviceY,
    useVisibleSlice,
    timeZeroMode,
    cursors,
  } = props;

  const fontScale = normalizeCanvasFontScale(canvasFontScale);

  const isXy = plotMode === "xy";
  const isFft = plotMode === "fft";
  const { viewMode, ytDensity } = waveformRenderOptions(waveformView);
  const currentPlotView = isXy ? xyView : isFft ? fftView : view;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewportControlsRef = useRef<HTMLDivElement | null>(null);
  const controlsContentRef = useRef<HTMLDivElement | null>(null);
  const controlsEndRef = useRef<HTMLDivElement | null>(null);
  const emptyFileInputRef = useRef<HTMLInputElement | null>(null);
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lcdCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const plotRectRef = useRef<PlotRect>(computePlotRect(600, 400, showScales, fontScale));
  const dragRef = useRef<DragTarget | null>(null);
  const preClickCursorsRef = useRef<CursorState | null>(null);
  const lastClickRef = useRef<{ time: number; x: number; y: number } | null>(null);

  // Live refs so high-frequency wheel / pointer events never read stale React closures
  const isXyRef = useRef(isXy);
  isXyRef.current = isXy;
  const isFftRef = useRef(isFft);
  isFftRef.current = isFft;
  const fftBinsRef = useRef(fftResult?.primary?.binCount ?? 2048);
  fftBinsRef.current = fftResult?.primary?.binCount ?? 2048;
  const viewRef = useRef(currentPlotView);
  viewRef.current = currentPlotView;
  const cursorsRef = useRef(cursors);
  cursorsRef.current = cursors;
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const activeViewHandler = isXy
    ? props.onXyViewChange
    : isFft
      ? props.onFftViewChange
      : props.onViewChange;
  const onActiveViewChangeRef = useRef(activeViewHandler);
  onActiveViewChangeRef.current = activeViewHandler;

  const [size, setSize] = useState({ width: 800, height: 460, dpr: 1 });
  const [dragOver, setDragOver] = useState(false);
  const [showVertScaleSlider, setShowVertScaleSlider] = useState(false);
  const [hoverCursorCss, setHoverCursorCss] = useState<string>("crosshair");
  const [hoveredCursor, setHoveredCursor] = useState<HoveredCursor | null>(null);
  const [hoverProbe, setHoverProbe] = useState<HoverProbePoint | null>(null);
  const [hoveredRemoteHandle, setHoveredRemoteHandle] = useState<RemoteHandleKind | null>(null);
  const showHoverProbeRef = useRef(showHoverProbe);
  showHoverProbeRef.current = showHoverProbe;
  const hoverProbeWinRef = useRef<Window | null>(null);
  const getViewWindow = (): Window =>
    stageRef.current?.ownerDocument.defaultView ??
    scopeCanvasRef.current?.ownerDocument.defaultView ??
    window;
  const hoverProbeRafRef = useRef<number | null>(null);
  const pendingHoverProbeRef = useRef<HoverProbePoint | null>(null);

  const scheduleHoverProbe = (next: HoverProbePoint | null): void => {
    pendingHoverProbeRef.current = next;
    if (hoverProbeRafRef.current !== null) return;
    const viewWin = getViewWindow();
    hoverProbeWinRef.current = viewWin;
    hoverProbeRafRef.current = viewWin.requestAnimationFrame(() => {
      hoverProbeRafRef.current = null;
      hoverProbeWinRef.current = null;
      const target = pendingHoverProbeRef.current;
      setHoverProbe((prev) => {
        if (!target && !prev) return prev;
        if (target && prev && Math.abs(target.sx - prev.sx) < 1e-4 && Math.abs(target.sy - prev.sy) < 1e-4) {
          return prev;
        }
        return target;
      });
    });
  };

  const clearHoverProbeNow = (): void => {
    pendingHoverProbeRef.current = null;
    if (hoverProbeRafRef.current !== null) {
      (hoverProbeWinRef.current ?? window).cancelAnimationFrame(hoverProbeRafRef.current);
      hoverProbeWinRef.current = null;
      hoverProbeRafRef.current = null;
    }
    setHoverProbe((prev) => (prev !== null ? null : prev));
  };

  useEffect(() => {
    return () => {
      if (hoverProbeRafRef.current !== null) {
        (hoverProbeWinRef.current ?? window).cancelAnimationFrame(hoverProbeRafRef.current);
        hoverProbeRafRef.current = null;
        hoverProbeWinRef.current = null;
      }
    };
  }, []);
  const [historyFitsInline, setHistoryFitsInline] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const prevReviewingHistoryRef = useRef(false);
  const [remoteDraft, setRemoteDraft] = useState<{ handle: RemoteHandleKind; px: number } | null>(
    null,
  );
  const remoteSendAtRef = useRef(0);
  const remotePendingRef = useRef<{ handle: RemoteHandleKind; px: number } | null>(null);
  const remoteThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteClearDraftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRemoteClickRef = useRef<{ handle: RemoteHandleKind; time: number } | null>(null);

  const remoteState = props.remoteControlState ?? null;
  const remoteOnCanvas = Boolean(
    props.remoteControlEditable &&
      props.remoteControlLive &&
      !isXy &&
      !isFft &&
      capture?.kind !== "lcd-screenshot",
  );
  const showRemoteRails = Boolean(props.remoteControlEditable && remoteState && !remoteOnCanvas);
  const remoteEditable = remoteOnCanvas;
  const localGroundEditable = Boolean(
    !remoteEditable &&
      capture &&
      capture.kind !== "lcd-screenshot" &&
      !isXy &&
      !isFft &&
      (capture.ch1 || capture.ch2),
  );
  const groundEditable = remoteEditable || localGroundEditable;
  const trigEditable = remoteEditable;
  const localCh1ShiftPx = remoteEditable ? 0 : (props.localCh1ShiftPx ?? 0);
  const localCh2ShiftPx = remoteEditable ? 0 : (props.localCh2ShiftPx ?? 0);

  const baseCh1OffPx: number | null =
    remoteOnCanvas && remoteState
      ? remoteState.ch1.vertOffsetPx
      : (capture?.scopeState?.ch1?.zeroVoltPixels ?? captureZeroOffsetPx(capture?.ch1));
  const baseCh2OffPx: number | null =
    remoteOnCanvas && remoteState
      ? remoteState.ch2Enabled
        ? remoteState.ch2.vertOffsetPx
        : null
      : (capture?.scopeState?.ch2?.zeroVoltPixels ?? captureZeroOffsetPx(capture?.ch2));

  const effectiveCh1OffPx: number | null =
    remoteEditable && remoteDraft?.handle === "ch1"
      ? remoteDraft.px
      : baseCh1OffPx !== null
        ? baseCh1OffPx + localCh1ShiftPx
        : null;
  const effectiveCh2OffPx: number | null =
    remoteEditable && remoteDraft?.handle === "ch2"
      ? remoteDraft.px
      : baseCh2OffPx !== null
        ? baseCh2OffPx + localCh2ShiftPx
        : null;
  const effectiveTrigSrc: 0 | 1 =
    remoteOnCanvas && remoteState
      ? remoteState.trigger.source
      : capture?.scopeState?.triggerSource === "CH2"
        ? 1
        : 0;
  const effectiveTrigPx: number | null = (() => {
    if (remoteEditable && remoteDraft?.handle === "trig") return remoteDraft.px;
    if (remoteOnCanvas && remoteState) return remoteState.trigger.levelPx;
    const st = capture?.scopeState;
    if (!st) return null;
    const trigDiv = effectiveTrigSrc === 1 ? scale.vPerDivCh2 : scale.vPerDivCh1;
    const baseTrigOff = effectiveTrigSrc === 1 ? scale.vOffCh2 : scale.vOffCh1;
    const trigShift = effectiveTrigSrc === 1 ? localCh2ShiftPx : localCh1ShiftPx;
    const trigOff = baseTrigOff - (trigShift / 25) * trigDiv;
    if (trigDiv <= 0) return null;
    return Math.round(((st.triggerLevelV - trigOff) / (8 * trigDiv)) * 200);
  })();

  const remoteOverlay: RemoteCanvasOverlay = {
    groundEditable,
    trigEditable,
    localMode: !remoteEditable && localGroundEditable,
    ch1OffsetPx: effectiveCh1OffPx,
    ch2OffsetPx: effectiveCh2OffPx,
    ch1ShiftPx: localCh1ShiftPx,
    ch2ShiftPx: localCh2ShiftPx,
    trigLevelPx: effectiveTrigPx,
    trigSource: effectiveTrigSrc,
    hoveredHandle: hoveredRemoteHandle,
    draggingHandle: dragRef.current?.kind === "remote" ? dragRef.current.handle : null,
  };
  const remoteOverlayRef = useRef(remoteOverlay);
  remoteOverlayRef.current = remoteOverlay;
  const showCh1Ref = useRef(showCh1);
  showCh1Ref.current = showCh1;
  const showCh2Ref = useRef(showCh2);
  showCh2Ref.current = showCh2;

  useEffect(() => {
    return () => {
      if (remoteThrottleTimerRef.current !== null) clearTimeout(remoteThrottleTimerRef.current);
      if (remoteClearDraftTimerRef.current !== null) clearTimeout(remoteClearDraftTimerRef.current);
    };
  }, []);

  // LCD zoom & pan state ("fit" scales cleanly to fill stage while preserving crisp pixels)
  const [lcdZoom, setLcdZoom] = useState<"fit" | number>("fit");
  const [lcdPan, setLcdPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const lcdZoomRef = useRef<"fit" | number>(lcdZoom);
  lcdZoomRef.current = lcdZoom;
  const lcdPanDragRef = useRef<{
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);

  const isLcd = capture?.kind === "lcd-screenshot" && capture.lcd !== null;

  useEffect(() => {
    if (!showHoverProbe || isLcd || !capture) {
      clearHoverProbeNow();
    }
  }, [showHoverProbe, isLcd, capture]);
  const showEmptyWelcome =
    !isLcd &&
    !isXy &&
    !isFft &&
    props.capturesLoaded &&
    (!capture || getSampleCount(capture) === 0);
  const lcdWidth = capture?.lcd?.width ?? 320;
  const lcdHeight = capture?.lcd?.height ?? 240;
  const fitLcdScale = Math.max(
    1,
    Math.min((Math.max(200, size.width) - 20) / lcdWidth, (size.height - 20) / lcdHeight),
  );
  const fitLcdScaleRef = useRef(fitLcdScale);
  fitLcdScaleRef.current = fitLcdScale;
  const effLcdScale = lcdZoom === "fit" ? fitLcdScale : lcdZoom;

  // Reset LCD pan when switching captures
  useEffect(() => {
    setLcdPan({ x: 0, y: 0 });
  }, [capture?.id]);
  const hasDeviceX = Boolean(capture?.scopeState?.cursorsXEnable);
  const hasDeviceY = Boolean(capture?.scopeState?.cursorsYEnable);
  const totalPts = capture ? getSampleCount(capture) : 0;
  const hasFullRange = Boolean(
    capture?.visibleRange &&
      (capture.visibleRange.start > 0 || capture.visibleRange.end < totalPts),
  );
  const envelopeOnly = plotMode === "yt" && hasOnlyWaveformEnvelopes(capture);
  const showEnvelopeStyle = plotMode === "yt" &&
    (capture?.ch1?.kind === "envelope" || capture?.ch2?.kind === "envelope");
  const densityNotes: string[] = [];
  if (ytDensity && envelopeOnly) {
    densityNotes.push("Density requires raw samples");
  } else if (ytDensity && capture) {
    const activePersistence = persistence?.plotMode === "yt" && persistence.frameCount >= 2 ? persistence : null;
    const plotWidth = computePlotRect(size.width, size.height, showScales, fontScale).width;
    for (const [channelKey, visible, label] of [["ch1", showCh1, "CH1"], ["ch2", showCh2, "CH2"]] as const) {
      const channel = capture[channelKey];
      if (!visible || channel?.kind !== "raw" || channel.samples.length === 0) continue;
      if (activePersistence?.[channelKey]) densityNotes.push(`${label}: Persistence covers Density`);
      else if (!isChannelDensityEligible(capture, channel, useVisibleSlice, view.x, plotWidth, densityXResolution)) {
        densityNotes.push(`${label}: Line at this zoom`);
      }
    }
  }

  // Track stage size & DPR for crisp 1:1 HiDPI rendering (rAF-coalesced to avoid ResizeObserver thrash)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const viewWin = el.ownerDocument.defaultView ?? window;
    const minH = props.pipMode ? 96 : 180;
    let rafId: number | null = null;
    const syncSize = (): void => {
      rafId = null;
      const r = el.getBoundingClientRect();
      const w = r.width > 10 ? Math.round(r.width) : 200;
      const h = Math.max(minH, Math.round(r.height));
      const dpr = Math.min(viewWin.devicePixelRatio || 1, 3);
      setSize((prev) =>
        prev.width === w && prev.height === h && prev.dpr === dpr
          ? prev
          : { width: w, height: h, dpr },
      );
    };
    const scheduleSync = (): void => {
      if (rafId !== null) return;
      rafId = viewWin.requestAnimationFrame(syncSize);
    };
    syncSize();
    const obs = new ResizeObserver(scheduleSync);
    obs.observe(el);
    viewWin.addEventListener("resize", scheduleSync);
    return () => {
      if (rafId !== null) viewWin.cancelAnimationFrame(rafId);
      obs.disconnect();
      viewWin.removeEventListener("resize", scheduleSync);
    };
  }, [props.pipMode]);

  const waveformHistory = props.waveformHistory ?? null;
  const hasWaveformHistory = Boolean(waveformHistory);
  const reviewingWaveformHistory = Boolean(waveformHistory?.reviewedFrame);

  useEffect(() => {
    const bar = viewportControlsRef.current;
    if (!bar || !hasWaveformHistory) {
      setHistoryFitsInline(false);
      return;
    }
    const measure = (): void => {
      const barWidth = bar.clientWidth;
      const controlsWidth = controlsContentRef.current?.offsetWidth ?? 0;
      const endWidth = controlsEndRef.current?.offsetWidth ?? 0;
      const availableWidth = barWidth - controlsWidth - endWidth - 36;
      const next = shouldInlineWaveformHistory(availableWidth, reviewingWaveformHistory);
      setHistoryFitsInline((prev) => (prev === next ? prev : next));
    };
    measure();
    const obs = new ResizeObserver(measure);
    obs.observe(bar);
    return () => obs.disconnect();
  }, [hasWaveformHistory, reviewingWaveformHistory, isLcd, plotMode, props.mathChannels.length, showCh2]);

  useEffect(() => {
    if (!hasWaveformHistory) {
      prevReviewingHistoryRef.current = false;
      setHistoryExpanded(false);
      return;
    }
    if (reviewingWaveformHistory && !prevReviewingHistoryRef.current && !historyFitsInline) {
      setHistoryExpanded(true);
    }
    prevReviewingHistoryRef.current = reviewingWaveformHistory;
  }, [hasWaveformHistory, reviewingWaveformHistory, historyFitsInline]);

  // Native non-passive wheel listener for smooth proportional high-res wheel zoom & thumbwheel pan.
  // Accumulates every wheel tick in `viewRef.current` immediately and coalesces React state updates
  // to animation frames so high-rate wheels never flood Chrome with back-to-back full re-renders.
  useEffect(() => {
    if (isLcd) return;
    const canvas = scopeCanvasRef.current;
    if (!canvas) return;
    const viewWin = canvas.ownerDocument.defaultView ?? window;

    let wheelRafId: number | null = null;
    const flushWheelView = (): void => {
      wheelRafId = null;
      onActiveViewChangeRef.current(viewRef.current);
    };
    const scheduleWheelView = (nextView: PlotView): void => {
      viewRef.current = nextView;
      if (wheelRafId === null) {
        wheelRafId = viewWin.requestAnimationFrame(flushWheelView);
      }
    };

    const handleNativeWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      const rect = plotRectRef.current;
      const curView = viewRef.current;

      const dx = normalizeWheelPx(e.deltaX, e.deltaMode);
      const dy = normalizeWheelPx(e.deltaY, e.deltaMode);

      // Horizontal pan via Shift+wheel or horizontal thumbwheel (e.g. Logitech MX Master)
      if (!isXyRef.current && (e.shiftKey || Math.abs(dx) > Math.abs(dy))) {
        const panPx = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        const clamped = Math.max(-240, Math.min(240, panPx));
        const fracDelta = (clamped / Math.max(1, rect.width)) * axisSpan(curView.x) * 0.85;
        const nextView = { ...curView, x: panAxis(curView.x, fracDelta, X_LIMITS) };
        scheduleWheelView(nextView);
        return;
      }

      if (dy === 0) return;

      // Proportional exponential zoom: 100 px notch => 1.22x; high-res 6 px ticks => ~1.012x each
      const clampedY = Math.max(-180, Math.min(180, dy));
      const factor = Math.pow(1.22, clampedY / 100);

      let nextView: PlotView;
      if (isXyRef.current) {
        const anchorX = (px - rect.left) / Math.max(1, rect.width);
        const anchorY = (py - rect.top) / Math.max(1, rect.height);
        // Uniform X+Y zoom preserves true circular Lissajous aspect ratio; Shift/Alt zooms one axis
        const zoomX = !e.altKey;
        const zoomY = !e.shiftKey;
        nextView = {
          x: zoomX ? zoomAxisAt(curView.x, anchorX, factor, 8 / 200, Y_LIMITS) : curView.x,
          y: zoomY ? zoomAxisAt(curView.y, anchorY, factor, 8 / 200, Y_LIMITS) : curView.y,
        };
      } else if (isFftRef.current) {
        const onMargin = px < rect.left || px > rect.right;
        if (e.altKey || onMargin) {
          const anchor = (py - rect.top) / Math.max(1, rect.height);
          nextView = {
            ...curView,
            y: zoomAxisAt(curView.y, anchor, factor, 0.05, X_LIMITS),
          };
        } else {
          const anchor = (px - rect.left) / Math.max(1, rect.width);
          const minSpan = Math.min(1, 10 / Math.max(20, fftBinsRef.current));
          nextView = {
            ...curView,
            x: zoomAxisAt(curView.x, anchor, factor, minSpan, X_LIMITS),
          };
        }
      } else {
        const onVoltageMargin = px < rect.left || px > rect.right;
        if (e.altKey || onVoltageMargin) {
          const anchor = (py - rect.top) / Math.max(1, rect.height);
          nextView = {
            ...curView,
            y: zoomAxisAt(curView.y, anchor, factor, 8 / 200, Y_LIMITS),
          };
        } else {
          const anchor = (px - rect.left) / Math.max(1, rect.width);
          const cap = captureRef.current;
          const totalSamples = cap ? Math.max(10, getSampleCount(cap)) : 1000;
          const minSpan = Math.min(1, 10 / totalSamples);
          nextView = {
            ...curView,
            x: zoomAxisAt(curView.x, anchor, factor, minSpan, X_LIMITS),
          };
        }
      }
      scheduleWheelView(nextView);
    };

    canvas.addEventListener("wheel", handleNativeWheel, { passive: false });
    return () => {
      if (wheelRafId !== null) viewWin.cancelAnimationFrame(wheelRafId);
      canvas.removeEventListener("wheel", handleNativeWheel);
    };
  }, [isLcd]);

  // Render LCD image
  useEffect(() => {
    if (!isLcd || !capture?.lcd) return;
    const canvas = lcdCanvasRef.current;
    if (!canvas) return;
    canvas.width = capture.lcd.width;
    canvas.height = capture.lcd.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(capture.lcd.width, capture.lcd.height);
    img.data.set(capture.lcd.rgba);
    ctx.putImageData(img, 0, 0);
  }, [isLcd, capture]);

  // Native non-passive wheel zoom for LCD screenshots
  useEffect(() => {
    if (!isLcd) return;
    const stage = stageRef.current;
    if (!stage) return;

    const handleLcdWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const dy = normalizeWheelPx(e.deltaY, e.deltaMode);
      if (dy === 0) return;
      const clampedY = Math.max(-180, Math.min(180, dy));
      const factor = Math.pow(1.22, -clampedY / 100);
      const cur = lcdZoomRef.current === "fit" ? fitLcdScaleRef.current : lcdZoomRef.current;
      const next = Math.max(0.5, Math.min(8, cur * factor));
      lcdZoomRef.current = next;
      setLcdZoom(next);
    };

    stage.addEventListener("wheel", handleLcdWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleLcdWheel);
  }, [isLcd]);

  const densityRenderer = useRef<DensityRenderer | undefined>(undefined);
  const redrawDensity = useRef<(() => void) | null>(null);
  const useDensityWorker = ytDensity && !isLcd && !isXy && !isFft && !!capture;
  useEffect(() => {
    if (!useDensityWorker) return;
    const renderer = new DensityRenderer(() => redrawDensity.current?.());
    densityRenderer.current = renderer;
    return () => {
      renderer.dispose();
      densityRenderer.current = undefined;
    };
  }, [useDensityWorker]);

  // Render waveform canvas
  useEffect(() => {
    if (isLcd) return;
    const canvas = scopeCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width > 10 ? Math.round(rect.width) : size.width;
    const cssH = rect.height > 10 ? Math.round(rect.height) : size.height;
    const viewWin = canvas.ownerDocument.defaultView ?? window;
    const dpr = Math.min(viewWin.devicePixelRatio || 1, 3);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (isXy) {
      plotRectRef.current = renderXyCanvas(ctx, cssW, cssH, {
        capture,
        scale,
        xyData,
        swapAxes: xySwapAxes,
        view: xyView,
        viewMode,
        showScales,
        useVisibleSlice,
        cursors,
        hoveredCursor,
        hoverProbe: showHoverProbe ? hoverProbe : null,
        theme: props.theme,
        ch1Color: props.ch1Color,
        ch2Color: props.ch2Color,
        persistence,
        fontScale,
        eresBadge: props.eresBadge,
      });
    } else if (isFft) {
      plotRectRef.current = renderFftCanvas(ctx, cssW, cssH, {
        capture,
        scale,
        fftConfig,
        fftResult,
        view: fftView,
        showCh1,
        showCh2,
        showScales,
        useVisibleSlice,
        cursors,
        hoveredCursor,
        hoverProbe: showHoverProbe ? hoverProbe : null,
        theme: props.theme,
        ch1Color: props.ch1Color,
        ch2Color: props.ch2Color,
        fontScale,
      });
    } else {
      const options = {
        capture,
        scale,
        view,
        viewMode,
        ytDensity,
        densityCenter,
        densityAreas,
        densityXResolution,
        envelopeStyle,
        showCh1,
        showCh2,
        showScales,
        showDeviceX,
        showDeviceY,
        useVisibleSlice,
        timeZeroMode,
        cursors,
        hoveredCursor,
        hoverProbe: showHoverProbe ? hoverProbe : null,
        remoteOverlay,
        theme: props.theme,
        ch1Color: props.ch1Color,
        ch2Color: props.ch2Color,
        mathTraces: props.mathTraces,
        protocolResult: props.protocolResult,
        persistence,
        fontScale,
        suppressEmptyHint: !capture || getSampleCount(capture) === 0,
        rawCapture: props.rawCapture,
        measurementCapture: props.measurementCapture,
        showRawGhost: props.eresConfig.showRawGhost,
        eresBadge: props.eresBadge,
      };
      const draw = () => {
        plotRectRef.current = renderScopeCanvas(ctx, cssW, cssH, options, densityRenderer.current);
      };
      redrawDensity.current = draw;
      draw();
      return () => { redrawDensity.current = null; };
    }
  }, [
    isLcd,
    isXy,
    isFft,
    size,
    capture,
    scale,
    xyData,
    xySwapAxes,
    fftConfig,
    fftResult,
    view,
    xyView,
    fftView,
    viewMode,
    ytDensity,
    densityCenter,
    densityAreas,
    densityXResolution,
    envelopeStyle,
    persistence,
    persistenceRevision,
    fontScale,
    showCh1,
    showCh2,
    showScales,
    showHoverProbe,
    showDeviceX,
    showDeviceY,
    useVisibleSlice,
    timeZeroMode,
    cursors,
    hoveredCursor,
    hoverProbe,
    showHoverProbe,
    hoveredRemoteHandle,
    remoteDraft,
    remoteState,
    remoteEditable,
    localGroundEditable,
    localCh1ShiftPx,
    localCh2ShiftPx,
    props.theme,
    props.ch1Color,
    props.ch2Color,
    props.mathTraces,
    props.protocolResult,
    props.rawCapture,
    props.measurementCapture,
    props.eresConfig.showRawGhost,
    props.eresBadge,
  ]);

  const localPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const canvas = scopeCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const r = canvas.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };

  const cancelRemoteDraftClear = (): void => {
    if (remoteClearDraftTimerRef.current !== null) {
      clearTimeout(remoteClearDraftTimerRef.current);
      remoteClearDraftTimerRef.current = null;
    }
  };

  const scheduleRemoteDraftClear = (): void => {
    cancelRemoteDraftClear();
    remoteClearDraftTimerRef.current = setTimeout(() => {
      remoteClearDraftTimerRef.current = null;
      setRemoteDraft(null);
    }, 220);
  };

  const sendRemoteHandleValue = (handle: RemoteHandleKind, px: number): void => {
    if (handle === "ch1") {
      props.onRemoteSetVertOffset?.(0, px);
    } else if (handle === "ch2") {
      props.onRemoteSetVertOffset?.(1, px);
    } else {
      props.onRemoteSetTriggerLevelPx?.(px);
    }
  };

  const scheduleRemoteHandleSend = (handle: RemoteHandleKind, px: number, immediate = false): void => {
    const now = performance.now();
    if (immediate || now - remoteSendAtRef.current >= 85) {
      if (remoteThrottleTimerRef.current !== null) {
        clearTimeout(remoteThrottleTimerRef.current);
        remoteThrottleTimerRef.current = null;
      }
      remotePendingRef.current = null;
      remoteSendAtRef.current = now;
      sendRemoteHandleValue(handle, px);
      return;
    }
    remotePendingRef.current = { handle, px };
    if (remoteThrottleTimerRef.current === null) {
      remoteThrottleTimerRef.current = setTimeout(() => {
        remoteThrottleTimerRef.current = null;
        const pending = remotePendingRef.current;
        remotePendingRef.current = null;
        if (pending) {
          remoteSendAtRef.current = performance.now();
          sendRemoteHandleValue(pending.handle, pending.px);
        }
      }, 85 - (now - remoteSendAtRef.current));
    }
  };

  const hitTestRemoteHandle = (px: number, py: number): RemoteHandleKind | null => {
    const ro = remoteOverlayRef.current;
    if ((!ro.groundEditable && !ro.trigEditable) || isXyRef.current || isFftRef.current) return null;
    const rect = plotRectRef.current;
    const curView = viewRef.current;

    // Right-edge Trigger handle ('T') — only editable in active Remote control mode
    if (ro.trigEditable && ro.trigLevelPx !== null && px >= rect.right - 26 && px <= rect.right + 8) {
      const sy = axisToScreen(curView.y, gridPxToUnitY(ro.trigLevelPx));
      if (sy >= 0 && sy <= 1) {
        const ty = rect.top + sy * rect.height;
        if (Math.abs(py - ty) <= 13) return "trig";
      }
    }

    // Left-edge CH1 / CH2 ground handles ('1', '2')
    if (ro.groundEditable && px >= rect.left - 8 && px <= rect.left + 42) {
      const ch1Y =
        showCh1Ref.current && ro.ch1OffsetPx !== null
          ? (() => {
              const sy = axisToScreen(curView.y, gridPxToUnitY(ro.ch1OffsetPx));
              return sy >= 0 && sy <= 1 ? rect.top + sy * rect.height : null;
            })()
          : null;
      const ch2Y =
        showCh2Ref.current && ro.ch2OffsetPx !== null
          ? (() => {
              const sy = axisToScreen(curView.y, gridPxToUnitY(ro.ch2OffsetPx));
              return sy >= 0 && sy <= 1 ? rect.top + sy * rect.height : null;
            })()
          : null;
      const overlap = ch1Y !== null && ch2Y !== null && Math.abs(ch1Y - ch2Y) < 15;
      if (overlap && ch1Y !== null && ch2Y !== null) {
        if (Math.abs(py - ch1Y) <= 13 || Math.abs(py - ch2Y) <= 13) {
          return px >= rect.left + 19 ? "ch2" : "ch1";
        }
      } else {
        const d1 = ch1Y !== null ? Math.abs(py - ch1Y) : Number.POSITIVE_INFINITY;
        const d2 = ch2Y !== null ? Math.abs(py - ch2Y) : Number.POSITIVE_INFINITY;
        if (d1 <= 13 || d2 <= 13) {
          return d1 <= d2 ? "ch1" : "ch2";
        }
      }
    }
    return null;
  };

  const hitTestCursor = (
    px: number,
    py: number,
  ): { xWhich?: "x1" | "x2"; yWhich?: "y1" | "y2"; css: string } => {
    const rect = plotRectRef.current;
    if (px < rect.left || px > rect.right || py < rect.top || py > rect.bottom) {
      return { css: "default" };
    }
    const cur = cursorsRef.current;
    const curView = viewRef.current;

    let bestX: { which: "x1" | "x2"; dist: number } | null = null;
    if (cur.xEnabled) {
      for (const which of ["x1", "x2"] as const) {
        const sx = axisToScreen(curView.x, cur[which]);
        if (sx < 0 || sx > 1) continue;
        const lineX = rect.left + sx * rect.width;
        const dist = Math.abs(lineX - px);
        // Wider hit area on the top grab handle pill
        const threshold = py <= rect.top + 22 ? 28 : 14;
        if (dist <= threshold && (!bestX || dist < bestX.dist)) {
          bestX = { which, dist };
        }
      }
    }

    let bestY: { which: "y1" | "y2"; dist: number } | null = null;
    if (cur.yEnabled) {
      for (const which of ["y1", "y2"] as const) {
        const sy = axisToScreen(curView.y, cur[which]);
        if (sy < 0 || sy > 1) continue;
        const lineY = rect.top + sy * rect.height;
        const dist = Math.abs(lineY - py);
        // Wider hit area on the left grab handle pill
        const threshold = px <= rect.left + 72 ? 16 : 14;
        if (dist <= threshold && (!bestY || dist < bestY.dist)) {
          bestY = { which, dist };
        }
      }
    }

    if (bestX && bestY && bestX.dist <= 14 && bestY.dist <= 14) {
      return { xWhich: bestX.which, yWhich: bestY.which, css: "move" };
    }
    if (bestX && (!bestY || bestX.dist <= bestY.dist)) {
      return { xWhich: bestX.which, css: "ew-resize" };
    }
    if (bestY) {
      return { yWhich: bestY.which, css: "ns-resize" };
    }
    return { css: isUnitView(curView) ? "crosshair" : "grab" };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (isLcd) return;
    const pt = localPoint(e.clientX, e.clientY);
    const rect = plotRectRef.current;
    const curView = viewRef.current;
    const curCursors = cursorsRef.current;

    // Middle or right button always pans
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      clearHoverProbeNow();
      dragRef.current = { kind: "pan", startX: pt.x, startY: pt.y, startView: curView };
      setHoverCursorCss("grabbing");
      return;
    }

    if (e.button !== 0) return;

    // 0. Check direct hit on draggable ground ('1'/'2') or remote trigger ('T') handles
    const remoteHit = hitTestRemoteHandle(pt.x, pt.y);
    if (remoteHit) {
      clearHoverProbeNow();
      const ro = remoteOverlayRef.current;
      const isLocal = Boolean(ro.localMode);
      const nowHit = performance.now();
      const prevRemote = lastRemoteClickRef.current;
      if (prevRemote && prevRemote.handle === remoteHit && nowHit - prevRemote.time <= 320) {
        lastRemoteClickRef.current = null;
        if (remoteThrottleTimerRef.current !== null) {
          clearTimeout(remoteThrottleTimerRef.current);
          remoteThrottleTimerRef.current = null;
        }
        remotePendingRef.current = null;
        cancelRemoteDraftClear();
        setRemoteDraft(null);
        if (isLocal) {
          if (remoteHit === "ch1") props.onLocalTraceShiftChange?.(0, 0);
          else if (remoteHit === "ch2") props.onLocalTraceShiftChange?.(1, 0);
        } else {
          if (remoteHit === "ch1") props.onRemoteRunAction?.(SCOPE_ACT_CENTER_CH1);
          else if (remoteHit === "ch2") props.onRemoteRunAction?.(SCOPE_ACT_CENTER_CH2);
          else props.onRemoteRunAction?.(SCOPE_ACT_TRIG_50PCT);
        }
        return;
      }
      lastRemoteClickRef.current = { handle: remoteHit, time: nowHit };
      e.currentTarget.setPointerCapture(e.pointerId);
      const curPx =
        remoteHit === "ch1"
          ? (ro.ch1OffsetPx ?? 0)
          : remoteHit === "ch2"
            ? (ro.ch2OffsetPx ?? 0)
            : (ro.trigLevelPx ?? 0);
      const basePx =
        remoteHit === "ch1"
          ? curPx - (ro.ch1ShiftPx ?? 0)
          : remoteHit === "ch2"
            ? curPx - (ro.ch2ShiftPx ?? 0)
            : curPx;
      cancelRemoteDraftClear();
      dragRef.current = {
        kind: "remote",
        mode: isLocal ? "local" : "remote",
        handle: remoteHit,
        startY: pt.y,
        basePx,
        lastPx: curPx,
        moved: false,
      };
      setHoveredRemoteHandle(remoteHit);
      setHoverCursorCss("ns-resize");
      return;
    }

    // Double-click detection (300 ms, 8 px) -> reset zoom & restore pre-click cursors
    const now = performance.now();
    const prev = lastClickRef.current;
    if (
      prev &&
      now - prev.time <= 300 &&
      Math.hypot(pt.x - prev.x, pt.y - prev.y) <= 8
    ) {
      lastClickRef.current = null;
      viewRef.current = UNIT_VIEW;
      onActiveViewChangeRef.current(UNIT_VIEW);
      if (preClickCursorsRef.current) {
        cursorsRef.current = preClickCursorsRef.current;
        props.onCursorsChange(preClickCursorsRef.current);
        preClickCursorsRef.current = null;
      }
      return;
    }
    lastClickRef.current = { time: now, x: pt.x, y: pt.y };
    preClickCursorsRef.current = { ...curCursors };

    if (pt.x < rect.left || pt.x > rect.right || pt.y < rect.top || pt.y > rect.bottom) {
      return;
    }

    // 1. Check direct hit on an active measurement cursor line or handle tab
    const hit = hitTestCursor(pt.x, pt.y);
    if (hit.xWhich || hit.yWhich) {
      e.currentTarget.setPointerCapture(e.pointerId);
      clearHoverProbeNow();
      dragRef.current = { kind: "cursor", xWhich: hit.xWhich, yWhich: hit.yWhich };
      setHoveredCursor({ xWhich: hit.xWhich, yWhich: hit.yWhich });
      const next = { ...curCursors };
      if (hit.xWhich) {
        const sx = Math.max(0, Math.min(1, (pt.x - rect.left) / rect.width));
        const xLim = isXyRef.current ? Y_LIMITS : X_LIMITS;
        next[hit.xWhich] = Math.max(xLim.lo, Math.min(xLim.hi, axisToData(curView.x, sx)));
      }
      if (hit.yWhich) {
        const sy = Math.max(0, Math.min(1, (pt.y - rect.top) / rect.height));
        const yLim = isFftRef.current ? X_LIMITS : Y_LIMITS;
        next[hit.yWhich] = Math.max(yLim.lo, Math.min(yLim.hi, axisToData(curView.y, sy)));
      }
      cursorsRef.current = next;
      props.onCursorsChange(next);
      return;
    }

    // 2. If zoomed in, left-dragging anywhere else pans smoothly
    if (!isUnitView(curView)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      clearHoverProbeNow();
      dragRef.current = { kind: "pan", startX: pt.x, startY: pt.y, startView: curView };
      setHoverCursorCss("grabbing");
      return;
    }

    // 3. When unzoomed and cursors are enabled, clicking snaps the nearest cursor line
    if (curCursors.xEnabled || curCursors.yEnabled) {
      let dX = Number.POSITIVE_INFINITY;
      let dY = Number.POSITIVE_INFINITY;
      let candX: "x1" | "x2" | undefined;
      let candY: "y1" | "y2" | undefined;
      if (curCursors.xEnabled) {
        for (const w of ["x1", "x2"] as const) {
          const sx = axisToScreen(curView.x, curCursors[w]);
          const dist = Math.abs(rect.left + sx * rect.width - pt.x);
          if (dist < dX) {
            dX = dist;
            candX = w;
          }
        }
      }
      if (curCursors.yEnabled) {
        for (const w of ["y1", "y2"] as const) {
          const sy = axisToScreen(curView.y, curCursors[w]);
          const dist = Math.abs(rect.top + sy * rect.height - pt.y);
          if (dist < dY) {
            dY = dist;
            candY = w;
          }
        }
      }
      const xWhich = dX <= dY ? candX : undefined;
      const yWhich = dX > dY ? candY : undefined;
      if (xWhich || yWhich) {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { kind: "cursor", xWhich, yWhich };
        setHoveredCursor({ xWhich, yWhich });
        const next = { ...curCursors };
        if (xWhich) {
          const sx = Math.max(0, Math.min(1, (pt.x - rect.left) / rect.width));
          const xLim = isXyRef.current ? Y_LIMITS : X_LIMITS;
          next[xWhich] = Math.max(xLim.lo, Math.min(xLim.hi, axisToData(curView.x, sx)));
        }
        if (yWhich) {
          const sy = Math.max(0, Math.min(1, (pt.y - rect.top) / rect.height));
          const yLim = isFftRef.current ? X_LIMITS : Y_LIMITS;
          next[yWhich] = Math.max(yLim.lo, Math.min(yLim.hi, axisToData(curView.y, sy)));
        }
        cursorsRef.current = next;
        props.onCursorsChange(next);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (isLcd) return;
    const pt = localPoint(e.clientX, e.clientY);
    const rect = plotRectRef.current;
    const drag = dragRef.current;

    if (!drag) {
      const rHit = hitTestRemoteHandle(pt.x, pt.y);
      if (rHit) {
        setHoveredRemoteHandle(rHit);
        setHoveredCursor(null);
        scheduleHoverProbe(null);
        setHoverCursorCss("ns-resize");
        return;
      }
      setHoveredRemoteHandle((prev) => (prev !== null ? null : prev));
      const hit = hitTestCursor(pt.x, pt.y);
      setHoverCursorCss(hit.css);
      setHoveredCursor((prev) => {
        if (prev?.xWhich === hit.xWhich && prev?.yWhich === hit.yWhich) return prev;
        return hit.xWhich || hit.yWhich ? { xWhich: hit.xWhich, yWhich: hit.yWhich } : null;
      });
      const inPlot = pt.x >= rect.left && pt.x <= rect.right && pt.y >= rect.top && pt.y <= rect.bottom;
      if (
        !showHoverProbeRef.current ||
        !captureRef.current ||
        !inPlot ||
        hit.xWhich ||
        hit.yWhich
      ) {
        scheduleHoverProbe(null);
      } else {
        scheduleHoverProbe({
          sx: Math.max(0, Math.min(1, (pt.x - rect.left) / Math.max(1, rect.width))),
          sy: Math.max(0, Math.min(1, (pt.y - rect.top) / Math.max(1, rect.height))),
        });
      }
      return;
    }

    if (drag.kind === "remote") {
      if (!drag.moved && Math.abs(pt.y - drag.startY) < 2) {
        return;
      }
      drag.moved = true;
      const sy = Math.max(0, Math.min(1, (pt.y - rect.top) / Math.max(1, rect.height)));
      const nextPx = unitYToGridPx(axisToData(viewRef.current.y, sy));
      if (nextPx !== drag.lastPx) {
        drag.lastPx = nextPx;
        if (drag.mode === "local") {
          if (drag.handle === "ch1" || drag.handle === "ch2") {
            props.onLocalTraceShiftChange?.(drag.handle === "ch1" ? 0 : 1, nextPx - drag.basePx);
          }
        } else {
          setRemoteDraft({ handle: drag.handle, px: nextPx });
          scheduleRemoteHandleSend(drag.handle, nextPx, false);
        }
      }
      return;
    }

    if (drag.kind === "pan") {
      const dx = -((pt.x - drag.startX) / Math.max(1, rect.width)) * axisSpan(drag.startView.x);
      const dy = -((pt.y - drag.startY) / Math.max(1, rect.height)) * axisSpan(drag.startView.y);
      const xLim = isXyRef.current ? Y_LIMITS : X_LIMITS;
      const yLim = isFftRef.current ? X_LIMITS : Y_LIMITS;
      const nextView: PlotView = {
        x: panAxis(drag.startView.x, dx, xLim),
        y: panAxis(drag.startView.y, dy, yLim),
      };
      viewRef.current = nextView;
      onActiveViewChangeRef.current(nextView);
      return;
    }

    const curView = viewRef.current;
    const next = { ...cursorsRef.current };
    if (drag.xWhich) {
      const sx = Math.max(0, Math.min(1, (pt.x - rect.left) / rect.width));
      const xLim = isXyRef.current ? Y_LIMITS : X_LIMITS;
      next[drag.xWhich] = Math.max(xLim.lo, Math.min(xLim.hi, axisToData(curView.x, sx)));
    }
    if (drag.yWhich) {
      const sy = Math.max(0, Math.min(1, (pt.y - rect.top) / rect.height));
      const yLim = isFftRef.current ? X_LIMITS : Y_LIMITS;
      next[drag.yWhich] = Math.max(yLim.lo, Math.min(yLim.hi, axisToData(curView.y, sy)));
    }
    cursorsRef.current = next;
    props.onCursorsChange(next);
  };

  const handlePointerUp = (): void => {
    const prev = dragRef.current;
    dragRef.current = null;
    if (prev?.kind === "remote") {
      if (prev.mode === "remote") {
        if (prev.moved) {
          scheduleRemoteHandleSend(prev.handle, prev.lastPx, true);
          scheduleRemoteDraftClear();
        } else {
          setRemoteDraft(null);
        }
      }
    }
    setHoverCursorCss(isUnitView(viewRef.current) ? "crosshair" : "grab");
  };

  const handlePointerLeave = (): void => {
    clearHoverProbeNow();
    if (!dragRef.current) {
      setHoveredCursor(null);
      setHoveredRemoteHandle(null);
    }
  };

  const showPinnedBar = Boolean(props.showBigReadouts && capture && !isLcd);
  const hasTopStrip = Boolean(
    (showPinnedBar && capture) || props.miniDmmSlot || props.remoteControlSlot,
  );

  const yLimits = isFft ? X_LIMITS : Y_LIMITS;
  const yMinSpan = isFft ? 0.05 : 8 / 200;
  const yMaxSpan = yLimits.hi - yLimits.lo;
  const curYSpan = axisSpan(currentPlotView.y);
  const vertZoomFactor = 1 / Math.max(1e-6, curYSpan);
  const vertSliderValue = Math.round(axisSpanToSlider(curYSpan, yMinSpan, yMaxSpan) * 1000);
  const vertZoomLabel = `${vertZoomFactor >= 10 ? vertZoomFactor.toFixed(0) : vertZoomFactor.toFixed(1)}×`;

  const applyVertViewY = (nextY: AxisView): void => {
    const nextView: PlotView = { ...viewRef.current, y: nextY };
    viewRef.current = nextView;
    onActiveViewChangeRef.current(nextView);
  };

  const isPip = Boolean(props.pipMode);

  return (
    <div className={`viewport-col ${isPip ? "pip-viewport-col" : ""}`} inert={props.inert}>
      {!isPip && hasTopStrip && (
        <div className="viewport-top-strip">
          {showPinnedBar && capture ? (
            <PinnedMetricsBar
              capture={props.measurementCapture ?? capture}
              scale={scale}
              plotMode={plotMode}
              xyData={xyData}
              fftResult={fftResult}
              showCh1={showCh1}
              showCh2={showCh2}
              useVisibleSlice={useVisibleSlice}
              eresConfig={props.eresConfig}
              theme={props.theme}
              mathTraces={props.mathTraces}
              cursors={cursors}
              pinnedMetrics={props.pinnedMetrics}
              rightSlot={props.miniDmmSlot}
              onToggleMetric={props.onTogglePinnedMetric}
            />
          ) : (
            props.miniDmmSlot && (
              <div className="hud-strip">
                <div className="hud-cards">{props.miniDmmSlot}</div>
              </div>
            )
          )}

          {props.remoteControlSlot}
        </div>
      )}

      {!isPip && capture && !isLcd && !isXy && !isFft && !isUnitView(view) && (() => {
        const pal = getScopePalette(props.theme, props.ch1Color, props.ch2Color);
        const trigUnitX = captureTriggerUnitX(capture, scale, useVisibleSlice);
        const trigSrc = remoteState
          ? remoteOverlay.trigSource
          : capture.scopeState?.triggerSource === "CH2"
            ? 1
            : 0;
        const trigColor = trigSrc === 1 ? pal.ch2 : pal.ch1;
        return (
          <ZoomMinimap
            capture={capture}
            view={view}
            showCh1={showCh1}
            showCh2={showCh2}
            useVisibleSlice={useVisibleSlice}
            cursors={cursors}
            theme={props.theme}
            ch1Color={props.ch1Color}
            ch2Color={props.ch2Color}
            mathTraces={props.mathTraces}
            triggerUnitX={trigUnitX}
            triggerColor={trigColor}
            onViewChange={props.onViewChange}
          />
        );
      })()}

      <div className="canvas-stage-row">
        {!isPip && showRemoteRails && remoteState && (() => {
          const pal = getScopePalette(props.theme, props.ch1Color, props.ch2Color);
          return (
            <RemoteAxisRail
              side="left"
              state={remoteState}
              ch1Color={pal.ch1}
              ch2Color={pal.ch2}
              draft={remoteDraft}
              onDraftChange={setRemoteDraft}
              onScheduleSend={scheduleRemoteHandleSend}
              onScheduleDraftClear={scheduleRemoteDraftClear}
              onCancelDraftClear={cancelRemoteDraftClear}
              onRunAction={props.onRemoteRunAction}
            />
          );
        })()}
        <div
          ref={stageRef}
          className={`canvas-stage ${dragOver ? "drag-over" : ""}`}
        data-tour="stage"
        data-help="viewport-gestures"
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files.length > 0) {
            props.onFilesDropped(e.dataTransfer.files);
          }
        }}
      >
        {isLcd ? (
          <canvas
            ref={lcdCanvasRef}
            className="lcd-canvas"
            style={{
              width: Math.round(lcdWidth * effLcdScale),
              height: Math.round(lcdHeight * effLcdScale),
              transform: `translate(${lcdPan.x}px, ${lcdPan.y}px)`,
              cursor: lcdPanDragRef.current ? "grabbing" : "grab",
            }}
            title="Wheel to zoom · Drag to pan · Double-click to Fit"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              lcdPanDragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origPanX: lcdPan.x,
                origPanY: lcdPan.y,
              };
            }}
            onPointerMove={(e) => {
              const d = lcdPanDragRef.current;
              if (!d) return;
              setLcdPan({
                x: d.origPanX + (e.clientX - d.startX),
                y: d.origPanY + (e.clientY - d.startY),
              });
            }}
            onPointerUp={() => {
              lcdPanDragRef.current = null;
            }}
            onPointerCancel={() => {
              lcdPanDragRef.current = null;
            }}
            onDoubleClick={() => {
              setLcdZoom("fit");
              setLcdPan({ x: 0, y: 0 });
            }}
          />
        ) : (
          <canvas
            ref={scopeCanvasRef}
            className="scope-canvas"
            style={{ cursor: hoverCursorCss }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={handlePointerLeave}
            onContextMenu={(e) => e.preventDefault()}
          />
        )}
        {showEmptyWelcome && !dragOver && !props.tourOpen && (
          <div className="stage-welcome-wrap">
            <div className="stage-welcome-card">
              <div className="stage-welcome-head">
                <h2>{props.tourSeen ? "Ready for a capture" : "Welcome to zeebench"}</h2>
                {!props.tourSeen && <span className="stage-welcome-pill">New here?</span>}
              </div>
              <p className="stage-welcome-sub">
                {props.connected
                  ? props.openOscConnected
                    ? "OpenOSC connected. Capture a waveform or start a live preview."
                    : "Scope connected — grab a waveform or screenshot, or take a quick tour of this UI."
                  : props.transportAvailable
                    ? `Connect a Zeeweii scope via ${props.transportMode === "webserial" ? "Web Serial" : "WebUSB"}, take a short introduction to this UI, or load a waveform.`
                    : "Web Serial / WebUSB requires Chrome or Edge — take a short UI tour, try demo traces, or open a saved file."}
              </p>

              <div className="stage-welcome-primary">
                {props.connected ? (
                  <>
                    <button
                      type="button"
                      className="primary"
                      disabled={props.busy}
                      onClick={props.onCaptureFpga}
                    >
                      {props.openOscConnected ? "Capture Waveform" : "FPGA Capture"}
                    </button>
                    {!props.openOscConnected && <button
                      type="button"
                      disabled={props.busy}
                      onClick={props.onCaptureLcd}
                    >
                      LCD Screenshot
                    </button>}
                  </>
                ) : (
                  <button
                    type="button"
                    className="primary"
                    disabled={!props.transportAvailable || props.busy}
                    onClick={props.onConnect}
                  >
                    {props.transportMode === "webserial"
                      ? "Select & Connect Serial"
                      : "Select & Connect USB"}
                  </button>
                )}
                <button
                  type="button"
                  className={!props.tourSeen ? "tour-propose-btn" : ""}
                  onClick={props.onStartTour}
                >
                  Start UI Tour
                </button>
              </div>

              <div className="stage-welcome-secondary">
                <button type="button" className="ghost" onClick={props.onOpenDemos}>
                  Try Demo Traces
                </button>
                <span className="stage-welcome-sep" aria-hidden="true">
                  ·
                </span>
                <input
                  ref={emptyFileInputRef}
                  type="file"
                  multiple
                  accept={CAPTURE_FILE_ACCEPT}
                  style={{ display: "none" }}
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      props.onFilesDropped(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />
                <button
                  type="button"
                  className="ghost"
                  onClick={() => emptyFileInputRef.current?.click()}
                >
                  Open Saved File…
                </button>
              </div>

              <div className="stage-welcome-foot">
                Or drop <code>.zbs</code> · <code>.sr</code> · <code>.zwcap</code> · <code>.bin</code> · <code>.txt</code> ·{" "}
                <code>.zwshot</code> · <code>.zwdump</code> · <code>.zwenv</code> ·{" "}
                <code>.zwflsh</code> · <code>.fls</code> · <code>.zip</code> onto this grid
              </div>
              <div className="stage-welcome-legal">
                Provided &ldquo;as is&rdquo; — use at your own risk · Runs locally in your browser ·{" "}
                <button
                  type="button"
                  className="legal-inline-btn"
                  onClick={() => props.onOpenLegal("disclaimer")}
                >
                  Disclaimer
                </button>{" "}
                ·{" "}
                <button
                  type="button"
                  className="legal-inline-btn"
                  onClick={() => props.onOpenLegal("privacy")}
                >
                  Privacy &amp; Analytics
                </button>
              </div>
            </div>
          </div>
        )}
        {!isLcd && !showEmptyWelcome && showVertScaleSlider && (
          <div
            className="vert-scale-overlay"
            role="group"
            aria-label="Vertical scale"
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="vert-scale-step"
              aria-label="Zoom in vertical scale"
              title="Zoom in vertical scale"
              onClick={() => applyVertViewY(zoomAxisAt(viewRef.current.y, 0.5, 1 / 1.25, yMinSpan, yLimits))}
            >
              +
            </button>
            <input
              type="range"
              className="vert-scale-slider"
              min={0}
              max={1000}
              step={1}
              value={vertSliderValue}
              aria-label="Vertical scale"
              aria-valuetext={vertZoomLabel}
              title="Drag to change vertical scale · Double-click to reset to 1×"
              onChange={(e) => {
                const span = sliderToAxisSpan(Number(e.target.value) / 1000, yMinSpan, yMaxSpan);
                applyVertViewY(setAxisSpanCentered(viewRef.current.y, span, yMinSpan, yLimits));
              }}
              onDoubleClick={() => applyVertViewY(UNIT_AXIS)}
            />
            <button
              type="button"
              className="vert-scale-step"
              aria-label="Zoom out vertical scale"
              title="Zoom out vertical scale"
              onClick={() => applyVertViewY(zoomAxisAt(viewRef.current.y, 0.5, 1.25, yMinSpan, yLimits))}
            >
              −
            </button>
            <button
              type="button"
              className="vert-scale-readout"
              disabled={isUnitAxis(currentPlotView.y)}
              title="Reset vertical scale to 1×"
              onClick={() => applyVertViewY(UNIT_AXIS)}
            >
              {vertZoomLabel}
            </button>
          </div>
        )}
        {!isPip && props.focusMode && (
          <div className="focus-controls" role="group" aria-label="Focus controls">
            {props.focusActions}
            {!isLcd && (
              <>
                <button type="button" className="ch1-dot" aria-pressed={showCh1} onClick={() => props.onToggleCh1(!showCh1)}>CH1</button>
                <button type="button" className="ch2-dot" aria-pressed={showCh2} disabled={!capture?.ch2} onClick={() => props.onToggleCh2(!showCh2)}>CH2</button>
                <button
                  type="button"
                  className={`vert-scale-toggle ${showVertScaleSlider ? "primary" : ""}`}
                  aria-label="Vertical scale slider"
                  aria-pressed={showVertScaleSlider}
                  title="Toggle vertical scale slider (zoom Y axis without Alt)"
                  onClick={() => setShowVertScaleSlider((v) => !v)}
                >
                  <VertScaleIcon />
                </button>
              </>
            )}
            <button
              type="button"
              disabled={isLcd ? lcdZoom === "fit" && lcdPan.x === 0 && lcdPan.y === 0 : isUnitView(currentPlotView)}
              onClick={() => {
                if (isLcd) {
                  setLcdZoom("fit");
                  setLcdPan({ x: 0, y: 0 });
                } else {
                  onActiveViewChangeRef.current(UNIT_VIEW);
                }
              }}
            >
              Reset Zoom
            </button>
            {props.fullscreenAvailable && (
              <button type="button" aria-pressed={props.fullscreen} onClick={props.onToggleFullscreen}>
                {props.fullscreen ? "Exit Fullscreen" : "Fullscreen"}
              </button>
            )}
            {props.pipAvailable && props.onOpenPip && (
              <button
                type="button"
                title="Open floating Picture-in-Picture window"
                data-tour="pip-pop-out"
                onClick={props.onOpenPip}
              >
                Pop out
              </button>
            )}
            <button
              type="button"
              title={props.focusShortcut ? `Focus Mode (${props.focusShortcut})` : "Focus Mode"}
              aria-pressed={props.focusMode}
              onClick={props.onToggleFocusMode}
            >
              Exit Focus
            </button>
            {(props.focusLiveStatus || props.fullscreenError) && (
              <div className="focus-feedback">
                {props.focusLiveStatus && <div role="status">{props.focusLiveStatus}</div>}
                {props.fullscreenError && <div role="status">{props.fullscreenError}</div>}
              </div>
            )}
          </div>
        )}
        {dragOver && (
          <div className="drop-overlay">
            Drop .zbs / .sr / .zwcap / .bin / .txt / .zwshot / .zwdump / .zwenv / .zwflsh / .fls / .zip file
          </div>
        )}
        </div>
        {!isPip && showRemoteRails && remoteState && (() => {
          const pal = getScopePalette(props.theme, props.ch1Color, props.ch2Color);
          return (
            <RemoteAxisRail
              side="right"
              state={remoteState}
              ch1Color={pal.ch1}
              ch2Color={pal.ch2}
              draft={remoteDraft}
              onDraftChange={setRemoteDraft}
              onScheduleSend={scheduleRemoteHandleSend}
              onScheduleDraftClear={scheduleRemoteDraftClear}
              onCancelDraftClear={cancelRemoteDraftClear}
              onRunAction={props.onRemoteRunAction}
            />
          );
        })()}
      </div>

      {!isPip && <div ref={viewportControlsRef} className="viewport-controls" data-tour="viewport-controls" data-help="viewport">
        {isLcd ? (
          <>
          <div className="viewport-controls-row">
            <div className="viewport-controls-row-inner" ref={controlsContentRef}>
              <span className="status-mono">
                LCD {lcdWidth}×{lcdHeight} ({effLcdScale.toFixed(1)}×)
              </span>
              <div className="sep" />
              <button
                className={lcdZoom === "fit" ? "primary" : ""}
                onClick={() => {
                  setLcdZoom("fit");
                  setLcdPan({ x: 0, y: 0 });
                }}
              >
                Fit
              </button>
              {[1, 2, 3, 4].map((scaleVal) => (
                <button
                  key={scaleVal}
                  className={
                    lcdZoom !== "fit" && Math.abs(lcdZoom - scaleVal) < 0.05 ? "primary" : ""
                  }
                  onClick={() => {
                    setLcdZoom(scaleVal);
                    setLcdPan({ x: 0, y: 0 });
                  }}
                >
                  {scaleVal}×
                </button>
              ))}
              {(lcdPan.x !== 0 || lcdPan.y !== 0) && (
                <button onClick={() => setLcdPan({ x: 0, y: 0 })}>Center</button>
              )}
            </div>
          </div>
          {waveformHistory && (
            historyFitsInline ? (
              <>
                <div className="sep" />
                <WaveformHistoryBar {...waveformHistory} inline />
              </>
            ) : (
              <button
                type="button"
                className={waveformHistory.reviewedFrame ? "primary" : ""}
                aria-expanded={historyExpanded}
                title={historyExpanded ? "Collapse waveform history bar" : "Expand waveform history bar"}
                onClick={() => setHistoryExpanded((v) => !v)}
              >
                {formatHistoryToggleLabel(waveformHistory.frames, waveformHistory.reviewedFrame)}
              </button>
            )
          )}
          <div className="viewport-controls-end" ref={controlsEndRef}>
            {props.pipAvailable && props.onOpenPip && (
              <button
                type="button"
                title="Open floating Picture-in-Picture window"
                data-tour={props.focusMode ? undefined : "pip-pop-out"}
                onClick={props.onOpenPip}
              >
                Pop out
              </button>
            )}
            <button
              type="button"
              title={props.focusShortcut ? `Focus Mode (${props.focusShortcut})` : "Focus Mode"}
              aria-pressed={props.focusMode}
              onClick={props.onToggleFocusMode}
            >
              Focus
            </button>
          </div>
        </>
        ) : (
          <>
            <div className="viewport-controls-row" role="group" aria-label="Quick waveform controls">
              <div className="viewport-controls-row-inner" ref={controlsContentRef}>
              <div className="ch-toggle-group" data-help="viewport-channels">
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={showCh1}
                    onChange={(e) => props.onToggleCh1(e.target.checked)}
                  />
                  <span className="ch1-dot">CH1</span>
                </label>
                <ChannelColorPicker
                  channel="CH1"
                  value={props.ch1Color}
                  theme={props.theme}
                  onChange={props.onCh1ColorChange}
                />
              </div>
              <div className="ch-toggle-group" data-help="viewport-channels">
                <label className={`check-label ${!capture?.ch2 ? "disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={showCh2}
                    disabled={!capture?.ch2}
                    onChange={(e) => props.onToggleCh2(e.target.checked)}
                  />
                  <span className="ch2-dot">CH2</span>
                </label>
                <ChannelColorPicker
                  channel="CH2"
                  value={props.ch2Color}
                  theme={props.theme}
                  onChange={props.onCh2ColorChange}
                />
              </div>
              {!isFft && props.mathChannels.map((mc, idx) => {
                const defHex = getDefaultMathColor(idx, props.theme);
                const effHex = mc.color ?? defHex;
                const displayName = props.mathChannels.length === 1 ? "Math" : mc.name;
                return (
                  <div key={mc.id} className="ch-toggle-group" data-help="math">
                    <label
                      className="check-label"
                      title={`Toggle ${mc.name} (${getMathOpDef(mc.op).label}) — configure in right sidebar`}
                    >
                      <input
                        type="checkbox"
                        checked={mc.enabled}
                        onChange={(e) => props.onToggleMathChannel(mc.id, e.target.checked)}
                      />
                      <span className="math-dot" style={{ color: effHex }}>
                        {displayName}
                      </span>
                    </label>
                    <ChannelColorPicker
                      channel={mc.name}
                      value={mc.color}
                      defaultColor={defHex}
                      theme={props.theme}
                      onChange={(color) => props.onMathChannelColorChange(mc.id, color)}
                    />
                  </div>
                );
              })}

              <div className="plot-mode-group" role="group" aria-label="Plot mode" data-help="viewport-modes">
                <button
                  type="button"
                  className={plotMode === "yt" ? "primary" : ""}
                  aria-pressed={plotMode === "yt"}
                  onClick={() => props.onPlotModeChange("yt")}
                >
                  Y-T
                </button>
                <button
                  type="button"
                  className={isXy ? "primary" : ""}
                  aria-pressed={isXy}
                  disabled={Boolean(capture?.timing && (capture.kind === "live-envelope" || !capture.ch1 || !capture.ch2))}
                  title="Plot CH1 vs CH2 for phase and I–V curves"
                  onClick={() => props.onPlotModeChange("xy")}
                >
                  XY
                </button>
                <button
                  type="button"
                  className={isFft ? "primary" : ""}
                  aria-pressed={isFft}
                  disabled={Boolean(capture?.timing && capture.kind === "live-envelope")}
                  title="FFT Spectrum Analyzer"
                  onClick={() => props.onPlotModeChange("fft")}
                >
                  FFT
                </button>
              </div>

              <ViewportPopover
                label="Cursors"
                help="viewport-cursors"
                trigger={<>Cursors <span aria-hidden="true">▾</span></>}
                buttonClassName={cursors.xEnabled || cursors.yEnabled ? "primary" : undefined}
              >
                {() => (
                  <>
                    <label className="check-label" title={isFft ? "Show draggable frequency cursors (X1/X2)" : isXy ? "Show draggable horizontal voltage cursors (X1/X2)" : "Show draggable time measurement cursors (X1/X2)"}>
                      <input
                        type="checkbox"
                        checked={cursors.xEnabled}
                        onChange={(e) => props.onCursorsChange({ ...cursors, xEnabled: e.target.checked })}
                      />
                      <span className="pink-dot">{isFft ? "Freq X" : "Cursor X"}</span>
                    </label>
                    <label className="check-label" title={isFft ? "Show draggable amplitude cursors (Y1/Y2)" : "Show draggable voltage measurement cursors (Y1/Y2)"}>
                      <input
                        type="checkbox"
                        checked={cursors.yEnabled}
                        onChange={(e) => props.onCursorsChange({ ...cursors, yEnabled: e.target.checked })}
                      />
                      <span className="pink-dot">{isFft ? "Level Y" : "Cursor Y"}</span>
                    </label>
                    <label
                      className="check-label"
                      title={
                        isFft
                          ? "Show live frequency & amplitude readout under the pointer"
                          : isXy
                            ? "Show live X/Y voltage readout under the pointer"
                            : "Show live time & voltage readout under the pointer"
                      }
                    >
                      <input
                        type="checkbox"
                        checked={showHoverProbe}
                        onChange={(e) => props.onToggleHoverProbe(e.target.checked)}
                      />
                      Hover Probe
                    </label>
                  </>
                )}
              </ViewportPopover>

              {!isXy && !isFft && !(capture?.timing && capture.kind === "live-envelope") && (
                <button
                  type="button"
                  className={props.protocolConfig.enabled ? "primary" : ""}
                  aria-pressed={props.protocolConfig.enabled}
                  title={`Toggle Protocol Decoder (${PROTOCOL_LABELS[props.protocolConfig.protocol]}) — configure in right sidebar`}
                  data-help="protocol-decoder"
                  onClick={() => props.onToggleProtocol(!props.protocolConfig.enabled)}
                >
                  {props.protocolConfig.enabled
                    ? `Decode: ${PROTOCOL_LABELS[props.protocolConfig.protocol]}`
                    : "Decode"}
                </button>
              )}

              {!envelopeOnly && (() => {
                const eresActive = isEresActive(props.eresConfig);
                const srHz = resolveCaptureSampleRateHz(props.rawCapture, scale);
                const fc1 = estimateEresCutoffHz(props.eresConfig.ch1Bits, srHz);
                const fc2 = estimateEresCutoffHz(props.eresConfig.ch2Bits, srHz);
                const hasRawCh1 = props.rawCapture?.ch1?.kind === "raw";
                const hasRawCh2 = props.rawCapture?.ch2?.kind === "raw";
                const triggerTag =
                  props.eresConfig.ch1Bits > 0 && props.eresConfig.ch2Bits > 0
                    ? props.eresConfig.ch1Bits === props.eresConfig.ch2Bits
                      ? getEresLevel(props.eresConfig.ch1Bits).shortLabel
                      : `${getEresLevel(props.eresConfig.ch1Bits).shortLabel}/${getEresLevel(props.eresConfig.ch2Bits).shortLabel}`
                    : props.eresConfig.ch1Bits > 0
                      ? `CH1 ${getEresLevel(props.eresConfig.ch1Bits).shortLabel}`
                      : props.eresConfig.ch2Bits > 0
                        ? `CH2 ${getEresLevel(props.eresConfig.ch2Bits).shortLabel}`
                        : null;
                return (
                  <ViewportPopover
                    label="Resolution Enhancement (ERES)"
                    tour="eres-filter"
                    help="viewport-display"
                    trigger={<>{triggerTag ? `Filter: ${triggerTag}` : "Filter"} <span aria-hidden="true">▾</span></>}
                    buttonClassName={eresActive ? "primary" : undefined}
                    panelClassName="display-popover filter-popover"
                  >
                    {() => (
                      <>
                        <div className="filter-popover-head">
                          <strong>Resolution Enhancement (ERES)</strong>
                          <span className="display-note">Zero-phase low-pass smoothing</span>
                        </div>
                        <div className="filter-row">
                          <span className="ch1-dot">CH1</span>
                          <select
                            aria-label="CH1 ERES filter level"
                            value={props.eresConfig.ch1Bits}
                            disabled={Boolean(props.rawCapture && !hasRawCh1)}
                            onChange={(e) =>
                              props.onEresConfigChange({
                                ...props.eresConfig,
                                ch1Bits: normalizeEresBits(Number(e.target.value)),
                              })
                            }
                          >
                            {ERES_LEVELS.map((lvl) => (
                              <option key={lvl.bits} value={lvl.bits}>
                                {lvl.label}
                              </option>
                            ))}
                          </select>
                          {fc1 !== null && (
                            <span className="filter-cutoff" title="Estimated -3 dB cutoff frequency">
                              −3dB {formatFreq(fc1)}
                            </span>
                          )}
                        </div>
                        <div className="filter-row">
                          <span className="ch2-dot">CH2</span>
                          <select
                            aria-label="CH2 ERES filter level"
                            value={props.eresConfig.ch2Bits}
                            disabled={!hasRawCh2}
                            onChange={(e) =>
                              props.onEresConfigChange({
                                ...props.eresConfig,
                                ch2Bits: normalizeEresBits(Number(e.target.value)),
                              })
                            }
                          >
                            {ERES_LEVELS.map((lvl) => (
                              <option key={lvl.bits} value={lvl.bits}>
                                {lvl.label}
                              </option>
                            ))}
                          </select>
                          {fc2 !== null && (
                            <span className="filter-cutoff" title="Estimated -3 dB cutoff frequency">
                              −3dB {formatFreq(fc2)}
                            </span>
                          )}
                        </div>
                        <label
                          className="check-label"
                          title="When enabled, cursors, auto-measurements, XY, FFT, Math, Decode, and CSV export use the filtered waveform"
                        >
                          <input
                            type="checkbox"
                            checked={props.eresConfig.applyToMeasurements}
                            onChange={(e) =>
                              props.onEresConfigChange({
                                ...props.eresConfig,
                                applyToMeasurements: e.target.checked,
                              })
                            }
                          />
                          Apply to measurements &amp; cursors
                        </label>
                        <label
                          className="check-label"
                          title="Draw the unfiltered raw trace faintly underneath the filtered trace"
                        >
                          <input
                            type="checkbox"
                            checked={props.eresConfig.showRawGhost}
                            onChange={(e) =>
                              props.onEresConfigChange({
                                ...props.eresConfig,
                                showRawGhost: e.target.checked,
                              })
                            }
                          />
                          Show faint raw trace
                        </label>
                        {eresActive && (
                          <div className="display-option-row">
                            <button
                              type="button"
                              onClick={() =>
                                props.onEresConfigChange({
                                  ...props.eresConfig,
                                  ch1Bits: 0,
                                  ch2Bits: 0,
                                })
                              }
                            >
                              Reset Filter
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </ViewportPopover>
                );
              })()}

              <button
                type="button"
                className={`vert-scale-toggle ${showVertScaleSlider ? "primary" : ""}`}
                aria-label="Vertical scale slider"
                aria-pressed={showVertScaleSlider}
                title="Toggle vertical scale slider (zoom Y axis without Alt)"
                onClick={() => setShowVertScaleSlider((v) => !v)}
              >
                <VertScaleIcon />
              </button>

              {!isUnitView(currentPlotView) && (
                <button type="button" onClick={() => onActiveViewChangeRef.current(UNIT_VIEW)}>Reset Zoom</button>
              )}
              </div>
            </div>
            {densityNotes.length > 0 && (
              <span className="status-mono viewport-density-note" role="status" title={densityNotes.join(" · ")}>
                {densityNotes.join(" · ")}
              </span>
            )}
            {waveformHistory && (
              historyFitsInline ? (
                <>
                  <div className="sep" />
                  <WaveformHistoryBar {...waveformHistory} inline />
                </>
              ) : (
                <button
                  type="button"
                  className={waveformHistory.reviewedFrame ? "primary" : ""}
                  aria-expanded={historyExpanded}
                  title={historyExpanded ? "Collapse waveform history bar" : "Expand waveform history bar"}
                  onClick={() => setHistoryExpanded((v) => !v)}
                >
                  {formatHistoryToggleLabel(waveformHistory.frames, waveformHistory.reviewedFrame)}
                </button>
              )
            )}
            <div className="viewport-controls-end" ref={controlsEndRef}>
            <ViewportPopover
              label="Display"
              help="viewport-display"
              trigger={<>Display <span aria-hidden="true">▾</span></>}
              panelClassName="display-popover"
              tour={previewFeaturesEnabled && plotMode === "yt" ? "density-view" : undefined}
            >
              {() => (
                <>
                  {isFft ? (
                    <>
                      <select
                        aria-label="FFT window function"
                        value={fftConfig.window}
                        title="FFT window function"
                        onChange={(e) =>
                          props.onFftConfigChange({
                            ...fftConfig,
                            window: e.target.value as FftWindowKind,
                          })
                        }
                      >
                        {FFT_WINDOWS.map((w) => (
                          <option key={w.kind} value={w.kind}>
                            Win: {w.shortLabel}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="FFT magnitude unit"
                        value={fftConfig.unit}
                        title="FFT vertical magnitude unit"
                        onChange={(e) =>
                          props.onFftConfigChange({
                            ...fftConfig,
                            unit: e.target.value as FftUnit,
                          })
                        }
                      >
                        <option value="dbv">dBV</option>
                        <option value="dbm">dBm ({fftConfig.impedanceOhm}Ω)</option>
                        <option value="vrms">Vrms</option>
                      </select>
                      <button
                        type="button"
                        className={fftConfig.freqScale === "log" ? "primary" : ""}
                        title="Toggle Linear vs Logarithmic frequency axis"
                        onClick={() =>
                          props.onFftConfigChange({
                            ...fftConfig,
                            freqScale: fftConfig.freqScale === "log" ? "linear" : "log",
                          })
                        }
                      >
                        {fftConfig.freqScale === "log" ? "Log Hz" : "Lin Hz"}
                      </button>
                    </>
                  ) : !envelopeOnly && (
                    <>
                      <select
                        aria-label="Waveform view mode"
                        value={waveformView}
                        title={ytDensity ? "Density counts raw samples from one sweep and highlights the lowest and highest samples in each column" : undefined}
                        onChange={(e) => props.onWaveformViewChange(e.target.value as WaveformView)}
                      >
                        {waveformViewChoices(plotMode, previewFeaturesEnabled).map(({ value, label }) => (
                          <option key={value} value={value}>View: {label}</option>
                        ))}
                      </select>
                      {ytDensity && (
                        <fieldset className="display-density">
                          <legend>Density</legend>
                          <div className="display-option-row">
                            <button
                              type="button"
                              className={densityAreas ? "primary" : ""}
                              aria-pressed={densityAreas}
                              title="Fill between nearby samples within each column’s measured range. Turn off to show dots."
                              onClick={() => props.onDensityAreasChange(!densityAreas)}
                            >
                              Areas
                            </button>
                            <select
                              aria-label="Density centre"
                              value={densityCenter}
                              title="Centre line for each column. Average is the arithmetic mean and can lie between occupied levels."
                              onChange={(e) => props.onDensityCenterChange(normalizeDensityCenter(e.target.value))}
                            >
                              <option value="median">Centre: Median</option>
                              <option value="average">Centre: Average</option>
                              <option value="mode">Centre: Mode</option>
                              <option value="off">Centre: Off</option>
                            </select>
                            <select
                              aria-label="Density X resolution"
                              value={densityXResolution}
                              title="Density columns per horizontal division. Auto uses one column per logical pixel."
                              onChange={(e) => {
                                const value = e.currentTarget.value;
                                props.onDensityXResolutionChange(normalizeDensityXResolution(value === "auto" ? value : Number(value)));
                              }}
                            >
                              {DENSITY_X_RESOLUTIONS.map((resolution) => (
                                <option key={resolution} value={resolution}>
                                  X res: {resolution === "auto" ? "Auto" : `${resolution}/div`}
                                </option>
                              ))}
                            </select>
                          </div>
                        </fieldset>
                      )}
                    </>
                  )}
                  {showEnvelopeStyle && (
                    <select
                      aria-label="Gallery envelope display style"
                      value={envelopeStyle}
                      title="How min/max envelopes are drawn"
                      onChange={(e) => props.onEnvelopeStyleChange(e.target.value as EnvelopeStyle)}
                    >
                      <option value="band">Envelope: Shaded Band</option>
                      <option value="outline">Envelope: Min/Max Outline</option>
                      <option value="mid">Envelope: Midpoint Line</option>
                      <option value="bars">Envelope: Peak Bars</option>
                    </select>
                  )}
                  {densityNotes.length > 0 && (
                    <span className="status-mono display-note">{densityNotes.join(" · ")}</span>
                  )}

                  <div className="display-option-row">
                    <label className="check-label" title="Show large customizable measurement readouts above the waveform">
                      <input
                        type="checkbox"
                        checked={props.showBigReadouts}
                        onChange={(e) => props.onToggleBigReadouts(e.target.checked)}
                      />
                      Big Readouts
                    </label>
                    {!isFft && (
                      <>
                        <select
                          aria-label="Multi-frame phosphor persistence"
                          value={persistenceMode}
                          title="Overlay consecutive live sweeps or replay sweeps up to the selected history frame, with decay or infinite hold"
                          onChange={(e) => props.onPersistenceModeChange(e.target.value as PersistenceMode)}
                        >
                          {PERSISTENCE_MODE_OPTIONS.map((opt) => (
                            <option key={opt.mode} value={opt.mode}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        {persistenceMode !== "off" && (
                          <button
                            type="button"
                            disabled={isLcd || persistenceFrameCount === 0}
                            title="Clear accumulated multi-frame persistence buffer"
                            onClick={props.onClearPersistence}
                          >
                            Clear{persistenceFrameCount > 0 ? ` (${persistenceFrameCount})` : ""}
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  {isXy && (
                    <button
                      type="button"
                      title="Swap horizontal (X) and vertical (Y) channels"
                      onClick={props.onToggleXySwapAxes}
                    >
                      X↔Y ({xySwapAxes ? "CH2/CH1" : "CH1/CH2"})
                    </button>
                  )}

                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={showScales}
                      onChange={(e) => props.onToggleScales(e.target.checked)}
                    />
                    Scales
                  </label>

                  <select
                    aria-label="Canvas label font size"
                    value={fontScale}
                    title="Scale axis labels, cursor tags, and badges drawn on the canvas"
                    onChange={(e) => props.onCanvasFontScaleChange(Number(e.target.value))}
                  >
                    {CANVAS_FONT_SCALE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        Font: {Math.round(opt * 100)}%
                      </option>
                    ))}
                  </select>

                  {!isXy && !isFft && !isLcd && (
                    <select
                      aria-label="Time zero reference"
                      value={timeZeroMode}
                      title="Set t=0 reference to the trigger point or the start of the trace"
                      onChange={(e) => props.onTimeZeroModeChange(e.target.value === "start" ? "start" : "trigger")}
                    >
                      <option value="trigger">t=0: Trigger</option>
                      <option value="start">t=0: Start</option>
                    </select>
                  )}

                  {hasFullRange && capture?.visibleRange && (
                    <label
                      className="check-label"
                      title={`Toggle between scope LCD window (${(capture.visibleRange.end - capture.visibleRange.start).toLocaleString()} pts) and full FPGA buffer (${totalPts.toLocaleString()} pts)`}
                    >
                      <input
                        type="checkbox"
                        checked={useVisibleSlice}
                        onChange={(e) => props.onToggleVisibleSlice(e.target.checked)}
                      />
                      Screen Window
                    </label>
                  )}

                  {!isFft && (
                    <div className="ctrl-group" role="group" aria-label="Device cursors" data-help="viewport-cursors">
                      <label className={`check-label ${!hasDeviceX ? "disabled" : ""}`}>
                        <input
                          type="checkbox"
                          checked={showDeviceX}
                          disabled={!hasDeviceX}
                          onChange={(e) => props.onToggleDeviceX(e.target.checked)}
                        />
                        <span className="dev-dot">Dev X</span>
                      </label>
                      <label className={`check-label ${!hasDeviceY ? "disabled" : ""}`}>
                        <input
                          type="checkbox"
                          checked={showDeviceY}
                          disabled={!hasDeviceY}
                          onChange={(e) => props.onToggleDeviceY(e.target.checked)}
                        />
                        <span className="dev-dot">Dev Y</span>
                      </label>
                    </div>
                  )}
                </>
              )}
            </ViewportPopover>
            {props.pipAvailable && props.onOpenPip && (
              <button
                type="button"
                title="Open floating Picture-in-Picture window"
                data-tour={props.focusMode ? undefined : "pip-pop-out"}
                onClick={props.onOpenPip}
              >
                Pop out
              </button>
            )}
            <button
              type="button"
              title={props.focusShortcut ? `Focus Mode (${props.focusShortcut})` : "Focus Mode"}
              aria-pressed={props.focusMode}
              onClick={props.onToggleFocusMode}
            >
              Focus
            </button>
            </div>
          </>
        )}
      </div>}
      {!isPip && waveformHistory && !historyFitsInline && historyExpanded && (
        <WaveformHistoryBar {...waveformHistory} />
      )}
    </div>
  );
}
